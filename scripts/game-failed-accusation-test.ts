/**
 * 终局裁决失败分支：纯函数门控 + 回弹校验矩阵（不调模型、不碰网络）。
 * 运行：npx tsx scripts/game-failed-accusation-test.ts
 *
 * 覆盖：
 * - planVerdict：win / lose_insufficient / rebound 三选一，只做证据门控，不计算 Risk；
 * - evaluateEvidenceGate：未发现引用、低于下限、未覆盖合法路径；
 * - validateReboundOutput：riskDelta 0..maxRisk、consequenceType 与 Risk 一致性、
 *   禁止解锁证据 / 移动 / fled、缺 reason / 缺 body / 空 options。
 */

import type { CaseBlueprint } from '../src/game/domain/blueprint'
import { createInitialGameState } from '../src/game/domain/state'
import { applyFailedAccusation, applyStartGame, applyTurnPatch, REBOUND_RISK_REASON } from '../src/game/engine/state-reducer'
import { evaluateEvidenceGate, planVerdict } from '../src/game/engine/verdict'
import { validateReboundOutput } from '../src/game/engine/format-contracts'
import type { StageOutput } from '../src/game/engine/format-repair'

let pass = 0
let fail = 0

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + (detail ? '  ' + detail : ''))
  }
}

