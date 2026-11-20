import type { CaseType } from '../domain/blueprint'
import type { CaseInstance } from '../domain/checkpoint'

/** 紧凑的历史案件摘要；只含公开字段和套路标签，绝不含 worldTruth/secret。 */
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
export function historyLineFor(caseInstance: CaseInstance, includeScene: boolean): string {
  return caseLine(caseInstance, includeScene)
}

/** 该案任意已结束分支的结局标题（总档案 / 历史避重展示用），没有返回空串。 */
export function endingTitleOfCase(caseInstance: CaseInstance): string {
  const branches = Object.values(caseInstance.branches)
  const finished = branches.find((branch) => branch.status !== 'active')
  const checkpoints = finished?.checkpoints ?? []
  const last = checkpoints[checkpoints.length - 1]
  return last?.gameState.ending?.title ?? ''
}

function caseLine(caseInstance: CaseInstance, includeScene: boolean): string {
  const blueprint = caseInstance.blueprint
  const setting = compact(blueprint.tropeFingerprint?.settingTag) || '?'
  const mechanism = compact(blueprint.tropeFingerprint?.mechanismTag) || '?'
  const twist = compact(blueprint.tropeFingerprint?.twistTag) || '?'
  const parts = [
    compact(caseInstance.caseName) || '未命名案件',
    includeScene ? compact(blueprint.premise?.sceneName) || '?' : '',
    compact(caseInstance.caseType as CaseType) || '?',
    setting,
    mechanism,
    twist,
  ].filter((part) => part.length > 0)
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
    tropeHistory: recent.map((item) => caseLine(item, false)),
  }
}
