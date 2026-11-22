/**
 * 终局裁决门控（纯函数）。
 *
 * 职责边界：
 * - 只回答一个问题：玩家这次主张的「证据面」是否成立；
 * - 不计算 Risk、不判断社会后果、不写状态、不调用模型；
 * - win / lose_insufficient / rebound 三选一，是 confirmVerdict 的唯一分叉依据；
 * - 与 applyVerdict 共用同一套证据判断，避免出现「门控说能回弹、reducer 说证据不足」两份逻辑。
 *
 * 为什么把门控单独抽出来：
 * 1. 裁决 AI 只判「主张是否符合真相」，它看不到 transcript / NPC 态度 / Risk，不能判后果；
 * 2. 程序必须能确定性地回答「证据够不够」，否则失败回弹会把空手盲猜也放进来；
 * 3. 这个判断必须是纯函数，才能被 reducer、controller 与测试同时复用。
 */

import type { CaseBlueprint } from '../domain/blueprint'
import type { GameState } from '../domain/state'

/** 证据面门控结果（全是确定性数据，不含任何 Risk / 社会语义）。 */
export interface EvidenceGate {
  /** 引用列表里出现了未发现证据 ID */
  invalidCited: boolean
  /** 去重后、确实已发现的引用 */
  validCited: string[]
  /** 玩家已发现的核心（非误导）证据数量 */
  discoveredCoreCount: number
  /** 引用里真正属于核心证据的 ID */
  coreCited: string[]
  /** 是否覆盖至少一条合法证明路径（组内 AND，路径之间 OR） */
  proofCovered: boolean
  /** 本局生效的最小证据下限（至少 1） */
  floor: number
  /** 玩家「查得够不够」：已发现的核心证据数 ≥ floor。 */
  discoveredOk: boolean
  /** 玩家「勾得够不够」：援引的核心证据数 ≥ floor。只用于 win 门槛，不决定回弹资格。 */
  citedOk: boolean
  /** 是否援引了任意一条已入卷证据（含误导证据）：false = 空手，连回弹都不给。 */
  hasAnyCitation: boolean
  /**
   * 证据面是否达到 win 门槛：
   * - 没有引用未发现证据；
   * - 引用的核心证据数 ≥ floor；
   * - 已发现的核心证据数 ≥ floor；
   * - win 还必须覆盖至少一条合法证明路径。
   *
   * 注意：这只是「能不能判胜」的标准。lose 侧的分叉看 discoveredOk / hasAnyCitation /
   * invalidCited（见 planVerdict）：惩罚要与错误程度匹配，引用不足只降级为回弹。
   */
  evidenceOk: boolean
}

export interface EvidenceGateInput {
  state: GameState
  blueprint: CaseBlueprint
  citedEvidenceIds?: readonly string[]
  /** true = 按 win 标准额外要求覆盖合法证明路径；lose 只看下限。 */
  requiresProof?: boolean
}

function uniqueStrings(values: readonly string[] | undefined): string[] {
  return [...new Set((values ?? []).map((item) => String(item).trim()).filter((item) => item.length > 0))]
}

/** 计算证据面门控；不做任何语义猜测。 */
export function evaluateEvidenceGate(input: EvidenceGateInput): EvidenceGate {
  const { blueprint, state } = input
  const discoveredIds = new Set(Object.keys(state.discoveredEvidence ?? {}))
  const cited = uniqueStrings(input.citedEvidenceIds)
  const validCited = cited.filter((evidenceId) => discoveredIds.has(evidenceId))
  const invalidCited = cited.length !== validCited.length

  const coreEvidenceIds = (blueprint.keyEvidence ?? [])
    .filter((item) => !item.isRedHerring)
    .map((item) => item.id)
  const coreIdSet = new Set(coreEvidenceIds)
  const discoveredCoreCount = coreEvidenceIds.filter((evidenceId) => discoveredIds.has(evidenceId)).length
  const coreCited = validCited.filter((evidenceId) => coreIdSet.has(evidenceId))

  // 「0 核心证据直接强行终局」必须被硬拦截；最小硬底线从 1 起。
  const floor = Math.max(1, Math.trunc(blueprint.verdictSpec.minEvidenceFloor || 0))
  const proofCovered = (blueprint.verdictSpec.validProofPaths ?? []).some((path) => {
    const required = path.requiredEvidenceIds ?? []
    return required.length > 0 && required.every((evidenceId) => coreCited.includes(evidenceId))
  })

  const discoveredOk = discoveredCoreCount >= floor
  const citedOk = coreCited.length >= floor
  const hasAnyCitation = validCited.length > 0
  const evidenceOk = !invalidCited &&
    citedOk &&
    discoveredOk &&
    (input.requiresProof !== true || proofCovered)

  return {
    invalidCited,
    validCited,
    discoveredCoreCount,
    coreCited,
    proofCovered,
    floor,
    discoveredOk,
    citedOk,
    hasAnyCitation,
    evidenceOk,
  }
}