function blueprintWith(maxRisk = 3): CaseBlueprint {
  return {
    caseId: 'case-rebound',
    caseType: 'mystery',
    caseName: '雨夜旧书店',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。',
      openingHook: '车票为什么在这里？',
      initialLocationId: 'loc-1',
      protagonist: {
        role: '受托整理旧书的临时店员',
        connection: '店主是介绍你来打工的老邻居',
        stake: '你想弄清车票为什么在书里',
        access: '店主允许你整理柜台与登记',
        limits: '你不知道最近谁值过夜班',
      },
    },
    worldTruth: {
      summary: '店主把借书登记写错了一行，车票是常客落下的。',
      coreMechanism: '登记错行导致书与车票被误认。',
      motiveOrRootCause: '一场粗心造成的误会。',
      timeline: [{ time: '傍晚', event: '常客借书，店主写错登记', actors: ['npc-1'] }],
    },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{
      id: 'npc-1',
      name: '老周',
      publicIdentity: '旧书店店主',
      initialLocationId: 'loc-1',
      personality: { traits: ['谨慎'], speechStyle: '慢吞吞', valuesAndFears: '看重书店名声' },
      secret: '登记写错行。',
      knowledgeScope: '知道借书登记与常客。',
      initialAttitude: 'guarded',
      pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' },
      relationships: [],
    }],
    keyEvidence: [
      {
        id: 'ev-1',
        title: '借书登记上的错行',
        category: '记录',
        evidence: '登记表第七行与第八行写反了。',
        pointsTo: '书被常客借走。',
        isRedHerring: false,
        accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的借书登记', requiredLocationId: 'loc-1' }],
      },
      {
        id: 'ev-2',
        title: '车票上的日期',
        category: '物证',
        evidence: '车票日期与借书日期相同。',
        pointsTo: '车票是当日借书时落下的。',
        isRedHerring: false,
        accessPaths: [{ id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周出示借书登记并追问', requiredNpcId: 'npc-1' }],
      },
      {
        // 误导证据：故意放在后巷，用来验证「只勾了误导证据」不该直接判死。
        id: 'ev-3',
        title: '后巷垃圾桶里的碎收据',
        category: '物证',
        evidence: '收据被撕成两半，金额与借书无关。',
        pointsTo: '看上去像有人想掩盖借书时间（其实是别人扔的废纸）。',
        isRedHerring: true,
        accessPaths: [{ id: 'ap-3', sourceType: 'location', sourceId: 'loc-2', conditionText: '翻后巷的垃圾桶', requiredLocationId: 'loc-2' }],
      },
    ],
    riskRules: { maxRisk, protectedActions: ['常规探索'], triggers: ['无据污蔑', '暴力威胁'] },
    verdictSpec: {
      target: '借书登记错行',
      coreConclusion: '常客误拿',
      validProofPaths: [{ description: '找到登记错行', requiredEvidenceIds: ['ev-1'] }],
      minEvidenceFloor: 1,
    },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

/** 开局并解锁一条核心证据（ev-1）。 */
function playingState(blueprint: CaseBlueprint) {
  const initial = createInitialGameState(blueprint, '标准')
  const opened = applyStartGame(initial, blueprint, {
    body: '你推开门，雨水味和旧纸味一起涌上来。',
    options: ['检查柜台下的借书登记'],
    sceneLocationId: 'loc-1',
  })
  return applyTurnPatch(opened, blueprint, {
    body: '你俯身检查柜台下的借书登记，第七行与第八行果然写反了。',
    options: ['把登记推到老周面前'],
    unlockedEvidenceIds: ['ev-1'],
  }, { turnId: 'turn-1', turnNumber: 1, playerAction: '检查借书登记' })
}

/** 按顺序走到指定地点并解锁指定证据（每一步都走一次真实 applyTurnPatch）。 */
function stateDiscovering(
  blueprint: CaseBlueprint,
  steps: Array<{ evidenceIds: string[]; locationId: string }>,
) {
  let next = applyStartGame(createInitialGameState(blueprint, '标准'), blueprint, {
    body: '你推开门，雨水味和旧纸味一起涌上来。',
    options: ['看看四周'],
    sceneLocationId: 'loc-1',
  })
  steps.forEach((step, index) => {
    next = applyTurnPatch(next, blueprint, {
      body: '你把这一处翻了一遍。',
      options: ['继续'],
      unlockedEvidenceIds: step.evidenceIds,
      sceneLocationId: step.locationId,
    }, { turnId: 'turn-' + (index + 1), turnNumber: index + 1, playerAction: '翻查' })
  })
  return next
}

function reboundOutput(args: Record<string, unknown>): StageOutput {
  return { content: '', toolCalls: [{ name: 'submit_turn', args }] }
}

function validArgs(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    body: '老周把手按在登记本上，沉默了一会儿才说：这话可不能乱讲。',
    options: ['先缓和气氛', '换个方向核实'],
    consequenceType: 'reaction',
    riskDelta: { delta: 1, reason: '当着店主的面指认，场面明显僵住' },
    ...overrides,
  }
}

function issueCodes(output: StageOutput, context: { risk: number; maxRisk: number }): string[] {
  const result = validateReboundOutput(output, context)
  return result.issues.map((issue) => issue.code)
}

const blueprint = blueprintWith(3)
const state = playingState(blueprint)

console.log('========== 终局裁决失败分支（纯函数） ==========\n')

console.log('── 1. evaluateEvidenceGate ──')
const gateWin = evaluateEvidenceGate({ state, blueprint, citedEvidenceIds: ['ev-1'], requiresProof: true })
check('引用 ev-1 覆盖合法路径', gateWin.proofCovered)
check('引用 ev-1 证据面成立', gateWin.evidenceOk)
const gateNone = evaluateEvidenceGate({ state, blueprint, citedEvidenceIds: [], requiresProof: true })
check('空引用证据面不成立', !gateNone.evidenceOk)
check('空引用没有覆盖路径', !gateNone.proofCovered)
const gateUnknown = evaluateEvidenceGate({ state, blueprint, citedEvidenceIds: ['ev-1', 'ev-404'], requiresProof: false })
check('引用未发现证据直接不成立', !gateUnknown.evidenceOk && gateUnknown.invalidCited)
const gateCoreOnly = evaluateEvidenceGate({ state, blueprint, citedEvidenceIds: ['ev-1'], requiresProof: false })
check('lose 不要求证明路径', gateCoreOnly.evidenceOk)
check('门控暴露三个分判定（查得够 / 勾得够 / 有引用）', gateWin.discoveredOk && gateWin.citedOk && gateWin.hasAnyCitation)
check('空引用：hasAnyCitation=false', !gateNone.hasAnyCitation && !gateNone.citedOk)

console.log('\n── 2. planVerdict 三选一 ──')
check(
  'win 且证据成立 → win',
  planVerdict({ state, blueprint, verdict: 'win', citedEvidenceIds: ['ev-1'] }).kind === 'win',
)
check(
  'win 但空引用 → lose_insufficient',
  planVerdict({ state, blueprint, verdict: 'win', citedEvidenceIds: [] }).kind === 'lose_insufficient',
)
check(
  'win 但引用未发现证据 → lose_insufficient',
  planVerdict({ state, blueprint, verdict: 'win', citedEvidenceIds: ['ev-1', 'ev-404'] }).kind === 'lose_insufficient',
)
const rebound = planVerdict({
  state,
  blueprint,
  verdict: 'lose',
  loseReasonType: 'wrong_target',
  citedEvidenceIds: ['ev-1'],
})
check('指错但证据成立 → rebound', rebound.kind === 'rebound')
check('rebound 不预设结局', rebound.outcome === null)
check(
  '指错但空引用 → lose_insufficient',
  planVerdict({ state, blueprint, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: [] }).kind ===
    'lose_insufficient',
)
// 裁决的 insufficient_evidence 标签不再单独决定生死：查够且援引过 → 回弹；空手才判死。
check(
  '裁决自判证据不足 + 查够且援引过 → rebound',
  planVerdict({
    state,
    blueprint,
    verdict: 'lose',
    loseReasonType: 'insufficient_evidence',
    citedEvidenceIds: ['ev-1'],
  }).kind === 'rebound',
)
check(
  '裁决自判证据不足 + 空手 → lose_insufficient',
  planVerdict({
    state,
    blueprint,
    verdict: 'lose',
    loseReasonType: 'insufficient_evidence',
    citedEvidenceIds: [],
  }).kind === 'lose_insufficient',
)

console.log('\n── 2b. 证据门分叉：引用不足只降级、不判死（P0-2） ──')
// 核心证据 ev-1 与误导证据 ev-3 都入手：查得够（discoveredCore=1 ≥ floor=1），但引用的只有误导证据。
const redHerringState = stateDiscovering(blueprint, [
  { evidenceIds: ['ev-1'], locationId: 'loc-1' },
  { evidenceIds: ['ev-3'], locationId: 'loc-2' },
])
const redHerringGate = evaluateEvidenceGate({ state: redHerringState, blueprint, citedEvidenceIds: ['ev-3'] })
check('只引误导证据：算「有引用」，但不算「勾得够」', redHerringGate.hasAnyCitation && !redHerringGate.citedOk)
check('只引误导证据：查得够、但不到 win 门槛', redHerringGate.discoveredOk && !redHerringGate.evidenceOk)
check(
  '① 只引误导证据 → rebound（不再直接判死）',
  planVerdict({ state: redHerringState, blueprint, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: ['ev-3'] }).kind === 'rebound',
)
const emptyGate = evaluateEvidenceGate({ state: redHerringState, blueprint, citedEvidenceIds: [] })
check('空手：一条已入卷证据都没援引', !emptyGate.hasAnyCitation)
check(
  '空手 → lose_insufficient',
  planVerdict({ state: redHerringState, blueprint, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: [] }).kind ===
    'lose_insufficient',
)
check(
  '③ 引用未发现证据 → lose_insufficient',
  planVerdict({ state: redHerringState, blueprint, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: ['ev-1', 'ev-404'] }).kind ===
    'lose_insufficient',
)
// 下限抬到 2：用来区分「没查够」和「查够但没勾够」。
const floor2 = { ...blueprintWith(3), verdictSpec: { ...blueprintWith(3).verdictSpec, minEvidenceFloor: 2 } }
const onlyOneCore = stateDiscovering(floor2, [
  { evidenceIds: ['ev-1'], locationId: 'loc-1' },
  { evidenceIds: ['ev-3'], locationId: 'loc-2' },
])
check(
  '② 没查够（discoveredCore < floor）→ lose_insufficient',
  planVerdict({ state: onlyOneCore, blueprint: floor2, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: ['ev-1'] }).kind ===
    'lose_insufficient',
)
const twoCoreState = stateDiscovering(floor2, [
  { evidenceIds: ['ev-1'], locationId: 'loc-1' },
  { evidenceIds: ['ev-2'], locationId: 'loc-1' },
])
const oneCited = planVerdict({ state: twoCoreState, blueprint: floor2, verdict: 'lose', loseReasonType: 'wrong_target', citedEvidenceIds: ['ev-1'] })
check('查得够但只援引 1 条（floor=2）→ rebound', oneCited.kind === 'rebound')
check('该分叉的理由点明「援引不足」', oneCited.reason.includes('援引'))
check(
  'win 门槛没有放宽：floor=2 只援引 1 条 → lose_insufficient',
  planVerdict({ state: twoCoreState, blueprint: floor2, verdict: 'win', citedEvidenceIds: ['ev-1'] }).kind === 'lose_insufficient',
)

console.log('\n── 3. validateReboundOutput：合法输出 ──')
const okResult = validateReboundOutput(reboundOutput(validArgs()), { risk: 0, maxRisk: 3 })
check('合法回弹通过', okResult.ok)
check('回弹解析 consequenceType', okResult.value?.consequenceType === 'reaction')
check('回弹解析 riskDelta', okResult.value?.riskDelta === 1)
check('回弹解析 reason', okResult.value?.riskReason?.includes('僵住') === true)

console.log('\n── 4. validateReboundOutput：Risk 一致性 ──')
check(
  'reaction 触顶被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: { delta: 3, reason: '当众羞辱' } })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.reaction_maxed',
  ),
)
{
  // case_closed 与 social_fail 都是「本局到此为止」：触顶时按 social_fail 收口，不再打回重写。
  const normalized = validateReboundOutput(
    reboundOutput(validArgs({ consequenceType: 'case_closed', riskDelta: { delta: 3, reason: '当场撕破脸' } })),
    { risk: 0, maxRisk: 3 },
  )
  check('case_closed 触顶不再打回，按 social_fail 收口', normalized.ok && normalized.value?.consequenceType === 'social_fail')
  check('case_closed 收口带说明', (normalized.warnings ?? []).some((item) => item.includes('social_fail')))
}
check(
  'social_fail 未触顶被打回',
  issueCodes(
    reboundOutput(validArgs({ consequenceType: 'social_fail', riskDelta: { delta: 1, reason: '被赶出去' } })),
    { risk: 0, maxRisk: 3 },
  ).includes('rebound.social_not_maxed'),
)
check(
  'social_fail 触顶通过',
  validateReboundOutput(
    reboundOutput(validArgs({ consequenceType: 'social_fail', riskDelta: { delta: 3, reason: '被当场赶走' } })),
    { risk: 0, maxRisk: 3 },
  ).ok,
)
check(
  'reaction 留有余量通过',
  validateReboundOutput(
    reboundOutput(validArgs({ riskDelta: { delta: 2, reason: '公开质疑' } })),
    { risk: 0, maxRisk: 3 },
  ).ok,
)
check(
  'maxRisk=2 且 delta=2 时 social_fail 通过',
  validateReboundOutput(
    reboundOutput(validArgs({ consequenceType: 'social_fail', riskDelta: { delta: 2, reason: '只有两点容错' } })),
    { risk: 0, maxRisk: 2 },
  ).ok,
)
check(
  'maxRisk=2 时 delta=2 的 reaction 被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: { delta: 2, reason: '过头了' } })), { risk: 0, maxRisk: 2 }).includes(
    'rebound.reaction_maxed',
  ),
)

