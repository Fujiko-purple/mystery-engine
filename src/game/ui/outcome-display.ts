/**
 * 结局卡的展示层：tone → 颜色、结局 → 图标、结局卡专用的一句话描述。
 *
 * 语义（label / short / tone / 徽章字符）只在 domain/outcome-meta.ts 定义一次；
 * 这里只做「语义 → UI 样式」的映射，不再存第二份 outcome 注册表。
 */

import type { IconName } from '../../ui/Icon'
import { OUTCOME_META, type OutcomeStatus, type OutcomeTone } from '../domain/outcome-meta'

/** 标题文字色：和分支状态点一样按 tone 取色，不再各写一套 switch。 */
export const OUTCOME_TEXT_CLASS: Record<OutcomeTone, string> = {
  success: 'text-amber-300',
  danger: 'text-red-300',
  warning: 'text-slate-300',
  info: 'text-[var(--text)]',
  muted: 'text-slate-400',
}

/** 结局卡标题图标；图标名属于展示层，不进 domain。 */
const ENDING_ICON: Record<string, IconName> = {
  win: 'trophy',
  lose_wrong_target: 'moon',
  lose_insufficient: 'alert',
  social_fail: 'door',
}

/** 结局卡标题下的一句话定性；标题与判定摘要仍由 state.ending 提供。 */
const ENDING_DESC: Record<string, string> = {
  win: '你以完整的证据链还原了真相。',
  lose_wrong_target: '你的指认或关键判断与真相擦肩而过。',
  lose_insufficient: '你看到了方向，但还缺少能站住的证据。',
  social_fail: '现场压力到达上限，调查无法继续。',
}

export interface EndingDisplay {
  icon: IconName
  className: string
  desc: string
}

/** 未知/新增结局退回「裁决失败」的样式，不抛错也不留空白。 */
export function endingDisplayOf(outcome: string): EndingDisplay {
  const status = (outcome in OUTCOME_META ? outcome : 'lose') as OutcomeStatus
  return {
    icon: ENDING_ICON[outcome] ?? 'alert',
    className: OUTCOME_TEXT_CLASS[OUTCOME_META[status].tone],
    desc: ENDING_DESC[outcome] ?? '',
  }
}