/**
 * 裁决分叉：win / lose_insufficient / rebound。
 *
 * - 语义成立 + 证据面达到 win 门槛 → win；
 * - 语义不成立时，只有三种「没资格回弹」才判死（lose_insufficient）：
 *   引用了未入卷证据、已发现的核心证据没到下限、一条已入卷证据都没援引（空手蒙混）；
 *   「裁决说证据不足」也走这条规则：查够且援引过，就降级为回弹，不按裁决标签判死；
 * - 其余（查得够、至少援引了一条、没有引用幻觉）→ rebound：引用不足只是「没勾够」，
 *   交给后果 AI 写现场反应与 Risk，不直接判死。惩罚要与错误程度匹配。
 */
export type VerdictPlanKind = 'win' | 'lose_insufficient' | 'rebound'

export interface VerdictPlan {
  kind: VerdictPlanKind
  /** 只有终局分支有值；rebound 为 null（结局由后果 AI 的 consequenceType 决定）。 */
  outcome: 'win' | 'lose_insufficient' | null
  gate: EvidenceGate
  /** 人话原因，只进 journal / 过程面板，不直接写进主角可见文本。 */
  reason: string
}

export interface PlanVerdictInput {
  state: GameState
  blueprint: CaseBlueprint
  verdict: 'win' | 'lose'
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  citedEvidenceIds?: readonly string[]
}

/** 有资格进入指认回弹：查得够、至少援引了一条已入卷证据、没有引用幻觉。 */
function reboundEligible(gate: EvidenceGate): boolean {
  return !gate.invalidCited && gate.discoveredOk && gate.hasAnyCitation
}

export function planVerdict(input: PlanVerdictInput): VerdictPlan {
  const gate = evaluateEvidenceGate({
    state: input.state,
    blueprint: input.blueprint,
    citedEvidenceIds: input.citedEvidenceIds,
    requiresProof: input.verdict === 'win',
  })

  if (input.verdict === 'win') {
    return gate.evidenceOk
      ? { kind: 'win', outcome: 'win', gate, reason: '语义成立且证据面达到 win 门槛' }
      : {
          kind: 'lose_insufficient',
          outcome: 'lose_insufficient',
          gate,
          reason: gate.proofCovered ? '引用/发现的核心证据数未达下限' : '证据不足或未覆盖任何合法证明路径',
        }
  }

  // 「裁决说证据不足」不等于玩家做得不够：裁决只看主张与真相的对应关系，看不到玩家查了多少。
  // 只有当玩家真的没资格回弹（引用幻觉 / 没查够 / 空手）时才判死，否则一律按回弹处理。
  if (input.loseReasonType === 'insufficient_evidence' && !reboundEligible(gate)) {
    return { kind: 'lose_insufficient', outcome: 'lose_insufficient', gate, reason: '裁决判定为证据不足' }
  }

  // 下面三条才是「真没资格回弹」：引用幻觉、没查够、空手蒙混。
  // 只是「勾选的核心证据没凑够下限」不算——那是漏勾，不该直接判死。
  if (gate.invalidCited) {
    return {
      kind: 'lose_insufficient',
      outcome: 'lose_insufficient',
      gate,
      reason: '引用了未入卷或编造的证据 ID，不能进入回弹',
    }
  }
  if (!gate.discoveredOk) {
    return {
      kind: 'lose_insufficient',
      outcome: 'lose_insufficient',
      gate,
      reason: '已发现的核心证据未达证据下限，不能进入回弹',
    }
  }
  if (!gate.hasAnyCitation) {
    return {
      kind: 'lose_insufficient',
      outcome: 'lose_insufficient',
      gate,
      reason: '没有援引任何已入卷证据，不能进入回弹',
    }
  }

  return {
    kind: 'rebound',
    outcome: null,
    gate,
    reason: gate.citedOk ? '语义不成立但证据面成立，进入指认回弹' : '语义不成立且援引的核心证据不足，按指认回弹处理',
  }
}
