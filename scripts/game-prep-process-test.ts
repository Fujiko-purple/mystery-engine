/**
 * 准备期（还没建案）的过程记录存活测试。
 *
 * 背景：场景候选页原来点「查看过程」是一片空白——切换页面回来时
 * resumePrepPage() 会把 process / lastOperation / prepError 一起清掉，
 * 用户看到的是「还没有过程记录」，看起来像过程面板没了，失败后也没法就地重试。
 *
 * 这里锁三件事：
 * 1) 同一轮开局内切走再切回：过程记录 / 最近操作 / 失败原因都保留；
 * 2) 已经进过案件再点「新案件」：从干净状态开始，不带上一局的过程记录；
 * 3) 没有正在跑的任务时，busy 必须是 false（不能被上次的残留卡成生成中）；
 * 4) 建案（truth_locked）会中途把 caseInstanceId / branchId 从 null 变成真实值，
 *    「写开场」的进度必须继续进界面（任务身份按 runId 认，不按 case/branch id）。
 */

import { newGameSession } from '../src/game/runtime/game-controller'
import { loadPrepDraft, savePrepDraft } from '../src/game/runtime/prep-draft'
import { createInitialGameState } from '../src/game/domain/state'
import { __setChatTransportForTest, type ChatResult } from '../src/game/runtime/llm-http'
import { createAiOperation } from '../src/game/runtime/ai-operation'
import type { ProcessEntry } from '../src/game/store'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

// store 会在模块加载时读本地存储，先装好假实现再动态导入
const memory = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value) },
  removeItem: (key: string) => { memory.delete(key) },
  clear: () => memory.clear(),
  key: () => null,
  length: 0,
} as unknown as Storage

const { useGameStore } = await import('../src/game/store')

const scenes = [
  { caseName: '甲案', sceneName: '现场甲', sceneDesc: '描述甲', genreHint: '悬疑', playerHook: '你是甲的店员' },
  { caseName: '乙案', sceneName: '现场乙', sceneDesc: '描述乙', genreHint: '日常', playerHook: '你是乙的学生' },
  { caseName: '丙案', sceneName: '现场丙', sceneDesc: '描述丙', genreHint: '犯罪', playerHook: '你是丙的保安' },
]

function prepSession(phase: 'scene-select' | 'difficulty-select' = 'scene-select') {
  const session = newGameSession()
  session.state = {
    ...session.state,
    phase,
    sceneOptions: scenes,
    lastText: '三份卷宗在等你',
    ...(phase === 'difficulty-select' ? { sceneName: '现场甲', difficulty: '标准' as const } : {}),
  }
  session.selectedCaseName = phase === 'difficulty-select' ? '甲案' : null
  return session
}

const sceneEntry: ProcessEntry = { id: 'p-scene', stage: 'scene_generate', label: '生成场景候选', status: 'done', startedAt: 1000, endedAt: 2000, durationMs: 1000 }
const operation = createAiOperation({ label: '生成场景候选', stage: 'scene_generate', retry: async () => {} })
const prepError = { stage: 'scene_generate', message: '模型没有返回正文（空输出）' }

console.log('\n=== 1. 同一轮开局内切走再切回：过程记录不能清空 ===')
{
  memory.clear()
  const session = prepSession()
  savePrepDraft(session)
  useGameStore.setState({ session, process: [sceneEntry], lastOperation: operation, prepError, busy: false, busyStartedAt: null })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('确实回到候选页', resumed && after.session.state.phase === 'scene-select')
  check('过程记录保留（查看过程不再是空的）', after.process.length === 1 && after.process[0].id === 'p-scene', JSON.stringify(after.process.map((entry) => entry.id)))
  check('最近一次操作保留（就地重试仍指向同一阶段）', after.lastOperation?.stage === 'scene_generate')
  check('失败原因保留（就地失败卡说得清是哪一步）', after.prepError?.message === prepError.message)
  check('没有任务在跑时 busy 归零', after.busy === false, String(after.busy))
  check('候选仍然是草稿里的三份', after.session.state.sceneOptions.length === 3)
}

