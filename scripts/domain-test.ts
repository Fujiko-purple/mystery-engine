/**
 * 领域层回归测试:EvidenceRegistry + JudgmentEngine(纯逻辑,不调 API,秒级)
 * 运行:npx tsx scripts/domain-test.ts
 *
 * 覆盖:
 * 1. CaseTruth -> EvidenceRegistry:稳定 ID、别名解析、归一化、discovered
 * 2. 解锁条件:场景/NPC/线索/行动/前置证据全部满足才可发现
 * 3. 披露级别:director-only 不进叙事视图,hint 可见但不可发现
 * 4. JudgmentEngine:targetAliases / requiredEvidenceIds 的确定性胜负判定
 * 5. 未发现证据不能赢、未引用必需证据失败、未知引用失败
 * 6. 旧真相兼容:无结构化字段时回退凶手/NPC 与全部 keyEvidence
 * 7. 同输入重复判定结果完全一致(无随机性)
 */

import type { CaseTruth } from '../src/engine/types'
import {
  EvidenceRegistry,
  buildEvidenceUnlockContext,
  createEvidenceRegistry,
  normalizeEvidenceKey,
  type EvidenceDefInput,
} from '../src/domain/evidence-registry'
import {
  JudgmentEngine,
  createJudgmentEngine,
  judgeAccusation,
  matchesConclusion,
  resolveConclusionAliases,
  resolveRequiredEvidenceIds,
  resolveTargetAliases,
  type AccusationInput,
} from '../src/domain/judgment-engine'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log(`  ✅ ${label}`)
  } else {
    fail++
    console.log(`  ❌ ${label} ${detail}`)
  }
}

function expectThrow(label: string, fn: () => void) {
  try {
    fn()
    check(label, false, '未抛错')
  } catch {
    check(label, true)
  }
}

