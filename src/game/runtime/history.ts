import type { CaseType } from '../domain/blueprint'
import type { CaseInstance } from '../domain/checkpoint'

/**
 * 紧凑的历史案件摘要：公开字段 + 三个套路标签；
 * 真相阶段额外带一句 `worldTruth.coreMechanism` 的手法摘要（只进 prompt 与核验面板，不写导出）。
 * 任何 NPC secret / worldTruth 全文都不会进入摘要。
 */
export interface ArchiveHistorySummary {
  /** 给场景生成用的避重摘要；每行一个案件。 */
  historyTopics: string
  /** 给真相生成/审查用的套路摘要；每行一个案件。 */
  tropeHistory: string[]
}

export const DEFAULT_HISTORY_LIMIT = 0

/** 是否已经玩到结局：任意分支 status 不是 active 即视为结束。 */
export function isCaseFinished(caseInstance: CaseInstance): boolean {
  return Object.values(caseInstance.branches).some((branch) => branch.status !== 'active')
}

/** 总档案 / 历史避重只收「玩到结局」的案件，每案一条。 */
export function listFinishedCases(cases: readonly CaseInstance[]): CaseInstance[] {
  return cases.filter((item) => isCaseFinished(item))
}
const MAX_HISTORY_LINE_CHARS = 240

function compact(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_HISTORY_LINE_CHARS)
}

/** 与注入 prompt 完全一致的案件行；UI 用它展示「真正发给模型的是什么」。 */
export function historyLineFor(caseInstance: CaseInstance, includeScene: boolean, includeMechanismNote = false): string {
  return caseLine(caseInstance, includeScene, includeMechanismNote)
}

/** 该案任意已结束分支的结局标题（总档案 / 历史避重展示用），没有返回空串。 */
export function endingTitleOfCase(caseInstance: CaseInstance): string {
  const branches = Object.values(caseInstance.branches)
  const finished = branches.find((branch) => branch.status !== 'active')
  const checkpoints = finished?.checkpoints ?? []
  const last = checkpoints[checkpoints.length - 1]
  return last?.gameState.ending?.title ?? ''
}

function caseLine(caseInstance: CaseInstance, includeScene: boolean, includeMechanismNote = false): string {
  const blueprint = caseInstance.blueprint
  const setting = compact(blueprint.tropeFingerprint?.settingTag) || '?'
  const mechanism = compact(blueprint.tropeFingerprint?.mechanismTag) || '?'
  const twist = compact(blueprint.tropeFingerprint?.twistTag) || '?'
  // 场景阶段只给低细节表示：类型｜设定｜场景。
  // 机制/反转属于真相层，发给场景阶段既没必要，也会变成模仿的锚点。
  if (includeScene) {
    return [compact(caseInstance.caseType as CaseType) || '?', setting, compact(blueprint.premise?.sceneName) || '?'].join('｜')
  }
  // 真相阶段只给「类型｜设定｜机制｜反转｜手法」：避重不需要案名，
  // 案名里的具体名词反而会变成额外的模仿锚点（UI 里由卡片标题展示）。
  const parts = [
    compact(caseInstance.caseType as CaseType) || '?',
    setting,
    mechanism,
    twist,
  ].filter((part) => part.length > 0)
  // 真相阶段需要「上一局到底怎么做的」才能实质避重：附一句核心手法摘要。
  // 只进 prompt 与只读核验，不写档案导出、不给场景阶段。
  if (includeMechanismNote) {
    const method = compact(blueprint.worldTruth?.coreMechanism).slice(0, 90)
    if (method) parts.push('手法：' + method)
  }
  return parts.join('｜')
}

/**
 * 只从档案的公开字段构造历史摘要。
 * cases 必须由新到旧传入；模块只取最近 N 局。
 */
export function buildArchiveHistory(
  cases: readonly CaseInstance[],
  limit = DEFAULT_HISTORY_LIMIT,
): ArchiveHistorySummary {
  const all = Array.isArray(cases) ? cases : []
  const allowed = Math.max(0, Math.min(10_000, Math.trunc(Number(limit) || 0)))
  const recent = allowed === 0 ? all : all.slice(0, allowed)
  if (recent.length === 0) return { historyTopics: '', tropeHistory: [] }
  return {
    historyTopics: recent.map((item) => caseLine(item, true)).join('\n'),
    tropeHistory: recent.map((item) => caseLine(item, false, true)),
  }
}