console.log('\n=== 2. 已经进过案件，再点「新案件」：从干净状态开始 ===')
{
  memory.clear()
  savePrepDraft(prepSession('difficulty-select'))
  const inGame = prepSession('difficulty-select')
  inGame.caseInstanceId = 'case-old'
  inGame.branchId = 'branch-old'
  inGame.state = { ...inGame.state, phase: 'playing' }
  useGameStore.setState({
    session: inGame,
    process: [{ ...sceneEntry, id: 'p-turn', stage: 'turn' }],
    lastOperation: operation,
    prepError,
  })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('回到难度页', resumed && after.session.state.phase === 'difficulty-select')
  check('上一局的过程记录没有带过来', after.process.length === 0, JSON.stringify(after.process.map((entry) => entry.id)))
  check('上一局的重试入口没有带过来', after.lastOperation === null)
  check('上一局的失败原因没有带过来', after.prepError === null)
}

console.log('\n=== 3. 没有草稿时 resumePrepPage 不动现场 ===')
{
  memory.clear()
  useGameStore.setState({ process: [sceneEntry], lastOperation: operation })
  const resumed = useGameStore.getState().resumePrepPage()
  const after = useGameStore.getState()
  check('返回 false（调用方会走 init）', resumed === false)
  check('过程记录原样不动', after.process.length === 1)
}

console.log('\n=== 4. 难度页「返回三份卷宗」 ===')
{
  memory.clear()
  useGameStore.setState({ session: prepSession(), process: [], busy: false, error: null })
  useGameStore.getState().chooseScene(1)
  const picked = useGameStore.getState().session
  check('选场景后进入难度页', picked.state.phase === 'difficulty-select', picked.state.phase)
  check('难度页的正文换成了这份场景描述', picked.state.lastText === '描述乙', picked.state.lastText)
  check('草稿记成难度页', loadPrepDraft()?.phase === 'difficulty-select')

  useGameStore.getState().backToScenes()
  const back = useGameStore.getState()
  check('回到候选页', back.session.state.phase === 'scene-select', back.session.state.phase)
  check('导语还原成候选导语（不是上一份的场景描述）', back.session.state.lastText === '三份卷宗在等你', back.session.state.lastText)
  check('三份候选仍然在', back.session.state.sceneOptions.length === 3)
  check('选中的案件名清空', back.session.selectedCaseName === null, String(back.session.selectedCaseName))
  check('难度清空', back.session.state.difficulty === null, String(back.session.state.difficulty))
  check('草稿跟着回到候选页', loadPrepDraft()?.phase === 'scene-select')
  check('草稿里存的是候选导语', loadPrepDraft()?.sceneIntroText === '三份卷宗在等你', String(loadPrepDraft()?.sceneIntroText))

  useGameStore.getState().chooseScene(2)
  const again = useGameStore.getState().session
  check('可以改选另一份', again.selectedCaseName === '丙案' && again.state.phase === 'difficulty-select', String(again.selectedCaseName))
}

console.log('\n=== 5. 自定义场景没有候选：不提供返回，误调也只给提示 ===')
{
  memory.clear()
  const custom = newGameSession()
  custom.state = { ...custom.state, phase: 'difficulty-select', sceneOptions: [], sceneName: '自定义现场', sceneDesc: '自定义描述' }
  custom.customPremise = '深秋夜里的旧档案室，铁皮柜排到墙尾。'
  useGameStore.setState({ session: custom, process: [], busy: false, error: null })
  useGameStore.getState().backToScenes()
  const after = useGameStore.getState()
  check('阶段仍是难度页', after.session.state.phase === 'difficulty-select', after.session.state.phase)
  check('给出可读原因', String(after.error ?? '').includes('没有场景候选'), String(after.error))
}