const truth: CaseTruth = {
  caseType: 'murder',
  caseName: '雾港旧灯塔',
  premise: '守塔人深夜失踪,灯塔却照常亮起。',
  truth: '建筑师程砚利用灯塔透镜聚焦月光,配合潮汐涨落制造延时机关,伪造了守塔人坠海的假象。',
  keyEvidence: [
    {
      id: 'ev-lens',
      evidence: '灯塔透镜上有新鲜折痕',
      pointsTo: '有人转动过透镜',
      aliases: ['透镜折痕', 'lens scratch'],
      category: '物证',
    },
    { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录', aliases: ['日志缺页'], category: '物证' },
    { id: 'ev-testimony', evidence: '守塔人的证词前后矛盾', pointsTo: '他在替人隐瞒', aliases: ['证词矛盾'], category: '证言' },
  ],
  npcs: [
    { name: '程砚', identity: '建筑师' },
    { name: '老陈', identity: '守塔人' },
  ],
  murderer: { identity: '程砚', motive: '掩盖工程事故' },
  method: { trick: '利用透镜与潮汐制造延时机关' },
  targetAliases: ['程砚', '建筑师', 'cheng yan'],
  conclusionAliases: ['透镜延时机关'],
  requiredEvidenceIds: ['ev-lens', 'ev-log'],
}

const accusation: AccusationInput = {
  target: '就是建筑师程砚',
  conclusion: '他利用透镜和潮汐做了延时机关',
  evidenceText: '透镜折痕与日志缺页两项证据互相印证',
  citedClueIds: ['透镜折痕', '日志缺页'],
}

function main() {
  console.log('========== 领域层测试:EvidenceRegistry / JudgmentEngine ==========\n')

  console.log('── 1. CaseTruth -> EvidenceRegistry ──')
  const registry = createEvidenceRegistry(truth)
  check('注册 3 条关键证据', registry.size === 3, `size=${registry.size}`)
  check('显式 ID 保持稳定', registry.get('ev-lens')?.label === '灯塔透镜上有新鲜折痕')
  check('别名可解析为 ID', registry.resolve('透镜折痕') === 'ev-lens')
  check('英文别名大小写/空格归一化', registry.resolve('LENS-SCRATCH') === 'ev-lens')
  check('全角 ID 归一化', registry.resolve('ＥＶ－ＬＥＮＳ') === 'ev-lens')
  check('未知证据返回 null', registry.resolve('不存在的证据') === null)
  check('分类被保留', registry.get('ev-testimony')?.category === '证言')
  check('pointsTo 转成结构化数组', registry.get('ev-lens')?.pointsTo[0] === '有人转动过透镜')
  check('fromCaseTruth 静态入口', EvidenceRegistry.fromCaseTruth(truth).size === 3)

  console.log('\n── 2. 解锁条件 / discovered 状态 ──')
  const defs: EvidenceDefInput[] = [
    { id: 'e-base', label: '基础证据', aliases: ['底座'] },
    {
      id: 'e-locked',
      label: '暗门后的账本',
      unlock: {
        requiredEvidenceIds: ['e-base'],
        requiredClues: ['c3'],
        requiredActions: ['检查暗门'],
        requiredScene: '灯塔顶层',
        requiredNpc: '老陈',
      },
    },
    { id: 'e-hint', label: '远处的灯影', disclosure: 'hint' },
    { id: 'e-director', label: '导演真相', disclosure: 'director-only' },
  ]
  const locked = new EvidenceRegistry(defs)
  const blocked = locked.unlockStatus('e-locked')
  check('未满足条件时不可解锁', !blocked.unlocked && blocked.known)
  check('缺前置证据', blocked.missingEvidenceIds.join(',') === 'e-base', blocked.missingEvidenceIds.join(','))
  check('缺线索/行动', blocked.missingClues.join(',') === 'c3' && blocked.missingActions.join(',') === '检查暗门')
  check('缺场景/NPC', blocked.missingScene === '灯塔顶层' && blocked.missingNpc === '老陈')
  const blockedDiscover = locked.discover('e-locked')
  check('未解锁时 discover 失败且状态不变', !blockedDiscover.ok && !locked.isDiscovered('e-locked'), blockedDiscover.error)
  check('无前置证据时基础证据可发现', locked.discover('e-base').ok && locked.isDiscovered('底座'))

  const unlockContext = buildEvidenceUnlockContext({
    clues: [{ id: 'c3' }],
    sceneName: '灯塔顶层',
    npcs: [{ name: '老陈' }],
    actions: ['检查暗门'],
    discoveredEvidenceIds: ['e-base'],
  })
  check('完整上下文解锁', locked.unlockStatus('e-locked', unlockContext).unlocked)
  const unlocked = locked.discover('e-locked', unlockContext)
  check('解锁后 discover 成功', unlocked.ok && !unlocked.alreadyDiscovered && locked.isDiscovered('e-locked'))
  check('重复 discover 幂等', locked.discover('e-locked').alreadyDiscovered === true)
  check('getView 暴露 discovered 状态', locked.getView('e-base')?.discovered === true)

  const hint = locked.visible().find((item) => item.id === 'e-hint')
  check('hint 未发现也对叙事可见', !!hint && hint.discovered === false)
  check('director-only 不在叙事视图', locked.visible().every((item) => item.id !== 'e-director'))
  check('导演视图包含全部证据', locked.directorView().length === 4)
  check('hint 不能被当作证据发现', !locked.discover('e-hint').ok)
  check('markDiscovered 可恢复导演证据', locked.markDiscovered('e-director'))
  check('director-only 即使 discovered 也不进叙事视图', locked.visible().every((item) => item.id !== 'e-director'))
  check('discovered ID 排序稳定', locked.getDiscoveredIds().join(',') === 'e-base,e-director,e-locked')
  const restored = locked.restoreDiscovered(['底座', 'missing'])
  check('restoreDiscovered 返回未知项', restored.restored.includes('e-base') && restored.unknown.includes('missing'))
  check('归一化函数去标点/大小写', normalizeEvidenceKey('ＥＶ－Lens Scratch!') === 'evlensscratch')

  console.log('\n── 3. 数据错误早失败 ──')
  expectThrow('重复 ID 抛错', () => locked.register({ id: 'e-base', label: '重复' }))
  expectThrow('别名冲突抛错', () => locked.register({ id: 'e-other', label: '别的', aliases: ['基础证据'] }))
  expectThrow('空 ID 抛错', () => locked.register({ id: '  ', label: '空' }))

  console.log('\n── 4. 旧真相兼容:自动 ID / 回退别名与必需证据 ──')
  const legacy: CaseTruth = {
    caseType: 'mystery',
    caseName: '旧案',
    premise: '钟表每天慢三分钟,管家却总能在整点出现。',
    truth: '管家把钥匙藏在钟表机芯里,利用报时声掩盖开锁声。',
    keyEvidence: [
      { evidence: '钟表比标准时间慢三分钟', pointsTo: '有人调过钟' },
      { evidence: '管家袖口有钟油', pointsTo: '他碰过机芯' },
    ],
    npcs: [
      { name: '管家', identity: '老仆' },
      { name: '小姐', identity: '委托人' },
    ],
  }
  const legacyRegistry = createEvidenceRegistry(legacy)
  check('缺省 ID 自动生成 ev-1/ev-2', legacyRegistry.resolve('ev-1') === 'ev-1' && legacyRegistry.resolve('ev-2') === 'ev-2')
  check('targetAliases 缺省回退 NPC 姓名', resolveTargetAliases(legacy).join(',') === '管家,小姐')
  check('requiredEvidenceIds 缺省回退全部 keyEvidence', resolveRequiredEvidenceIds(legacy, legacyRegistry).join(',') === 'ev-1,ev-2')

  console.log('\n── 5. 判定成功:targetAliases + requiredEvidenceIds ──')
  const judgeRegistry = createEvidenceRegistry(truth)
  judgeRegistry.markDiscovered('ev-lens')
  judgeRegistry.markDiscovered('ev-log')
  judgeRegistry.markDiscovered('ev-testimony')
  const engine = createJudgmentEngine(truth, { registry: judgeRegistry })
  const success = engine.judge(accusation)
  check('正确 target + 结论 + 必需证据 => win', success.success, success.reason)
  check('targetMatched', success.targetMatched)
  check('conclusionMatched(别名表述)', success.conclusionMatched)
  check('evidenceMatched', success.evidenceMatched)
  check('missingEvidenceIds 为空', success.missingEvidenceIds.length === 0)
  check('成功置信度 1', success.confidence === 1)

  console.log('\n── 6. 判定失败:任一硬条件不满足 ──')
  const attack = (overrides: Partial<AccusationInput>) =>
    engine.judge({ ...accusation, ...overrides })
  const wrongTarget = attack({ target: '是守塔人老陈' })
  check('错误指认对象 => fail', !wrongTarget.success && !wrongTarget.targetMatched, wrongTarget.reason)
  const wrongConclusion = attack({ conclusion: '是幽灵作祟' })
  check('错误结论 => fail', !wrongConclusion.success && !wrongConclusion.conclusionMatched, wrongConclusion.reason)
  const missingCitation = attack({ citedClueIds: ['透镜折痕'] })
  check('少引用必需证据 => fail', !missingCitation.success && !missingCitation.evidenceMatched)
  check('missingEvidenceIds 指向 ev-log', missingCitation.missingEvidenceIds.join(',') === 'ev-log')
  const unknownCitation = attack({ citedClueIds: ['透镜折痕', '日志缺页', 'ev-ghost'] })
  check('引用不存在的证据 => fail', !unknownCitation.success && !unknownCitation.evidenceMatched)
  check('reason 说明未知引用', unknownCitation.reason.includes('不存在'))

  const freshEngine = createJudgmentEngine(truth, { discoveredEvidenceIds: ['ev-lens'] })
  const undiscovered = freshEngine.judge({ ...accusation, citedClueIds: ['ev-lens', 'ev-log'] })
  check('未发现必需证据不能赢', !undiscovered.success && !undiscovered.evidenceMatched)
  check('未发现证据进入 missingEvidenceIds', undiscovered.missingEvidenceIds.join(',') === 'ev-log')

  const noCite = createJudgmentEngine(truth, {
    discoveredEvidenceIds: ['ev-lens', 'ev-log'],
    requireCitedEvidence: false,
  }).judge({ ...accusation, citedClueIds: [] })
  check('requireCitedEvidence=false 时只看发现状态', noCite.success, noCite.reason)

  console.log('\n── 7. 旧真相判定 + 确定性 ──')
  const legacyEngine = createJudgmentEngine(legacy, { discoveredEvidenceIds: ['ev-1', 'ev-2'] })
  const legacyWin = legacyEngine.judge({
    target: '管家',
    conclusion: legacy.truth,
    evidenceText: '两件证据互相印证',
    citedClueIds: ['ev-1', 'ev-2'],
  })
  check('旧真相无结构化字段也能按回退规则判 win', legacyWin.success, legacyWin.reason)

  const repeatA = engine.judge(accusation)
  const repeatB = engine.judge(accusation)
  check('同输入重复判定完全一致', JSON.stringify(repeatA) === JSON.stringify(repeatB))
  const standalone = judgeAccusation(truth, accusation, {
    discoveredEvidenceIds: ['ev-lens', 'ev-log', 'ev-testimony'],
  })
  check('judgeAccusation 快捷方式可用', standalone.success, standalone.reason)
  const staticEngine = JudgmentEngine.fromTruth(truth, {
    discoveredEvidenceIds: ['ev-lens', 'ev-log', 'ev-testimony'],
  })
  check('JudgmentEngine.fromTruth 静态入口', staticEngine.judge(accusation).success)

  check('结论匹配支持别名覆盖式表述', matchesConclusion('他利用透镜和潮汐做了延时机关', ['透镜延时机关']))
  check('无关结论不误命中', !matchesConclusion('是幽灵作祟', ['透镜延时机关', truth.truth]))
  check('复述谜题(premise)不算结论', !matchesConclusion(truth.premise, resolveConclusionAliases(truth)))

  console.log(`\n========== 结果: ${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

main()
