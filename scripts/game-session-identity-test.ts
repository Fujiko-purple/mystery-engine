/**
 * 会话身份与任务调度回归测试（store 级，不依赖浏览器、不调真实模型）。
 *
 * 锁住 2026-11-22 夜间第 2 批修掉的问题：
 * - 格式修复卡按 runId 归属、续跑用出错时的会话对象；切走再切回 / 点当前分支不再换会话对象（A1/A2）
 * - 行动回合修复失败后「从上一检查点重跑本回合」重发的是这次的输入（A3）
 * - 建案 / 抽卷宗生成中点「新案件」回到任务自己的会话，不重复建案（A4/E6）
 * - 开场失败后「重试」只重写开场、不重新生成真相（A5）；建案即作废开局草稿（A13）
 * - 难度跟着案件存进 manifest，补写开场不丢难度；旧档从运行记录兜底（A6）
 * - 读档后指认序号接着已存的记录（A9 / C-P2-6 / D16）；State-Sync 挂在所属回合上（D17）
 * - 旧失败条目不再提供「重试」、过期的修复续跑被拒绝（D9/E11）
 * - 结局一落地就记分支状态（C-P2-8）；回弹待写时不能继续行动、刷新后恢复（D2）
 * - 趁生成时分支不被锁（C-P2-9）；回大厅后台转圈不消失（A14）；删除生成中的分支先中断（A11）
 * - 同步刷新不抹乐观回显（E18）；难度页失败卡不带回卷宗页（E12）；草稿按分支分槽（E13）
 */

import type { CaseBlueprint } from '../src/game/domain/blueprint'
import type { RunManifest } from '../src/game/domain/checkpoint'
import { FormatRepairNeededError } from '../src/game/engine/format-repair'
import { __setChatTransportForTest, type ChatResult } from '../src/game/runtime/llm-http'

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
const {
  act: actController,
  chooseDifficulty: chooseDifficultyController,
  newGameSession,
  prepareVerdict,
  resumeCase,
} = await import('../src/game/runtime/game-controller')
const { loadPrepDraft, savePrepDraft } = await import('../src/game/runtime/prep-draft')
const { loadPendingRebound } = await import('../src/game/runtime/pending-rebound-store')
const { loadPendingTurn } = await import('../src/game/runtime/pending-turn-store')
const { saveGameJournal } = await import('../src/game/runtime/journal-store')
const { useComposerStore } = await import('../src/game/ui/composer-store')

function fixtureBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-identity',
    caseType: 'mystery',
    caseName: '雨夜旧书店',
    scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜,一本旧书里夹着陌生人的车票。',
      openingHook: '车票为什么在这里?',
      initialLocationId: 'loc-1',
      protagonist: {
        role: '受托整理旧书的临时店员',
        connection: '店主是介绍你来做临时工的老邻居',
        stake: '你想弄清这张车票为什么会被夹进店里要卖的书',
        access: '店主允许你整理柜台与借书登记',
        limits: '你不知道最近一周谁值过夜班',
      },
    },
    worldTruth: {
      summary: '店主把借书登记写错了一行,车票是常客落下的。',
      coreMechanism: '借书登记错行,导致书与车票被误认。',
      motiveOrRootCause: '一场粗心造成的误会。',
      timeline: [{ time: '傍晚', event: '常客借书,店主写错登记', actors: ['npc-1'] }],
    },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{
      id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1',
      personality: { traits: ['谨慎', '自尊心强', '护短'], speechStyle: '慢吞吞,爱反问', valuesAndFears: '看重书店名声,怕被当成骗子' },
      secret: '登记写错行,他怕被追究。', knowledgeScope: '知道借书登记与常客;不知道车票主人后来的行踪。',
      initialAttitude: 'guarded',
      pressureRule: { calm: '敷衍几句', pressed: '反复搓手', exposed: '沉默后承认', wronglyAccused: '涨红脸赶人' },
      relationships: [],
      antagonistSpec: { logic: '保护书店', breakingPoint: '登记错行被当面指出', escapeCondition: '被当众羞辱' },
    }],
    keyEvidence: [
      { id: 'ev-1', title: '借书登记上的错行', category: '记录', evidence: '登记表第七行与第八行写反了。', pointsTo: '书被常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的借书登记', requiredLocationId: 'loc-1' }] },
      { id: 'ev-2', title: '车票上的日期', category: '物证', evidence: '车票日期与借书日期相同。', pointsTo: '车票是当日借书时落下的。', isRedHerring: false, accessPaths: [{ id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周出示借书登记并追问', requiredNpcId: 'npc-1' }] },
    ],
    // 这个用例只按「简单」开局（风险带 4–7），maxRisk 必须落在带内，否则 blueprint 校验会拦下建案
    riskRules: { maxRisk: 5, protectedActions: ['常规探索', '基于已发现证据的质疑'], triggers: ['无据污蔑', '暴力威胁', '破坏现场'] },
    verdictSpec: { target: '借书登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到登记错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

const bp = fixtureBlueprint()
const scenes = [
  { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜,一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你以受托整理旧书的临时店员身份进店盘点。' },
  { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后,教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生，发现教室后门没锁。' },
  { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时,座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
]

function tool(name: string, args: Record<string, unknown>): ChatResult {
  return {
    content: null, reasoning: null,
    toolCalls: [{ id: 'call-' + name, name, args, raw: { id: 'call-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } } }],
  }
}

/** 测试可控的模型：按阶段返回固定内容，必要时挂起 / 失败 / 返回不合格格式。 */
const control = {
  /** 接下来多少次 turn 阶段调用（主调用或修复调用）返回空 body，触发格式修复失败。 */
  badTurnCalls: 0,
  /** turn 主调用只返回正文、不调工具（会触发 State-Sync 补登）。 */
  contentOnlyTurn: false,
  holdTurn: false,
  holdTruth: false,
  turnWaiting: false,
  truthWaiting: false,
  release: null as null | (() => void),
  openingFail: 0,
  epilogueFail: 0,
  /** 接下来多少次 epilogue 调用返回“合法 JSON 但不是纯正文”，触发后日谈格式失败卡。 */
  epilogueInvalidJson: 0,
  reboundFail: 0,
  accuseVerdict: 'win' as 'win' | 'lose',
}
const calls = { truth: 0, stateSyncTurnIds: [] as string[] }

function hold(flag: 'turnWaiting' | 'truthWaiting', signal?: AbortSignal): Promise<void> {
  control[flag] = true
  return new Promise<void>((resolve, reject) => {
    control.release = () => { control[flag] = false; control.release = null; resolve() }
    signal?.addEventListener('abort', () => { control[flag] = false; reject(new Error('已取消本次生成')) })
  })
}

__setChatTransportForTest(async (_messages, _tools, opts) => {
  const repairCall = opts.routeStage === 'format_repair'
  switch (opts.stage) {
    case 'scene_generate':
      return tool('set_scene_options', { intro: '三份卷宗在雨声里等你翻开。', options: scenes })
    case 'truth_generate':
      calls.truth++
      if (control.holdTruth) await hold('truthWaiting', opts.signal)
      return tool('save_case_outline', JSON.parse(JSON.stringify(bp)))
    case 'truth_review':
      return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
    case 'opening':
      if (control.openingFail > 0) { control.openingFail--; throw new Error('模拟：写开场时网络断了') }
      return tool('start_game', {
        body: '你推开门,雨水味和旧纸味一起涌上来。老周站在柜台后,手指压着一张借书登记。',
        options: ['检查柜台下的借书登记', '问老周车票的事', '去后巷看看'],
        unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1',
      })
    case 'turn': {
      if (!repairCall && control.holdTurn) await hold('turnWaiting', opts.signal)
      if (control.badTurnCalls > 0) {
        control.badTurnCalls--
        return tool('submit_turn', { body: '', options: [] })
      }
      if (control.contentOnlyTurn && !repairCall) {
        return { content: '你在店里四处看了看，雨声盖住了脚步，老周低头擦着柜台。', reasoning: null, toolCalls: [] }
      }
      return tool('submit_turn', {
        body: '你俯身检查柜台下的借书登记。第七行与第八行明显写反了,墨迹还新。老周的手停在半空,慢慢收了回去。',
        options: ['把登记推到老周面前', '继续翻找车票', '去后巷看看'],
        unlockedEvidenceIds: ['ev-1'], notes: [], suspicions: [], npcDeltas: [],
        riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1',
      })
    }
    case 'state_sync':
      calls.stateSyncTurnIds.push(String(opts.turnId ?? ''))
      return { content: JSON.stringify({ options: ['继续观察', '问老周车票的事'] }), reasoning: null, toolCalls: [] }
    case 'accuse':
      return control.accuseVerdict === 'win'
        ? tool('submit_verdict', { targetText: '借书登记错行', conclusionText: '常客误拿,车票是当日落下的', citedEvidenceIds: ['ev-1'], unmappedQuotes: [], verdict: 'win', reason: '登记错行与车票日期相互印证。', missingEvidenceIds: [] })
        : tool('submit_verdict', { targetText: '后巷的陌生人', conclusionText: '是后巷的陌生人偷走了书', citedEvidenceIds: ['ev-1'], unmappedQuotes: [], verdict: 'lose', loseReasonType: 'wrong_target', reason: '指错对象。', missingEvidenceIds: [] })
    case 'accusation_rebound':
      if (control.reboundFail > 0) { control.reboundFail--; throw new Error('模拟：写现场反应时网络断了') }
      return tool('submit_turn', {
        body: '老周把登记本往回一抽，指节压得发白：「这话可不能乱讲。」柜台后的空气一下子冷了。',
        options: ['先缓和气氛，换个问法', '请他把登记本摊开再核对一次'],
        consequenceType: 'reaction',
        riskDelta: { delta: 1, reason: '当着店主的面指认错人，场面明显僵住' },
      })
    case 'epilogue':
      if (control.epilogueFail > 0) { control.epilogueFail--; throw new Error('模拟：写后日谈时网络断了') }
      if (control.epilogueInvalidJson > 0) { control.epilogueInvalidJson--; return { content: '{"x":1}', reasoning: null, toolCalls: [] } }
      return { content: '雨停时,老周把登记本合上,低声说了一句「是我写错了」。你把车票放回书页,门外的水洼映着天光。', reasoning: null, toolCalls: [] }
    default:
      return { content: 'ok', reasoning: null, toolCalls: [] }
  }
})

async function waitFor(fn: () => boolean, ms = 4000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return true
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  return false
}

async function bootCase(difficulty: '简单' | '标准' | '困难' = '简单'): Promise<{ caseId: string; branchId: string }> {
  useGameStore.getState().init()
  await useGameStore.getState().requestScenes()
  useGameStore.getState().chooseScene(0)
  await useGameStore.getState().chooseDifficulty(difficulty)
  const session = useGameStore.getState().session
  if (session.state.phase !== 'playing' || !session.caseInstanceId || !session.branchId) {
    throw new Error('开局失败：' + session.state.phase + ' ' + String(useGameStore.getState().error))
  }
  return { caseId: session.caseInstanceId, branchId: session.branchId }
}

const g = () => useGameStore.getState()

console.log('\n=== 1. 难度跟着案件存进 manifest；没有检查点时从 manifest / 运行记录拿回难度（A6） ===')
{
  const { caseId, branchId } = await bootCase('简单')
  const base = g().session
  const store = base.store
  check('建案时难度记进 manifest', store.getCase(caseId)?.branches[branchId]?.manifest.difficulty === '简单')
  const manifest: RunManifest = { ...base.manifest!, runId: 'run-diff-test', caseInstanceId: 'case-diff-test', difficulty: '困难' }
  store.createCaseInstance(base.blueprint!, { manifest, runId: 'run-diff-test', caseInstanceId: 'case-diff-test', branchId: 'branch-diff-test' })
  const resumed = resumeCase(base, 'case-diff-test')
  check('只差开场的案件读回来：难度取自 manifest', resumed.state.difficulty === '困难', String(resumed.state.difficulty))
  check('只差开场的案件读回来：停在难度页（补写开场）', resumed.state.phase === 'difficulty-select')

  const legacyManifest: RunManifest = { ...base.manifest!, runId: 'run-legacy-test', caseInstanceId: 'case-legacy-test' }
  delete legacyManifest.difficulty
  store.createCaseInstance(base.blueprint!, { manifest: legacyManifest, runId: 'run-legacy-test', caseInstanceId: 'case-legacy-test', branchId: 'branch-legacy-test' })
  saveGameJournal({
    calls: [],
    turns: [],
    events: [{ runId: 'run-legacy-test', ts: new Date().toISOString(), kind: 'difficulty_select', label: '困难', detail: { difficulty: '困难' } }],
  }, 'case-legacy-test', 'run-legacy-test')
  const legacy = resumeCase(base, 'case-legacy-test')
  check('旧存档（manifest 没有难度）：从运行记录里的「选难度」事件兜底', legacy.state.difficulty === '困难', String(legacy.state.difficulty))
  store.deleteCase('case-diff-test')
  store.deleteCase('case-legacy-test')
}

console.log('\n=== 2. 修复卡按 run 归属；切走再切回接回同一个会话对象；再修复后回合可见、下一回合不撞 turnId（A1/A2） ===')
let mainCase = ''
{
  const { caseId, branchId } = await bootCase()
  mainCase = caseId
  const store = g().session.store
  const original = g().session
  control.badTurnCalls = 2
  await g().act('检查柜台下的借书登记')
  check('格式修复失败卡出现', g().pendingRepair?.stage === 'turn', String(g().pendingRepair?.stage))
  check('修复卡记着出错的这一局', g().pendingRepair?.runId === original.runId)

  g().loadCase(caseId, branchId)
  check('点侧栏里的当前分支：接回同一个会话对象（不重建）', g().session === original)
  check('点侧栏里的当前分支：修复卡还在', g().pendingRepair?.runId === original.runId)

  g().branch(original.checkpoints[0].turnId, '旁支B')
  check('换到别的分支：修复卡不跟过去', g().pendingRepair === null)
  check('换到别的分支：不在生成，输入不被锁', g().busy === false)

  g().loadCase(caseId, branchId)
  check('切回原分支：修复卡回来了', g().pendingRepair?.runId === original.runId)
  check('切回原分支：仍是出错时的那个会话对象', g().session === original)

  await g().retryFormatRepair()
  const after = g()
  check('再修复成功：这一回合出现在界面上', after.history.filter((entry) => entry.stepType === 'action').length === 1, String(after.history.length))
  check('再修复成功：修复卡消失', after.pendingRepair === null)
  check('再修复成功：「生成失败」气泡清掉', after.pendingTurn === null && loadPendingTurn(caseId, branchId) === null)
  check('修复调用记在出错的这一局上', original.journal.calls.some((call) => call.kind === 'format-repair'))

  await g().act('问老周车票的事')
  const turnIds = store.getCheckpoints(caseId, branchId).map((cp) => cp.turnId)
  check('下一回合 turnId 不重复，两回合都进了存档', new Set(turnIds).size === turnIds.length && turnIds.length === 3, turnIds.join(','))
  check('没有「未保存」提示', !g().session.persistError, String(g().session.persistError))
}

console.log('\n=== 3. 行动回合修复失败后「从上一检查点重跑本回合（新分支）」重发的是这次的输入（A3） ===')
{
  control.badTurnCalls = 2
  await g().act('去书房翻抽屉')
  const failedBranch = g().session.branchId
  check('前置：修复卡出现', g().pendingRepair?.stage === 'turn')
  await g().regenerateFormatRepair()
  const after = g()
  const actions = after.history.filter((entry) => entry.stepType === 'action')
  check('重跑本回合：新建了分支', after.session.branchId !== failedBranch)
  check('重跑本回合：重发的是这次的输入', actions[actions.length - 1]?.playerInput === '去书房翻抽屉', String(actions[actions.length - 1]?.playerInput))
  check('重跑本回合：接在失败前的最后一个检查点上（前两回合都在）', actions.length === 3, String(actions.length))
  check('原分支上的「生成失败」气泡清掉', loadPendingTurn(mainCase, failedBranch) === null)
}

console.log('\n=== 4. 旧失败条目不再有「重试」；过期的修复续跑被拒绝（D9/E11） ===')
{
  control.badTurnCalls = 2
  await g().act('翻看收银台')
  check('前置：最近这次失败的条目可以重试', g().process.some((entry) => !!entry.retry))
  g().cancelFormatRepair()
  check('取消修复后：过程条目都不再有「重试」', !g().process.some((entry) => !!entry.retry))
  await g().act('看看窗外')
  check('之后的成功回合：旧失败条目仍然没有「重试」', !g().process.some((entry) => !!entry.retry))

  const session = g().session
  control.badTurnCalls = 2
  let repairError: FormatRepairNeededError | null = null
  try { await actController(session, '先记下这一句') } catch (error) { if (error instanceof FormatRepairNeededError) repairError = error }
  check('前置：控制器抛出可续跑的修复错误', !!repairError?.resume)
  await actController(session, '换一句先发出去')
  const before = session.checkpoints.length
  let staleMessage = ''
  try { await repairError?.resume?.() } catch (error) { staleMessage = error instanceof Error ? error.message : String(error) }
  check('之后又提交过回合：旧修复续跑被拒绝', staleMessage.includes('过期'), staleMessage)
  check('被拒绝的续跑没有拼进盘面', session.checkpoints.length === before)
  // 控制器直接改了这个会话对象：让界面重新接回它（模拟切走再切回）
  g().loadCase(session.caseInstanceId!, session.branchId!)
}

console.log('\n=== 5. 读档后指认序号接着已存的记录，不再从 accuse:1 开始（A9 / C-P2-6 / D16） ===')
{
  control.accuseVerdict = 'win'
  await g().prepareAccusation('是老周写错了登记，常客误拿了书', ['ev-1'])
  check('前置：理解卡出现', !!g().pendingUnderstanding)
  g().cancelAccusation()
  const session = g().session
  const resumed = resumeCase(session, session.caseInstanceId!, session.branchId!)
  check('读档后指认序号从已存记录接上', resumed.accusationSeq === 1, String(resumed.accusationSeq))
  await prepareVerdict(resumed, '再指一次：登记错行', ['ev-1'])
  const accuseIds = resumed.journal.turns.filter((turn) => turn.stepType === 'verdict').map((turn) => turn.turnId)
  check('读档后再指认：两次指认 turnId 不同', new Set(accuseIds).size === accuseIds.length && accuseIds.some((id) => id.endsWith(':accuse:2')), accuseIds.join(','))
}

console.log('\n=== 6. State-Sync 补登挂在所属回合上（D17） ===')
{
  calls.stateSyncTurnIds = []
  control.contentOnlyTurn = true
  await g().act('四处看看')
  control.contentOnlyTurn = false
  const session = g().session
  const last = session.transcript[session.transcript.length - 1]
  check('State-Sync 确实被触发', calls.stateSyncTurnIds.length > 0)
  check('State-Sync 调用的 turnId 就是这一回合', calls.stateSyncTurnIds.every((id) => id === last.turnId), calls.stateSyncTurnIds.join(',') + ' vs ' + last.turnId)
}

console.log('\n=== 7. 建案后开场失败：「重试」只重写开场；建案即作废开局草稿（A5 / A13） ===')
{
  g().init()
  await g().requestScenes()
  g().chooseScene(0)
  const truthBefore = calls.truth
  control.openingFail = 1
  await g().chooseDifficulty('标准')
  const locked = g().session
  check('前置：真相已锁定、开场缺失', !!locked.caseInstanceId && locked.transcript.length === 0 && locked.state.phase === 'difficulty-select')
  check('建案后开场失败：开局草稿已作废', loadPrepDraft() === null)
  check('草稿作废后「新案件」不会回到这份已建好的卷宗', g().resumePrepPage() === false)
  let refused = ''
  try { await chooseDifficultyController(locked, '标准') } catch (error) { refused = error instanceof Error ? error.message : String(error) }
  check('控制器拒绝在已锁定的案件上重新生成真相', refused.includes('真相已经锁定'), refused)
  const casesBefore = locked.store.listCases().length
  await g().lastOperation!.retry()
  check('重试只重写开场：没有重新生成真相', calls.truth === truthBefore + 1, String(calls.truth - truthBefore))
  check('重试只重写开场：没有新建案件', locked.store.listCases().length === casesBefore)
  check('重试后开场写好', g().session.state.phase === 'playing')

  // 刷新后残留的旧草稿：它对应的案件已经建好了（同一个 runId）→ 不再恢复
  const ghost = newGameSession()
  ghost.runId = locked.runId
  ghost.state = { ...ghost.state, phase: 'difficulty-select', sceneOptions: scenes, difficulty: '标准' }
  ghost.selectedCaseName = '雨夜旧书店'
  savePrepDraft(ghost)
  check('前置：残留草稿写进去了', loadPrepDraft()?.runId === locked.runId)
  check('残留草稿对应的案件已建好：不恢复', g().resumePrepPage() === false)
  check('残留草稿被清掉', loadPrepDraft() === null)
}

console.log('\n=== 8. 建案生成中点「新案件」：回到任务自己的会话，进度还在，不会再建一次（A4 / E6） ===')
{
  g().init()
  await g().requestScenes()
  g().chooseScene(0)
  control.holdTruth = true
  const truthBefore = calls.truth
  const running = g().chooseDifficulty('标准')
  await waitFor(() => control.truthWaiting)
  const lobbySession = g().session
  check('前置：建案中 busy', g().busy === true)
  const resumed = g().resumePrepPage()
  check('生成中点「新案件」：仍回到这次建案的会话', resumed && g().session === lobbySession)
  check('生成中点「新案件」：进度还在（busy 仍为真）', g().busy === true && g().lobbyBusy === true)
  await g().chooseDifficulty('标准')
  check('再点「进入案件」：不发起第二次真相生成', calls.truth === truthBefore + 1, String(calls.truth - truthBefore))
  check('再点「进入案件」：给出提示而不是没反应', String(g().notice ?? '').includes('还在进行'), String(g().notice))
  control.holdTruth = false
  control.release?.()
  await running
  check('建案正常收尾', g().session.state.phase === 'playing' && g().busy === false)
}

console.log('\n=== 8b. 准备期切到别的案件再点「新案件」回来：过程记录与失败卡都还在（经验 #102） ===')
{
  // 先造一个可选中的案件，再回到准备期抽一次卷宗，然后切走／切回。
  const { caseId, branchId } = await bootCase()
  g().init()
  await g().requestScenes()
  const prepSession = g().session
  const prepRunId = prepSession.runId
  const processBefore = g().process.length
  check(
    '前置：准备期已经有了过程记录',
    processBefore > 0 && g().process.some((entry) => entry.stage === 'scene_generate'),
    String(processBefore),
  )
  useGameStore.setState({ prepError: { stage: 'truth_generate', message: '模拟：真相生成失败' } })

  // 切到案件（准备期会话被 park 起来）
  g().loadCase(caseId, branchId)
  check('切到案件：界面已经是那一局', !!g().session.caseInstanceId)

  // 点「新案件」回来
  check('切回准备期：命中同一份准备期会话', g().resumePrepPage() === true)
  check('切回准备期：会话对象就是原来那份（runId 不变）', g().session === prepSession && g().session.runId === prepRunId)
  check('切回准备期：过程记录还在', g().process.length === processBefore, g().process.length + ' / ' + processBefore)
  check('切回准备期：失败卡还在', g().prepError?.message === '模拟：真相生成失败')
  check('切回准备期：还停在卷宗候选那一屏', g().session.state.phase === 'scene-select' && g().session.state.sceneOptions.length === 3)
}

console.log('\n=== 9. 结局一落地就记分支状态：后日谈失败也进总档案（C-P2-8） ===')
{
  const { caseId, branchId } = await bootCase()
  await g().act('检查柜台下的借书登记')
  control.accuseVerdict = 'win'
  await g().prepareAccusation('登记错行导致常客误拿，车票是当天落下的', ['ev-1'])
  control.epilogueFail = 1
  await g().confirmAccusation()
  const session = g().session
  check('前置：结局已落地、后日谈缺失', session.state.ending?.outcome === 'win' && !session.state.ending.epilogueText.trim())
  check('后日谈失败时分支已标成结束（不再停在 active）', session.store.getCase(caseId)?.branches[branchId]?.status === 'win', String(session.store.getCase(caseId)?.branches[branchId]?.status))
  check('后日谈失败时也自动弹一次结局卡', g().justEnded?.branchId === branchId)
}


console.log('\n=== 9b. 后日谈格式失败卡：重新生成必须真的重跑后日谈，不能复用外层 confirmAccusation ===')
{
  const { caseId, branchId } = await bootCase()
  await g().act('检查柜台下的借书登记')
  control.accuseVerdict = 'win'
  await g().prepareAccusation('登记错行导致常客误拿，车票是当天落下的', ['ev-1'])
  control.epilogueInvalidJson = 2 // 主调用 + 自动修复各返回一次非正文 JSON
  await g().confirmAccusation()
  const failed = g()
  check('后日谈格式失败：出现 epilogue 的修复卡', failed.pendingRepair?.stage === 'epilogue', String(failed.pendingRepair?.stage))
  check('后日谈格式失败：结局已落地但正文为空', failed.session.state.ending?.outcome === 'win' && !(failed.session.state.ending?.epilogueText ?? '').trim())
  const accuseBefore = calls.truth
  control.epilogueInvalidJson = 0
  await failed.pendingRepair!.regenerate!()
  const after = g()
  check('后日谈失败卡点「重新生成」：正文被写入', (after.session.state.ending?.epilogueText ?? '').includes('雨停时'), after.error ?? '')
  check('后日谈失败卡点「重新生成」：卡片消失', after.pendingRepair === null)
  check('重新生成后日谈没有重走裁决/真相准备', calls.truth === accuseBefore)
  check('后日谈重新生成后分支仍是已结束', after.session.store.getCase(caseId)?.branches[branchId]?.status === 'win')
}

console.log('\n=== 10. 回弹待写：不能继续行动或再指认；刷新后恢复成「待补写现场反应」（D2） ===')
{
  const { caseId, branchId } = await bootCase()
  await g().act('检查柜台下的借书登记')
  control.accuseVerdict = 'lose'
  await g().prepareAccusation('是后巷的陌生人偷走了书', ['ev-1'])
  control.reboundFail = 1
  await g().confirmAccusation()
  const before = g().session
  const transcriptBefore = before.transcript.length
  check('回弹失败：界面显示「待补写现场反应」', !!g().reboundPending)
  // P1-7：主记录改成写进分支文件，localStorage 只做迁移兜底。
  check(
    '回弹失败：待写的回弹写进分支文件',
    before.store.getBranch(caseId, branchId).pendingRebound?.anchorTurnId === before.checkpoints[before.checkpoints.length - 1]?.turnId,
  )
  check('回弹失败：本地保留兜底备份，防分支异步落盘失败后刷新就丢', loadPendingRebound(caseId, branchId) !== null)
  check('回弹失败：失败次数还没加（状态没动）', before.state.failedAccusationCount === 0)
  await g().act('先不管了，去后巷看看')
  // 行动失败的原因显示在那条玩家消息气泡下（顶部横幅不重复）
  const refusal = String(g().pendingTurn?.error ?? g().error ?? '')
  check('回弹待写时不能继续行动', refusal.includes('现场反应还没写完') && g().session.transcript.length === transcriptBefore, refusal)

  // 模拟刷新：从仓库重建会话（不是接回内存里的会话）
  check('刷新：重新读档成功', g().restoreLatest())
  check('刷新：读回来的是重建的会话', g().session !== before)
  check('刷新：仍是「待补写现场反应」，不能零代价撤回', !!g().reboundPending && !!g().session.pendingRebound)
  check('刷新：已从分支主真源恢复后，本地备份才清理', loadPendingRebound(caseId, branchId) === null)
  await g().prepareAccusation('换个说法再指一次', ['ev-1'])
  check('刷新后也不能换个说法重新指认', String(g().error ?? '').includes('现场反应还没写完'), String(g().error))

  await g().confirmAccusation()
  const after = g()
  check(
    '补写现场反应后：待写标记清掉（分支文件与本地缓存都不留）',
    after.reboundPending === null && !after.session.store.getBranch(caseId, branchId).pendingRebound && loadPendingRebound(caseId, branchId) === null,
  )
  check('补写现场反应后：失败次数 +1、正文多一条', after.session.state.failedAccusationCount === 1 && after.session.transcript.length === transcriptBefore + 1)
}

console.log('\n=== 11. 趁生成时分支不被锁；回大厅后台转圈不消失；后台完成提示指名分支（C-P2-9 / A14 / A15） ===')
let busyCase = ''
let busyBranch = ''
let sideBranch = ''
{
  control.holdTurn = true
  const pending = g().act('拖延一下，慢慢翻')
  await waitFor(() => control.turnWaiting)
  const busySession = g().session
  busyCase = busySession.caseInstanceId!
  busyBranch = busySession.branchId!
  g().branch(busySession.checkpoints[0].turnId, '趁生成分支')
  sideBranch = g().session.branchId!
  check('趁生成时分出新分支：新分支不被旧分支的 busy 锁住', g().busy === false)
  check('侧栏仍显示旧分支在生成', g().busyBranchIds.includes(busyBranch))
  g().init()
  check('回大厅：后台分支的转圈还在', g().busyBranchIds.includes(busyBranch) && g().busy === false, JSON.stringify(g().busyBranchIds))
  control.holdTurn = false
  control.release?.()
  await pending
  check('后台完成：提示指名分支，不是「其他分支」', String(g().notice ?? '').includes('分支「') && !String(g().notice ?? '').includes('其他分支'), String(g().notice))
  check('后台完成：转圈收掉', g().busyBranchIds.length === 0)
}

console.log('\n=== 12. 删除正在生成的分支：先中断，提示「已删除」而不是「切回即可看到」（A11 / C-P2-2 / E10） ===')
{
  // 回到刚才那条分支上再发一回合，生成中切走、删掉它
  const store = g().session.store
  const targetCase = busyCase
  g().loadCase(targetCase, busyBranch)
  control.holdTurn = true
  const pending = g().act('再磨蹭一会儿')
  await waitFor(() => control.turnWaiting)
  g().loadCase(targetCase, sideBranch)
  store.deleteBranch(targetCase, busyBranch)
  const aborted = g().abortTasksFor(targetCase, busyBranch)
  check('删分支时中断了它上面的生成', aborted === 1, String(aborted))
  control.holdTurn = false
  control.release?.()
  await pending
  const notice = String(g().notice ?? '')
  check('删除后提示「已删除」', notice.includes('已删除'), notice)
  check('删除后不再提示「切回即可看到 / 可重新生成」', !notice.includes('切回'), notice)
  check('删除后转圈收掉', g().busyBranchIds.length === 0)
}

console.log('\n=== 13. 同步刷新界面不抹掉乐观回显（E18） ===')
{
  useGameStore.setState({ pendingTurn: { text: '刚发出去的那句话', startedAt: Date.now(), status: 'failed', retry: async () => {} } })
  g().cancelAccusation()
  check('收起理解卡后玩家消息气泡还在', g().pendingTurn?.text === '刚发出去的那句话')
  useGameStore.setState({ pendingTurn: null })
}

console.log('\n=== 14. 难度页失败卡不带回卷宗页（E12） ===')
{
  g().init()
  await g().requestScenes()
  g().chooseScene(0)
  useGameStore.setState({ prepError: { stage: 'truth_generate', message: '模拟：真相生成失败' } })
  g().backToScenes()
  check('返回三份卷宗：失败卡清掉', g().prepError === null)
  useGameStore.setState({ prepError: { stage: 'truth_generate', message: '模拟：真相生成失败' } })
  g().chooseScene(1)
  check('改选别的卷宗：旧失败卡清掉', g().prepError === null)
}

console.log('\n=== 15. 输入框草稿按「案件:分支」分槽（E13） ===')
{
  const composer = useComposerStore.getState()
  composer.switchScope('case-a:branch-1')
  useComposerStore.getState().setDraft('A 分支写了一半')
  useComposerStore.getState().switchScope('case-a:branch-2')
  check('换分支：输入框不带上一条分支的半句话', useComposerStore.getState().draft === '')
  useComposerStore.getState().setDraft('B 分支的草稿')
  useComposerStore.getState().switchScope('case-a:branch-1')
  check('切回：还原这条分支自己的草稿', useComposerStore.getState().draft === 'A 分支写了一半')
  useComposerStore.getState().switchScope('case-a:branch-2')
  check('再切过去：那边的草稿也还在', useComposerStore.getState().draft === 'B 分支的草稿')
}

__setChatTransportForTest(null)
console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
