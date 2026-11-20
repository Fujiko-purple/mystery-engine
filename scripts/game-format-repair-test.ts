/**
 * 格式校验与修复层测试。
 *
 * 覆盖：
 * - 每个阶段 validator 的合法/非法输入与错误码；
 * - 通用执行器：自动修复 1 次、再修复、REPAIR_IMPOSSIBLE、失败不静默；
 * - 空返回是生成失败（EmptyGenerationError），不进格式修复，修复模型不代写正文；
 * - controller 接线：场景 / 真相 / 修正 / 开场 / 回合 / State-Sync / 推理 / 裁决 / 后日谈；
 * - 修复调用仍只用原阶段工具，没有第七个工具。
 */

import { __setChatTransportForTest, type ChatResult } from '../src/game/runtime/llm-http'
import {
  runWithFormatRepair,
  buildFormatRepairMessages,
  isEmptyStageOutput,
  EmptyGenerationError,
  FormatRepairNeededError,
  type StageOutput,
  type FormatValidation,
} from '../src/game/engine/format-repair'
import {
  FORMAT_CONTRACT_LIST,
  validateBlueprintOutput,
  validateEpilogueOutput,
  validateReasoningOutput,
  validateReviewOutput,
  validateSceneOutput,
  validateStateSyncOutput,
  validateSubmitTurnOutput,
  validateVerdictOutput,
} from '../src/game/engine/format-contracts'
import { TOOL_NAMES } from '../src/game/engine/tool-defs'
import {
  act,
  chooseScene,
  confirmVerdict,
  generateBlueprint,
  newGameSession,
  prepareVerdict,
  regenerateEpilogue,
  requestSceneOptions,
  startGame,
  submitHypothesis,
  type GameCallbacks,
  type GameSession,
} from '../src/game/runtime/game-controller'
import type { CaseBlueprint } from '../src/game/domain/blueprint'
import type { JournalCall } from '../src/game/governance/journal'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

/* ------------------------------------------------------------------ */
/* 夹具                                                                */
/* ------------------------------------------------------------------ */

function fixtureBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-mock',
    caseType: 'mystery',
    caseName: '雨夜旧书店',
    scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。',
      openingHook: '车票为什么在这里？',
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
      summary: '店主把借书登记写错了一行，车票是常客落下的。',
      coreMechanism: '借书登记错行，导致书与车票被误认。',
      motiveOrRootCause: '一场粗心造成的误会。',
      timeline: [{ time: '傍晚', event: '常客借书，店主写错登记', actors: ['npc-1'] }],
    },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{
      id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1',
      personality: { traits: ['谨慎', '自尊心强', '护短'], speechStyle: '慢吞吞，爱反问', valuesAndFears: '看重书店名声，怕被当成骗子' },
      secret: '登记写错行，他怕被追究。', knowledgeScope: '知道借书登记与常客；不知道车票主人后来的行踪。',
      initialAttitude: 'guarded',
      pressureRule: { calm: '敷衍几句', pressed: '反复搓手', exposed: '沉默后承认', wronglyAccused: '涨红脸赶人' },
      relationships: [],
      antagonistSpec: { logic: '保护书店', breakingPoint: '登记错行被当面指出', escapeCondition: '被当众羞辱' },
    }],
    keyEvidence: [
      { id: 'ev-1', title: '借书登记上的错行', category: '记录', evidence: '登记表第七行与第八行写反了。', pointsTo: '书被常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的借书登记', requiredLocationId: 'loc-1' }] },
      { id: 'ev-2', title: '车票上的日期', category: '物证', evidence: '车票日期与借书日期相同。', pointsTo: '车票是当日借书时落下的。', isRedHerring: false, accessPaths: [{ id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周出示借书登记并追问', requiredNpcId: 'npc-1' }] },
    ],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索', '基于已发现证据的质疑'], triggers: ['无据污蔑', '暴力威胁', '破坏现场'] },
    verdictSpec: { target: '借书登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到登记错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

const scenes = [
  { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你以受托整理旧书的临时店员身份进店盘点。' },
  { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后，教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生，发现教室后门没锁。' },
  { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
]

function toolResult(name: string, args: Record<string, unknown>): ChatResult {
  return {
    content: null,
    reasoning: null,
    toolCalls: [{ id: 'call-' + name, name, args, raw: { id: 'call-' + name, type: 'function', function: { name, arguments: JSON.stringify(args) } } }],
  }
}
function textResult(content: string): ChatResult {
  return { content, reasoning: null, toolCalls: [] }
}
function out(content: string, toolCalls: Array<{ name: string; args: Record<string, unknown> }> = []): StageOutput {
  return { content, toolCalls }
}

/* ------------------------------------------------------------------ */
/* 1. validator                                                        */
/* ------------------------------------------------------------------ */

console.log('\n=== 1. 阶段 validator ===')
const sceneOk = validateSceneOutput(out('', [{ name: 'set_scene_options', args: { intro: '导语', options: scenes } }]))
check('场景 3 候选通过', sceneOk.ok && sceneOk.value?.scenes.length === 3)
const sceneBad = validateSceneOutput(out('', [{ name: 'set_scene_options', args: { options: [scenes[0]] } }]))
check('场景候选不足报 scene.candidate_count', !sceneBad.ok && sceneBad.issues.some((i) => i.code === 'scene.candidate_count'))
const sceneHook = validateSceneOutput(out('', [{ name: 'set_scene_options', args: { options: scenes.map((s) => ({ ...s, playerHook: '' })) } }]))
check('场景缺 playerHook 报错', !sceneHook.ok && sceneHook.issues.some((i) => i.code === 'scene.missing_player_hook'))

const bp = fixtureBlueprint()
const bpOk = validateBlueprintOutput(out('', [{ name: 'save_case_outline', args: bp as unknown as Record<string, unknown> }]), '标准', 'truth_generate')
check('蓝图合法通过', bpOk.ok)
const bpEmpty = validateBlueprintOutput(out('', [{ name: 'save_case_outline', args: {} }]), '标准', 'truth_generate')
check('空蓝图报 truth_generate.invalid_blueprint', !bpEmpty.ok && bpEmpty.issues.some((i) => i.code === 'truth_generate.invalid_blueprint'))
check('空蓝图错误带字段人话', !bpEmpty.ok && bpEmpty.issues.some((i) => i.message.includes('caseType') || i.message.includes('caseName')))
const bpBand = validateBlueprintOutput(out('', [{ name: 'save_case_outline', args: { ...bp, riskRules: { ...bp.riskRules, maxRisk: 9 } } as unknown as Record<string, unknown> }]), '标准', 'truth_generate')
check('风险带越界报 truth_generate.risk_band', !bpBand.ok && bpBand.issues.some((i) => i.code === 'truth_generate.risk_band'))

const reviewPass = validateReviewOutput(out('**审查结论**：PASS\n**修改意见**：'))
check('审查 PASS 归一化通过', reviewPass.ok && reviewPass.value?.pass === true)
const reviewMissing = validateReviewOutput(out('这份蓝图看起来不错。'))
check('审查缺结论报 truth_review.missing_verdict', !reviewMissing.ok && reviewMissing.issues.some((i) => i.code === 'truth_review.missing_verdict'))
const reviewFail = validateReviewOutput(out('审查结论:FAIL\n修改意见:'))
check('审查 FAIL 缺意见报错', !reviewFail.ok && reviewFail.issues.some((i) => i.code === 'truth_review.missing_advice'))

const turnOk = validateSubmitTurnOutput(out('', [{ name: 'submit_turn', args: { body: '正文', options: ['a'] } }]))
check('回合 submit_turn 通过', turnOk.ok && turnOk.value?.usedTool === true)
const turnContent = validateSubmitTurnOutput(out('正文在 content'))
check('回合正文-only 通过并记 warning', turnContent.ok && turnContent.value?.usedTool === false && (turnContent.warnings?.length ?? 0) > 0)
const turnEmpty = validateSubmitTurnOutput(out(''))
check('回合完全空返回报 turn.empty_output', !turnEmpty.ok && turnEmpty.issues.some((i) => i.code === 'turn.empty_output'))
check('空返回不当成 body 缺字段', !turnEmpty.ok && turnEmpty.issues.every((i) => i.code !== 'turn.missing_body'))
const turnNoBody = validateSubmitTurnOutput(out('', [{ name: 'submit_turn', args: { options: ['a'] } }]))
check('有 submit_turn 但 body 空报 turn.missing_body', !turnNoBody.ok && turnNoBody.issues.some((i) => i.code === 'turn.missing_body'))

const allowed = { evidenceIds: ['ev-1'], npcIds: ['npc-1'], locationIds: ['loc-1'] }
const syncBad = validateStateSyncOutput(out('不是 JSON'), allowed)
check('State-Sync 非法 JSON 报 state_sync.invalid_patch', !syncBad.ok && syncBad.issues.some((i) => i.code === 'state_sync.invalid_patch'))
const syncOk = validateStateSyncOutput(out('{"unlockedEvidenceIds":["ev-1","ev-x"],"options":["a"]}'), allowed)
check('State-Sync 合法补丁过滤未知 ID', syncOk.ok && syncOk.value?.unlockedEvidenceIds.join(',') === 'ev-1')

const reasoningBad = validateReasoningOutput(out('', [{ name: 'feedback_mind_palace', args: { mode: 'bad', feedback: '' } }]))
check('复盘非法 mode + 空 feedback 都报错', !reasoningBad.ok && reasoningBad.issues.length >= 2)
const reasoningOk = validateReasoningOutput(out('', [{ name: 'feedback_mind_palace', args: { mode: 'guide', feedback: '先看登记。' } }]))
check('复盘合法通过', reasoningOk.ok && reasoningOk.value?.mode === 'guide')

const verdictBad = validateVerdictOutput(out('', [{ name: 'submit_verdict', args: { verdict: 'lose', conclusionText: '结论', reason: '理由' } }]))
check('裁决缺 target 报错', !verdictBad.ok && verdictBad.issues.some((i) => i.code === 'accuse.missing_target'))
check('裁决 lose 缺 loseReasonType 报错', !verdictBad.ok && verdictBad.issues.some((i) => i.code === 'accuse.missing_lose_reason'))
const verdictOk = validateVerdictOutput(out('', [{ name: 'submit_verdict', args: { targetText: '登记', conclusionText: '误拿', verdict: 'win', reason: '证据成立', citedEvidenceIds: ['ev-1'] } }]))
check('裁决合法通过', verdictOk.ok && verdictOk.value?.verdict === 'win')

const epilogueEmpty = validateEpilogueOutput(out(''))
check('后日谈空正文报错', !epilogueEmpty.ok && epilogueEmpty.issues[0].code === 'epilogue.empty_text')
const epilogueJson = validateEpilogueOutput(out('{"text":"x"}'))
check('后日谈 JSON 报错', !epilogueJson.ok && epilogueJson.issues[0].code === 'epilogue.json_instead_of_text')
const epilogueOk = validateEpilogueOutput(out('雨停之后，书店重新安静下来。'))
check('后日谈纯正文通过', epilogueOk.ok)

check('格式契约覆盖 11 个阶段', FORMAT_CONTRACT_LIST.length === 11, String(FORMAT_CONTRACT_LIST.length))
check('工具仍是 6 个，没有第七个', TOOL_NAMES.length === 6)
check('State-Sync 是 fail-open 且不弹失败卡', FORMAT_CONTRACT_LIST.find((c) => c.stage === 'state_sync')?.failOpen === true && (FORMAT_CONTRACT_LIST.find((c) => c.stage === 'state_sync')?.failureOptions.length ?? 1) === 0)
check('所有非 fail-open 阶段都有三选项', FORMAT_CONTRACT_LIST.filter((c) => !c.failOpen).every((c) => c.failureOptions.join(',') === 'retry_repair,regenerate,cancel'))

/* ------------------------------------------------------------------ */
/* 2. 通用执行器                                                       */
/* ------------------------------------------------------------------ */

console.log('\n=== 2. 通用执行器 ===')
function simpleReq(responses: StageOutput[], repairs: StageOutput[], limit = 1) {
  const reports: string[] = []
  const req = {
    stage: 'unit',
    label: '单元校验',
    tools: [],
    messages: [{ role: 'system' as const, content: '原始 system' }],
    systemPrompt: '共享修复规则',
    preserveFields: ['body'],
    autoRepairLimit: limit,
    primary: async () => responses.shift()!,
    callRepair: async () => repairs.shift()!,
    validate: (value: StageOutput): FormatValidation<string> => value.content.includes('OK')
      ? { ok: true, value: value.content, issues: [] }
      : { ok: false, issues: [{ code: 'unit.bad', message: '缺少 OK' }] },
    onValidation: (report: { label: string; ok: boolean }) => reports.push(report.label + ':' + (report.ok ? 'ok' : 'fail')),
  }
  return { req, reports }
}

const firstRepair = simpleReq([out('bad')], [out('OK')])
const repaired = await runWithFormatRepair(firstRepair.req)
check('首次非法 -> 自动修复合法', repaired.status === 'repaired' && repaired.value === 'OK')
check('自动修复只调用 1 次', repaired.repairAttempts === 1)
check('校验过程记录主调用与修复后', firstRepair.reports.join('|').includes('单元校验:fail') && firstRepair.reports.join('|').includes('单元校验（修复后）:ok'))

const stillBad = simpleReq([out('bad')], [out('still bad')])
let threw: unknown = null
try { await runWithFormatRepair(stillBad.req) } catch (error) { threw = error }
check('修复仍非法 -> FormatRepairNeededError', threw instanceof FormatRepairNeededError)
const repairError = threw as FormatRepairNeededError
check('错误带 attempts=1', repairError.attempts === 1)
check('错误带统一三选项', repairError.failureOptions.join(',') === 'retry_repair,regenerate,cancel')
check('错误带 retry 闭包', typeof repairError.retry === 'function')

const manual = simpleReq([out('bad')], [out('still bad'), out('OK')])
let manualError: FormatRepairNeededError | null = null
try { await runWithFormatRepair(manual.req) } catch (error) { manualError = error as FormatRepairNeededError }
const manualValue = await manualError!.retry!()
check('玩家手动再修复可以继续修到成功', manualValue === 'OK')

const impossible = simpleReq([out('bad')], [out('REPAIR_IMPOSSIBLE\n缺少 body')])
let impossibleError: FormatRepairNeededError | null = null
try { await runWithFormatRepair(impossible.req) } catch (error) { impossibleError = error as FormatRepairNeededError }
check('REPAIR_IMPOSSIBLE 转成可用错误码', impossibleError?.issues.some((i) => i.code === 'repair.impossible') === true)

const noAuto = simpleReq([out('bad')], [out('OK')], 0)
let noAutoError: FormatRepairNeededError | null = null
try { await runWithFormatRepair(noAuto.req) } catch (error) { noAutoError = error as FormatRepairNeededError }
check('autoRepairLimit=0 时直接交玩家', noAutoError?.attempts === 0)
/* ------------------------------------------------------------------ */
/* 2b. 空返回 = 生成失败，不是格式错误                                  */
/* ------------------------------------------------------------------ */

console.log('\n=== 2b. 空返回 = 生成失败 ===')
{
  const empty = simpleReq([out('')], [out('OK')])
  let emptyThrew: unknown = null
  try { await runWithFormatRepair(empty.req) } catch (error) { emptyThrew = error }
  check('主调用完全空返回 -> EmptyGenerationError', emptyThrew instanceof EmptyGenerationError)
  check('空返回不调修复模型', !empty.reports.some((item) => item.startsWith('单元校验')))
  check('空返回记一条「生成结果检查」失败', empty.reports.includes('生成结果检查:fail'))

  const reasoningOnly = simpleReq([{ content: '', reasoning: '我想想…', toolCalls: [] }], [out('OK')])
  let reasoningThrew: unknown = null
  try { await runWithFormatRepair(reasoningOnly.req) } catch (error) { reasoningThrew = error }
  check('只有思考、没有正文与工具调用也算空返回', reasoningThrew instanceof EmptyGenerationError)

  check('isEmptyStageOutput 认为空白 content 是空', isEmptyStageOutput(out('   ')) === true)
  check('isEmptyStageOutput 认为有工具调用不是空', isEmptyStageOutput(out('', [{ name: 'submit_turn', args: {} }])) === false)

  // 修复模型自己空手而归：玩家点「再修复」必须短路，不能让它写正文
  const base = simpleReq([out('bad')], [out('')])
  let repairCalls = 0
  const counted = { ...base.req, callRepair: async () => { repairCalls += 1; return out('') } }
  let emptyRepairError: FormatRepairNeededError | null = null
  try { await runWithFormatRepair(counted) } catch (error) { emptyRepairError = error as FormatRepairNeededError }
  check('修复空手而归仍交玩家', emptyRepairError instanceof FormatRepairNeededError)
  const callsAfterFirst = repairCalls
  let shortCircuitError: FormatRepairNeededError | null = null
  try { await emptyRepairError!.retry!() } catch (error) { shortCircuitError = error as FormatRepairNeededError }
  check('再修复遇空输入直接短路，不再调模型', repairCalls === callsAfterFirst)
  check('短路给出 repair.empty_input', shortCircuitError?.issues.some((i) => i.code === 'repair.empty_input') === true)

  const emptyMessages = buildFormatRepairMessages({
    messages: [{ role: 'system', content: '原始 system' }],
    systemPrompt: '共享修复规则',
    stage: 'turn',
    label: '行动输出格式校验',
    tool: 'submit_turn',
    preserveFields: ['正文 body'],
    issues: [{ code: 'turn.empty_output', message: '什么都没生成' }],
    attempt: 1,
    illegal: out(''),
  })
  const repairUser = String(emptyMessages[emptyMessages.length - 1].content ?? '')
  check('空输入的修复指令只准报不可修复', repairUser.includes('REPAIR_IMPOSSIBLE') && repairUser.includes('禁止新写正文'))
  check('空输入的修复指令不再要求原样保留', !repairUser.includes('必须原样保留'))
}


/* ------------------------------------------------------------------ */
/* 3. controller 接线                                                  */
/* ------------------------------------------------------------------ */

const queues = new Map<string, ChatResult[]>()
let calls: JournalCall[] = []
let validations: string[] = []
let lastRouteStage = ''
function enqueue(key: string, ...results: ChatResult[]): void {
  queues.set(key, [...(queues.get(key) ?? []), ...results])
}
function resetQueues(): void {
  queues.clear()
  calls = []
  validations = []
  lastRouteStage = ''
}
__setChatTransportForTest(async (_messages, _tools, opts) => {
  const repair = opts.promptId === 'format-repair'
  if (repair) lastRouteStage = opts.routeStage ?? ''
  const key = repair ? opts.stage + ':repair' : String(opts.stage)
  const queue = queues.get(key)
  if (!queue || queue.length === 0) throw new Error('测试未准备响应：' + key)
  return queue.shift()!
})
function callbacks(): GameCallbacks {
  return {
    onCall: (call) => { calls.push(call) },
    onValidation: (report) => { validations.push(report.label + ':' + (report.ok ? 'ok' : 'fail')) },
  }
}
function sceneResult(): ChatResult {
  return toolResult('set_scene_options', { intro: '三份卷宗在雨声里等你翻开。', options: scenes })
}
async function selectedSession(): Promise<GameSession> {
  const session = newGameSession()
  enqueue('scene_generate', sceneResult())
  await requestSceneOptions(session, callbacks())
  chooseScene(session, 0)
  return session
}
async function lockedSession(): Promise<GameSession> {
  const session = await selectedSession()
  enqueue('truth_generate', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  enqueue('truth_review', textResult('审查结论:PASS\n修改意见:'))
  await generateBlueprint(session, '标准', callbacks())
  return session
}
async function playingSession(): Promise<GameSession> {
  const session = await lockedSession()
  enqueue('opening', toolResult('start_game', {
    body: '你推开门，雨水味和旧纸味一起涌上来。老周站在柜台后，手指压着一张借书登记。',
    options: ['检查柜台下的借书登记', '问老周车票的事', '去后巷看看'],
    unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1',
  }))
  await startGame(session, callbacks())
  return session
}

console.log('\n=== 3. 场景生成修复 ===')
resetQueues()
{
  const session = newGameSession()
  enqueue('scene_generate', toolResult('set_scene_options', { intro: '导语', options: [scenes[0]] }))
  enqueue('scene_generate:repair', toolResult('set_scene_options', { intro: '导语', options: scenes }))
  await requestSceneOptions(session, callbacks())
  check('场景非法 -> 修复后进入 scene-select', session.state.phase === 'scene-select' && session.state.sceneOptions.length === 3)
  check('场景修复调用记录为 format-repair', calls.some((c) => c.promptId === 'format-repair' && c.kind === 'format-repair'))
  check('场景修复记录原阶段 stage', calls.some((c) => c.promptId === 'format-repair' && c.stage === 'scene_generate'))
  check('修复调用使用 format_repair 模型路由', lastRouteStage === 'format_repair')
}

console.log('\n=== 4. 真相生成修复 ===')
resetQueues()
{
  const session = await selectedSession()
  enqueue('truth_generate', toolResult('save_case_outline', {}))
  enqueue('truth_generate:repair', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  enqueue('truth_review', textResult('审查结论:PASS\n修改意见:'))
  await generateBlueprint(session, '标准', callbacks())
  check('空蓝图 -> 自动修复后成功锁定', session.blueprint?.caseName === '雨夜旧书店')
  check('真相修复调用带 validationCodes', calls.some((c) => c.promptId === 'format-repair' && (c.validationCodes ?? []).includes('truth_generate.invalid_blueprint')))
  check('真相修复后仍走审查', calls.some((c) => c.stage === 'truth_review' && c.promptId === 'truth-review'))
}

console.log('\n=== 5. 真相修复失败 + 手动再修复 ===')
resetQueues()
{
  const session = await selectedSession()
  enqueue('truth_generate', toolResult('save_case_outline', {}))
  enqueue('truth_generate:repair', toolResult('save_case_outline', {}))
  let failure: FormatRepairNeededError | null = null
  try { await generateBlueprint(session, '标准', callbacks()) } catch (error) { failure = error as FormatRepairNeededError }
  check('自动修复也失败 -> 交给玩家', failure instanceof FormatRepairNeededError && failure.stage === 'truth_generate')
  check('失败时不写 checkpoint / caseInstance', session.blueprint === null && session.caseInstanceId === null)
  check('失败时带 resume 续跑入口', typeof failure?.resume === 'function')
  enqueue('truth_generate:repair', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  enqueue('truth_review', textResult('审查结论:PASS\n修改意见:'))
  await failure!.resume!(callbacks())
  check('玩家再修复成功后继续审查并锁定', session.blueprint?.caseName === '雨夜旧书店' && !!session.caseInstanceId)
}

console.log('\n=== 6. 真相修正修复 ===')
resetQueues()
{
  const session = await selectedSession()
  enqueue('truth_generate', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  enqueue('truth_review', textResult('审查结论:FAIL\n修改意见:premise.sceneDesc 需要补充雨天细节。'), textResult('审查结论:PASS\n修改意见:'))
  enqueue('truth_revise', toolResult('save_case_outline', {}))
  enqueue('truth_revise:repair', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  await generateBlueprint(session, '标准', callbacks())
  check('修正空蓝图 -> 修复后重新审查通过', session.blueprint?.caseName === '雨夜旧书店')
  check('修正修复后重新调用了审查', calls.filter((c) => c.stage === 'truth_review').length === 2)
}

console.log('\n=== 6b. 审查修复不能重新判案 ===')
resetQueues()
{
  const session = await selectedSession()
  enqueue('truth_generate', toolResult('save_case_outline', bp as unknown as Record<string, unknown>))
  enqueue('truth_review', textResult('审查结论:FAIL\n修改意见:'))
  enqueue('truth_review:repair', textResult('审查结论:PASS\n修改意见:'))
  let failure: FormatRepairNeededError | null = null
  try { await generateBlueprint(session, '标准', callbacks()) } catch (error) { failure = error as FormatRepairNeededError }
  check('修复把 FAIL 改成 PASS 被拒', failure instanceof FormatRepairNeededError && failure.stage === 'truth_review')
  check('被拒后不锁定真相', session.blueprint === null)
  check('错误码指出改判', failure?.issues.some((issue) => issue.code === 'truth_review.verdict_changed') === true)
}

console.log('\n=== 7. 开场修复保留正文 ===')
resetQueues()
{
  const session = await lockedSession()
  const original = '原始开场正文：雨水顺着门缝漫进来，老周没有抬头。'
  enqueue('opening', textResult(original), textResult(original))
  enqueue('opening:repair', toolResult('start_game', {
    body: '修复模型擅自改写的开场正文。',
    options: ['检查登记', '问老周', '去后巷'],
  }))
  await startGame(session, callbacks())
  check('开场进入 playing', session.state.phase === 'playing')
  check('开场正文保留原样，不被修复改写', session.transcript[0]?.narratorBody === original)
  check('开场选项来自修复结果', session.state.options.length === 3)
  check('开场记录工具补调', calls.some((c) => c.kind === 'tool-repair'))
  check('开场记录格式修复', calls.some((c) => c.kind === 'format-repair'))
}

console.log('\n=== 8. 回合修复后仍走 reducer ===')
resetQueues()
{
  const session = await playingSession()
  const body = '你俯身检查柜台下的借书登记。第七行与第八行明显写反了，墨迹还新。'
  enqueue('turn', {
    content: null,
    reasoning: null,
    toolCalls: [
      { id: 'a', name: 'submit_turn', args: { body, options: ['a'] }, raw: { id: 'a', type: 'function', function: { name: 'submit_turn', arguments: '{}' } } },
      { id: 'b', name: 'submit_turn', args: { body, options: ['b'] }, raw: { id: 'b', type: 'function', function: { name: 'submit_turn', arguments: '{}' } } },
    ],
  })
  enqueue('turn:repair', toolResult('submit_turn', { body, options: ['把登记推到老周面前'], unlockedEvidenceIds: ['ev-1'], npcDeltas: [], riskDelta: { delta: 0, reason: '' } }))
  await act(session, '检查柜台下的借书登记', callbacks())
  check('多工具调用 -> 修复后提交成功', session.state.turnCount === 1)
  check('修复保留正文', session.transcript[1]?.narratorBody === body)
  check('修复后仍走 reducer 解锁证据', !!session.state.discoveredEvidence['ev-1'])
}

console.log('\n=== 8b. 行动回合空返回 -> 生成失败，修复模型不代写 ===')
resetQueues()
{
  const session = await playingSession()
  const transcriptBefore = session.transcript.length
  enqueue('turn', { content: null, reasoning: null, toolCalls: [] })
  let failure: unknown = null
  try { await act(session, '检查柜台下的借书登记', callbacks()) } catch (error) { failure = error }
  check('行动回合空返回判为生成失败', failure instanceof EmptyGenerationError)
  check('空返回不触发格式修复调用', !calls.some((c) => c.promptId === 'format-repair'))
  check('空返回不落回合、不改 transcript', session.state.turnCount === 0 && session.transcript.length === transcriptBefore)
  check('空返回在过程面板记一条生成结果检查', validations.some((item) => item.startsWith('生成结果检查:fail')))
  console.log('    （失败提示：' + (failure instanceof Error ? failure.message : String(failure)) + '）')
}

console.log('\n=== 9. State-Sync 补丁格式修复 ===')
resetQueues()
{
  const session = await playingSession()
  const body = '你俯身检查柜台，发现了借书登记上的错行，第七行与第八行明显写反了，墨迹还新。'
  enqueue('turn', toolResult('submit_turn', { body, options: ['把登记推到老周面前'], unlockedEvidenceIds: [], npcDeltas: [], riskDelta: { delta: 0, reason: '' } }))
  enqueue('state_sync', textResult('补丁如下：不是 JSON'))
  enqueue('state_sync:repair', textResult('{"unlockedEvidenceIds":["ev-1"],"options":["把登记推到老周面前"]}'))
  await act(session, '检查柜台下的借书登记', callbacks())
  check('State-Sync 非法补丁 -> 修复后合并', !!session.state.discoveredEvidence['ev-1'])
  check('State-Sync 修复记录 format-repair', calls.some((c) => c.stage === 'state_sync' && c.promptId === 'format-repair'))
}

console.log('\n=== 10. 推理修复 ===')
resetQueues()
{
  const session = await playingSession()
  enqueue('reasoning', toolResult('feedback_mind_palace', { mode: 'invalid', feedback: '你先把登记和车票日期放在一起。' }))
  enqueue('reasoning:repair', toolResult('feedback_mind_palace', { mode: 'correct', feedback: '你先把登记和车票日期放在一起。' }))
  await submitHypothesis(session, '老周写错了登记。', callbacks())
  check('推理非法 mode -> 修复后写入复盘', session.state.mindPalace?.mode === 'correct')
  check('推理修复保留 feedback 文本', session.state.mindPalace?.feedback === '你先把登记和车票日期放在一起。')
}

console.log('\n=== 11. 裁决修复 ===')
resetQueues()
{
  const session = await playingSession()
  enqueue('accuse', toolResult('submit_verdict', { conclusionText: '登记写错导致误拿。', verdict: 'win', reason: '证据成立', citedEvidenceIds: ['ev-1'] }))
  enqueue('accuse:repair', toolResult('submit_verdict', { targetText: '借书登记错行', conclusionText: '登记写错导致误拿。', verdict: 'win', reason: '证据成立', citedEvidenceIds: ['ev-1'] }))
  const pending = await prepareVerdict(session, '登记写错了。', [], callbacks())
  check('裁决缺字段 -> 修复后生成 pending', pending.targetText === '借书登记错行' && pending.verdict === 'win')
  check('裁决修复记录 format-repair', calls.some((c) => c.stage === 'accuse' && c.promptId === 'format-repair'))
}

console.log('\n=== 12. 后日谈空返回 -> 生成失败，不再由修复模型代写 ===')
resetQueues()
{
  const session = await playingSession()
  enqueue('accuse', toolResult('submit_verdict', { targetText: '借书登记错行', conclusionText: '登记写错导致误拿。', verdict: 'win', reason: '证据成立', citedEvidenceIds: ['ev-1'] }))
  enqueue('epilogue', textResult(''))
  enqueue('epilogue:repair', textResult('修复模型擅自写的后日谈正文。'))
  await prepareVerdict(session, '登记写错了。', [], callbacks())
  let failure: unknown = null
  try { await confirmVerdict(session, callbacks()) } catch (error) { failure = error }
  check('后日谈空返回判为生成失败', failure instanceof EmptyGenerationError)
  check('后日谈空返回不再调修复模型', !calls.some((c) => c.stage === 'epilogue' && c.promptId === 'format-repair'))
  check('后日谈空返回不落空正文', !(session.state.ending?.epilogueText ?? '').trim())
  // 玩家选「重新生成后日谈」：只重跑后日谈这一阶段
  enqueue('epilogue', textResult('雨停时，老周把登记本合上，低声说了一句「是我写错了」。'))
  await regenerateEpilogue(session, callbacks())
  check('重新生成后日谈成功落盘', (session.state.ending?.epilogueText ?? '').includes('是我写错了'))
}

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) {
  console.error('失败: ' + fail)
  process.exit(1)
}
