/**
 * 结局状态的唯一标签/图标注册表。
 *
 * 之前有两套：
 * - 分支状态（active/win/lose/social_fail/abandoned）在 ui/branch-display.ts 有一份标签与颜色；
 * - 运行状态（win/lose_wrong_target/lose_insufficient/social_fail/playing/abandoned）
 *   在 governance/journal.ts 又有一份徽章文案。
 * 同一个结局在两处叫法不同（已破案 vs 破案成功、调查中断 vs 社交崩盘）。
 *
 * 这里只放展示元数据，不参与任何判定：
 * - short：分支行、状态点等窄位置用；
 * - label：复盘徽章、失败原因等需要更精确的位置用；
 * - tone：颜色语义，具体 class 由 UI 侧映射。
 */

export type OutcomeTone = 'success' | 'danger' | 'warning' | 'info' | 'muted'

export type OutcomeStatus =
  | 'playing'
  | 'win'
  | 'lose'
  | 'lose_wrong_target'
  | 'lose_insufficient'
  | 'social_fail'
  | 'abandoned'

export interface OutcomeMeta {
  /** 完整说法：裁决失败 · 指认错误 / 破案成功 */
  label: string
  /** 短说法：已破案 / 裁决失败 / 调查中断 */
  short: string
  /** 徽章图标（保持原样，不引入 React） */
  icon: string
  tone: OutcomeTone
}

export const OUTCOME_META: Record<OutcomeStatus, OutcomeMeta> = {
  playing: { label: '进行中', short: '进行中', icon: '⏳', tone: 'info' },
  win: { label: '破案成功', short: '已破案', icon: '✓', tone: 'success' },
  lose: { label: '裁决失败', short: '裁决失败', icon: '✗', tone: 'danger' },
  lose_wrong_target: { label: '裁决失败 · 指认错误', short: '裁决失败', icon: '✗', tone: 'danger' },
  lose_insufficient: { label: '裁决失败 · 证据不足', short: '裁决失败', icon: '✗', tone: 'danger' },
  social_fail: { label: '社交崩盘', short: '调查中断', icon: '⚠', tone: 'warning' },
  abandoned: { label: '未入局试跑', short: '已放弃', icon: '⚪', tone: 'muted' },
}

const BRANCH_STATUSES = new Set(['active', 'win', 'lose', 'social_fail', 'abandoned'])

/** 分支状态 + 该分支最后的 ending.outcome → 展示用状态。 */
export function outcomeStatusOfBranch(status: string, outcome?: string | null): OutcomeStatus {
  if (status === 'lose') {
    return outcome === 'lose_wrong_target' || outcome === 'lose_insufficient' ? outcome : 'lose'
  }
  if (status === 'active') return 'playing'
  if (status === 'win' || status === 'social_fail' || status === 'abandoned') return status
  return 'lose'
}

/** 分支行文案：失败局能拿到精确原因时给出更具体的说法，其余保持短名。 */
export function branchStatusText(status: string, outcome?: string | null): string {
  if (!BRANCH_STATUSES.has(status)) return status
  if (status === 'lose' && (outcome === 'lose_wrong_target' || outcome === 'lose_insufficient')) {
    return OUTCOME_META[outcome].label
  }
  return OUTCOME_META[outcomeStatusOfBranch(status, outcome)].short
}
