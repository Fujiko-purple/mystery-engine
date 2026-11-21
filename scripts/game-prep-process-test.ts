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
 * 3) 没有正在跑的任务时，busy 必须是 false（不能被上次的残留卡成生成中）。
 */

import { newGameSession } from '../src/game/runtime/game-controller'
import { loadPrepDraft, savePrepDraft } from '../src/game/runtime/prep-draft'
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

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