console.log('\n=== 6. 自定义场景走岔了：带原文回「新案件」重写 ===')
{
  memory.clear()
  const custom = newGameSession()
  custom.state = { ...custom.state, phase: 'difficulty-select', sceneOptions: [], sceneName: '自定义现场', sceneDesc: '自定义描述' }
  custom.customPremise = '深秋夜里的旧档案室，铁皮文件柜一路排到墙尾。'
  useGameStore.setState({ session: custom, error: null })
  useGameStore.getState().backToNewCase()
  const after = useGameStore.getState()
  check('回到新案件阶段（lobby）', after.session.state.phase === 'lobby', after.session.state.phase)
  check('场景原文还在（输入框会回填）', after.session.customPremise === '深秋夜里的旧档案室，铁皮文件柜一路排到墙尾。')
  check('草稿也留着原文', loadPrepDraft()?.customPremise === '深秋夜里的旧档案室，铁皮文件柜一路排到墙尾。')
  check('没有报错', after.error === null, String(after.error))
}

console.log('\n=== 7. 改成「随机抽三份」后不再被当成自定义场景 ===')
{
  memory.clear()
  const scenes = [
    { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你以受托整理旧书的临时店员身份进店盘点。' },
    { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后，教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生，发现教室后门没锁。' },
    { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
  ]
  const toolCall: ChatResult = {
    content: null, reasoning: null,
    toolCalls: [{ id: 'c', name: 'set_scene_options', args: { intro: '三份卷宗在雨声里等你翻开。', options: scenes }, raw: { id: 'c', type: 'function', function: { name: 'set_scene_options', arguments: '{}' } } }],
  }
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage !== 'scene_generate') throw new Error('unexpected stage ' + opts.stage)
    return toolCall
  })
  const custom = newGameSession()
  custom.customPremise = '刚才写了一半的旧档案室。'
  useGameStore.setState({ session: custom, process: [], error: null })
  await useGameStore.getState().requestScenes()
  const after = useGameStore.getState()
  check('进入候选页', after.session.state.phase === 'scene-select', after.session.state.phase)
  check('自定义场景原文被清掉（否则难度页会显示「自定义场景 · …」）', after.session.customPremise === null, String(after.session.customPremise))
  check('三份候选都在', after.session.state.sceneOptions.length === 3)
  __setChatTransportForTest(null)
}