console.log('\n── 5. validateReboundOutput：字段边界 ──')
check(
  'riskDelta 超过 maxRisk 被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: { delta: 4, reason: '太多' } })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.invalid_risk_delta',
  ),
)
check(
  'riskDelta 负数被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: { delta: -1, reason: '降风险' } })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.invalid_risk_delta',
  ),
)
check(
  '缺 reason 被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: { delta: 1 } })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.missing_risk_reason',
  ),
)
check(
  '缺 riskDelta 被打回',
  issueCodes(reboundOutput(validArgs({ riskDelta: undefined })), { risk: 0, maxRisk: 3 }).includes('rebound.missing_risk'),
)
check(
  '非法 consequenceType 被打回',
  issueCodes(reboundOutput(validArgs({ consequenceType: 'continue' })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.invalid_consequence',
  ),
)
check(
  '空 body 被打回',
  issueCodes(reboundOutput(validArgs({ body: '  ' })), { risk: 0, maxRisk: 3 }).includes('rebound.missing_body'),
)
check(
  '空 options 只警告不失败',
  (() => {
    const result = validateReboundOutput(reboundOutput(validArgs({ options: [] })), { risk: 0, maxRisk: 3 })
    return result.ok && (result.warnings ?? []).some((item) => item.includes('兜底'))
  })(),
)
check(
  '回弹解锁证据被打回',
  issueCodes(reboundOutput(validArgs({ unlockedEvidenceIds: ['ev-2'] })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.evidence_forbidden',
  ),
)
check(
  '回弹移动地点被打回',
  issueCodes(reboundOutput(validArgs({ sceneLocationId: 'loc-2' })), { risk: 0, maxRisk: 3 }).includes(
    'rebound.move_forbidden',
  ),
)
check(
  '回弹 NPC fled 被打回',
  issueCodes(
    reboundOutput(validArgs({ npcDeltas: [{ npcId: 'npc-1', attitude: 'fled', reason: '跑了' }] })),
    { risk: 0, maxRisk: 3 },
  ).includes('rebound.npc_fled'),
)
check(
  '回弹 NPC 移动被打回',
  issueCodes(
    reboundOutput(validArgs({ npcDeltas: [{ npcId: 'npc-1', attitude: 'hostile', locationId: 'loc-2' }] })),
    { risk: 0, maxRisk: 3 },
  ).includes('rebound.npc_move'),
)
check(
  '回弹 NPC 敌对通过',
  validateReboundOutput(
    reboundOutput(validArgs({ npcDeltas: [{ npcId: 'npc-1', attitude: 'hostile', reason: '被当众指认' }] })),
    { risk: 0, maxRisk: 3 },
  ).ok,
)
check(
  '没有 submit_turn 被打回',
  (() => {
    const result = validateReboundOutput({ content: '只有正文', toolCalls: [] }, { risk: 0, maxRisk: 3 })
    return !result.ok && result.issues.some((issue) => issue.code === 'accusation_rebound.missing_tool')
  })(),
)

console.log('\n── 6. applyTurnPatch 的 Risk 增量边界 ──')
const reboundRiskState = applyTurnPatch(state, blueprint, {
  body: '老周把登记本合上，屋里的空气凝住了。',
  options: ['先退一步'],
  riskDelta: { delta: 2, reason: '当着店主的面指认错人' },
}, { turnId: 'rebound-1', turnNumber: 2, maxRiskDelta: blueprint.riskRules.maxRisk })
check('回弹允许一次加 2 点 Risk', reboundRiskState.risk === 2)
check('回弹 turnCount 只 +1', reboundRiskState.turnCount === 2)
check('Risk 未触顶时不结束', reboundRiskState.phase === 'playing')

let plainRejected = false
try {
  applyTurnPatch(state, blueprint, {
    body: '普通回合试图一次加 2 点。',
    options: ['继续'],
    riskDelta: { delta: 2, reason: '普通回合没有这个权限' },
  }, { turnId: 'turn-2', turnNumber: 2 })
} catch {
  plainRejected = true
}
check('普通回合仍拒绝一次加 2 点', plainRejected)

const failedTwice = applyFailedAccusation(applyFailedAccusation(state))
check('失败次数可累计', failedTwice.failedAccusationCount === 2)
check('累计失败不改 Risk', failedTwice.risk === state.risk)

console.log('\n── 7. 回弹 riskReason 不进 HUD 与结局摘要（D1） ──')
const leakyReason = '你冤枉了无辜的老周，真正写错登记的另有其人'
const privateRebound = applyTurnPatch(state, blueprint, {
  body: '老周把登记本合上，屋里的空气凝住了。',
  options: ['先退一步'],
  riskDelta: { delta: 1, reason: leakyReason },
}, { turnId: 'rebound-2', turnNumber: 2, maxRiskDelta: blueprint.riskRules.maxRisk, riskReasonPrivate: true })
check('回弹：上次警戒用中性文案', privateRebound.lastRiskReason === REBOUND_RISK_REASON)
check('回弹：上次警戒不含后果 AI 的理由', !String(privateRebound.lastRiskReason).includes('冤枉'))
const privateMaxed = applyTurnPatch(state, blueprint, {
  body: '老周指着门口，让你立刻出去。',
  options: [],
  riskDelta: { delta: 3, reason: leakyReason },
}, { turnId: 'rebound-3', turnNumber: 2, maxRiskDelta: blueprint.riskRules.maxRisk, riskReasonPrivate: true })
check('回弹触顶：落 social_fail', privateMaxed.ending?.outcome === 'social_fail')
check('回弹触顶：结局摘要不拼理由（不含括号、不含中性理由、不含真相）', !!privateMaxed.ending && !privateMaxed.ending.summary.includes('（') && !privateMaxed.ending.summary.includes('冤枉'))
const plainRisk = applyTurnPatch(state, blueprint, {
  body: '你一脚踢翻了书架。',
  options: ['道歉'],
  riskDelta: { delta: 1, reason: '破坏店内陈设' },
}, { turnId: 'turn-3', turnNumber: 2 })
check('普通回合：上次警戒照旧用叙事给的理由', plainRisk.lastRiskReason === '破坏店内陈设')

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)