console.log('\n=== 8. 建案后写开场：进度仍然进界面（任务身份按 runId） ===')
{
  const blueprint = {
    caseId: 'case-prep', caseType: 'mystery', caseName: '准备期案件', scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店', sceneDesc: '雨夜。', openingHook: '车票为什么在这里？', initialLocationId: 'loc-1',
      protagonist: { role: '临时店员', connection: '老邻居介绍', stake: '弄清车票', access: '可以整理柜台', limits: '不知道夜班安排' },
    },
    worldTruth: { summary: '登记写错行。', coreMechanism: '登记错行。', motiveOrRootCause: '误会。', timeline: [{ time: '傍晚', event: '常客借书', actors: ['npc-1'] }] },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书。', hiddenDetails: '柜台下有登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水。', hiddenDetails: '收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '店主', initialLocationId: 'loc-1', personality: { traits: ['谨慎'], speechStyle: '慢', valuesAndFears: '名声' }, secret: '登记写错行。', knowledgeScope: '登记。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' }, relationships: [] }],
    keyEvidence: [{ id: 'ev-1', title: '登记错行', category: '记录', evidence: '第七行与第八行写反。', pointsTo: '常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查登记', requiredLocationId: 'loc-1' }] }],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑'] },
    verdictSpec: { target: '登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
  const scenes = [
    { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你是受托整理旧书的临时店员。' },
    { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后，教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生。' },
    { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
  ]
  const sceneCall: ChatResult = {
    content: null, reasoning: null,
    toolCalls: [{ id: 'c1', name: 'set_scene_options', args: { intro: '三份卷宗在雨声里等你翻开。', options: scenes }, raw: { id: 'c1', type: 'function', function: { name: 'set_scene_options', arguments: '{}' } } }],
  }
  const blueprintCall: ChatResult = {
    content: null, reasoning: null,
    toolCalls: [{ id: 'c2', name: 'save_case_outline', args: blueprint, raw: { id: 'c2', type: 'function', function: { name: 'save_case_outline', arguments: '{}' } } }],
  }
  const openingCall: ChatResult = {
    content: null, reasoning: null,
    toolCalls: [{ id: 'c3', name: 'start_game', args: { body: '开场正文：雨水顺着门缝漫进来。', options: ['检查登记', '问老周', '去后巷'], unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1' }, raw: { id: 'c3', type: 'function', function: { name: 'start_game', arguments: '{}' } } }],
  }
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage === 'scene_generate') return sceneCall
    if (opts.stage === 'truth_generate') return blueprintCall
    if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
    if (opts.stage === 'opening') return openingCall
    throw new Error('unexpected stage ' + opts.stage)
  })
  memory.clear()
  useGameStore.getState().init()
  await useGameStore.getState().requestScenes()
  useGameStore.getState().chooseScene(0)
  await useGameStore.getState().chooseDifficulty('标准')
  const after = useGameStore.getState()
  check('建案成功（caseInstanceId 已生成）', !!after.session.caseInstanceId, String(after.session.caseInstanceId))
  check('进入游玩阶段', after.session.state.phase === 'playing', after.session.state.phase)
  check('过程面板有「写开场」条目（回归：建案后不再丢进度）', after.process.some((entry) => entry.stage === 'opening'), after.process.map((entry) => entry.stage).join(','))
  check('「写开场」条目是完成态', after.process.some((entry) => entry.stage === 'opening' && entry.status === 'done'))
  check('正文进了故事流', after.session.transcript.some((entry) => entry.stepType === 'opening' && entry.narratorBody.includes('开场正文')))
  check('busy 归零', after.busy === false, String(after.busy))
  check('没有残留错误', after.error === null, String(after.error))

  // 9. 建案后中断：从档案读回来（真相已锁定、开场缺失）只补写开场
  const locked = after.session
  const recoverRunId = 'run-recover-test'
  const recoverManifest = { ...locked.manifest!, runId: recoverRunId, caseInstanceId: 'case-recover-test' }
  const instance = locked.store.createCaseInstance(locked.blueprint!, {
    manifest: recoverManifest,
    runId: recoverRunId,
    caseInstanceId: 'case-recover-test',
    branchId: 'branch-recover-test',
  })
  const restored = {
    ...locked,
    runId: recoverRunId,
    caseInstanceId: instance.caseInstanceId,
    branchId: instance.activeBranchId,
    manifest: recoverManifest,
    state: { ...createInitialGameState(locked.blueprint!, null), phase: 'difficulty-select' as const },
    transcript: [],
    checkpoints: [],
    turnSeq: 0,
    journal: { calls: [], turns: [], events: [] },
  }
  useGameStore.setState({ session: restored, process: [], busy: false, error: null, lastOperation: null })
  await useGameStore.getState().writeOpening()
  const recovered = useGameStore.getState()
  check('补写开场后进入游玩阶段', recovered.session.state.phase === 'playing', recovered.session.state.phase)
  check('过程面板记录了这次开场', recovered.process.some((entry) => entry.stage === 'opening' && entry.status === 'done'))
  check('故事流里有开场正文', recovered.session.transcript.some((entry) => entry.stepType === 'opening'))
  check('沿用同一个案件（没有新建案件）', recovered.session.caseInstanceId === instance.caseInstanceId, String(recovered.session.caseInstanceId))
  check('沿用同一条分支（没有新建分支）', recovered.session.branchId === instance.activeBranchId, String(recovered.session.branchId))
  check('补写后分支只有一条', Object.keys(recovered.session.store.getCase(instance.caseInstanceId)!.branches).length === 1)
  __setChatTransportForTest(null)
}

console.log('\n=== 10. 生成中切走再回来：过程抽屉里「进行中」那一条不能丢 ===')
{
  // 完整开局（复用第 8 节的夹具蓝图）
  const blueprint = {
    caseId: 'case-live', caseType: 'mystery', caseName: '进行中案件', scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店', sceneDesc: '雨夜。', openingHook: '车票为什么在这里？', initialLocationId: 'loc-1',
      protagonist: { role: '临时店员', connection: '老邻居介绍', stake: '弄清车票', access: '可以整理柜台', limits: '不知道夜班安排' },
    },
    worldTruth: { summary: '登记写错行。', coreMechanism: '登记错行。', motiveOrRootCause: '误会。', timeline: [{ time: '傍晚', event: '常客借书', actors: ['npc-1'] }] },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书。', hiddenDetails: '柜台下有登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水。', hiddenDetails: '收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '店主', initialLocationId: 'loc-1', personality: { traits: ['谨慎'], speechStyle: '慢', valuesAndFears: '名声' }, secret: '登记写错行。', knowledgeScope: '登记。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' }, relationships: [] }],
    keyEvidence: [{ id: 'ev-1', title: '登记错行', category: '记录', evidence: '第七行与第八行写反。', pointsTo: '常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查登记', requiredLocationId: 'loc-1' }] }],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑'] },
    verdictSpec: { target: '登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
  const scenes = [
    { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你是受托整理旧书的临时店员。' },
    { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后，教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生。' },
    { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
  ]
  const tool = (name: string, args: Record<string, unknown>): ChatResult => ({
    content: null, reasoning: null,
    toolCalls: [{ id: 'c-' + name, name, args, raw: { id: 'c-' + name, type: 'function', function: { name, arguments: '{}' } } }],
  })
  let releaseTurn: (() => void) | null = null
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage === 'scene_generate') return tool('set_scene_options', { intro: '三份卷宗在雨声里等你翻开。', options: scenes })
    if (opts.stage === 'truth_generate') return tool('save_case_outline', JSON.parse(JSON.stringify(blueprint)))
    if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
    if (opts.stage === 'opening') return tool('start_game', { body: '开场正文。', options: ['检查登记', '问老周', '去后巷'], unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1' })
    if (opts.stage === 'turn') {
      // 卡住这一回合，模拟「正文还在生成」
      await new Promise<void>((resolve) => { releaseTurn = resolve })
      return tool('submit_turn', { body: '卡住后才回来的正文。', options: ['继续观察', '问老周', '查看登记'], unlockedEvidenceIds: [], notes: [], suspicions: [], npcDeltas: [], riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1' })
    }
    throw new Error('unexpected stage ' + opts.stage)
  })
  memory.clear()
  useGameStore.getState().init()
  await useGameStore.getState().requestScenes()
  useGameStore.getState().chooseScene(0)
  await useGameStore.getState().chooseDifficulty('标准')
  const caseId = useGameStore.getState().session.caseInstanceId!
  const branchId = useGameStore.getState().session.branchId!
  check('开局完成', useGameStore.getState().session.state.phase === 'playing')

  // 发起一回合，卡在模型调用里
  const pending = useGameStore.getState().act('去门口看看')
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    if (useGameStore.getState().process.some((entry) => entry.stage === 'turn' && entry.status === 'running')) break
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  const runningEntry = useGameStore.getState().process.find((entry) => entry.stage === 'turn' && entry.status === 'running')
  check('生成中：抽屉里有「行动回合」进行中条目', !!runningEntry)

  // 模拟切走再切回（同一条分支重新载入）
  useGameStore.getState().loadCase(caseId, branchId)
  const afterSwitch = useGameStore.getState()
  check('切回来后仍在生成中', afterSwitch.busy === true)
  check('切回来后「进行中」那一条还在（不是只剩 journal 里的旧记录）', afterSwitch.process.some((entry) => entry.id === runningEntry?.id && entry.status === 'running'), afterSwitch.process.map((entry) => entry.stage + ':' + entry.status).join(','))

  // TS 会把回调里赋值的 releaseTurn 收窄成 null，这里显式放宽再调用
  const release = releaseTurn as null | (() => void)
  release?.()
  await pending
  const done = useGameStore.getState()
  check('这一回合正常收尾', done.busy === false && done.session.state.phase === 'playing')
  check('过程里那一回合变成完成态', done.process.some((entry) => entry.stage === 'turn' && entry.status === 'done'))
  __setChatTransportForTest(null)
}

console.log('\n=== 11. 建案后写开场中切去大厅再回来：进度与抽屉都还在，且不再被「大厅生成中」拦住 ===')
{
  const blueprint = {
    caseId: 'case-nav', caseType: 'mystery', caseName: '切页诊断案件', scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: { sceneName: '旧书店', sceneDesc: '雨夜。', openingHook: '车票？', initialLocationId: 'loc-1', protagonist: { role: '店员', connection: '邻居', stake: '弄清', access: '柜台', limits: '夜班' } },
    worldTruth: { summary: '登记错行。', coreMechanism: '登记错行。', motiveOrRootCause: '误会。', timeline: [{ time: '傍晚', event: '借书', actors: ['npc-1'] }] },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿。', hiddenDetails: '登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨。', hiddenDetails: '收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '店主', initialLocationId: 'loc-1', personality: { traits: ['谨慎'], speechStyle: '慢', valuesAndFears: '名声' }, secret: '登记错行。', knowledgeScope: '登记。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' }, relationships: [] }],
    keyEvidence: [{ id: 'ev-1', title: '登记错行', category: '记录', evidence: '第七行与第八行写反。', pointsTo: '常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查登记', requiredLocationId: 'loc-1' }] }],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑'] },
    verdictSpec: { target: '登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
  const scenes = [
    { caseName: 'A案', sceneName: '旧书店', sceneDesc: '雨夜。', genreHint: '悬疑', playerHook: '你是店员。' },
    { caseName: 'B案', sceneName: '社团教室', sceneDesc: '放学。', genreHint: '日常', playerHook: '你是学生。' },
    { caseName: 'C案', sceneName: '公交总站', sceneDesc: '末班车。', genreHint: '犯罪', playerHook: '你是站务员。' },
  ]
  const tool = (name: string, args: Record<string, unknown>): ChatResult => ({
    content: null, reasoning: null,
    toolCalls: [{ id: 'c-' + name, name, args, raw: { id: 'c-' + name, type: 'function', function: { name, arguments: '{}' } } }],
  })
  const gate: { hold: boolean; release: null | (() => void) } = { hold: true, release: null }
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage === 'scene_generate') return tool('set_scene_options', { intro: '导语。', options: scenes })
    if (opts.stage === 'truth_generate') return tool('save_case_outline', JSON.parse(JSON.stringify(blueprint)))
    if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
    if (opts.stage === 'opening') {
      if (gate.hold) await new Promise<void>((resolve) => { gate.release = resolve })
      return tool('start_game', { body: '开场。', options: ['看', '问', '查'], unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1' })
    }
    throw new Error('unexpected stage ' + opts.stage)
  })
  memory.clear()
  useGameStore.getState().init()
  await useGameStore.getState().requestScenes()
  useGameStore.getState().chooseScene(0)
  const openingRun = useGameStore.getState().chooseDifficulty('标准')
  const waitFor = async (fn: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)) } return false }
  await waitFor(() => !!useGameStore.getState().session.caseInstanceId)
  await waitFor(() => useGameStore.getState().process.some((entry) => entry.stage === 'opening' && entry.status === 'running'))
  const building = useGameStore.getState()
  check('建案后写开场中：busy = true', building.busy === true)
  check('建案后不再被当成「大厅生成中」（否则切案件会被永久拦住）', building.lobbyBusy === false, String(building.lobbyBusy))
  const caseId = building.session.caseInstanceId!
  const branchId = building.session.branchId!

  // 玩家点侧栏「大厅」：resumePrepPage() 失败 → init()
  if (!useGameStore.getState().resumePrepPage()) useGameStore.getState().init()
  check('点大厅后界面干净（busy=false）', useGameStore.getState().busy === false)

  // 玩家点回这个案件：不该被拦住，进度与抽屉都要回来
  useGameStore.getState().loadCase(caseId, branchId)
  const back = useGameStore.getState()
  check('点回案件没有被「正在生成卷宗」拦住', back.notice === null, String(back.notice))
  check('点回案件后重新显示生成中', back.busy === true)
  check('点回案件后抽屉里有「进行中」的写开场', back.process.some((entry) => entry.stage === 'opening' && entry.status === 'running'))

  const release = gate.release as null | (() => void)
  release?.()
  await openingRun
  const done = useGameStore.getState()
  check('开场正常收尾', done.session.state.phase === 'playing' && done.busy === false)
  check('收尾后不再有大厅生成标记', done.lobbyBusy === false)
  __setChatTransportForTest(null)
}
console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
