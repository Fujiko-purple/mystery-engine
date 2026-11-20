/**
 * 阶段 / 步骤 / 操作标签的唯一注册表。
 *
 * 之前这些中文名和图标散在 store.stageLabelOf、ProcessPanel.PROCESS_LABEL、
 * process-icons.STAGE_ICON、step-display.STEP_LABELS、SettingsPanels.PROMPT_STAGE_LABELS、
 * Screens 的生成步骤里，改一个名字要翻六处，还经常漂移。这里统一成一份纯数据。
 *
 * 约定：
 * - name：过程面板 / 生成步骤卡上的阶段名；
 * - progress：生成中的一句话（顶部状态、加载卡）；
 * - short：设置页、拓扑等窄位置用的短名；
 * - icon：图标的字符串名，UI 侧转成 IconName；不引入 React 依赖。
 */

export interface StageMeta {
  name: string
  progress: string
  short: string
  icon: string
}

export const STAGE_META = {
  scene_generate: { name: '生成场景候选', progress: '正在生成三份卷宗…', short: '场景生成', icon: 'compass' },
  truth_generate: { name: '生成案件真相', progress: '正在构思案件真相…', short: '真相生成', icon: 'book-open' },
  truth_review: { name: '审查真相', progress: '正在独立审查案件逻辑…', short: '真相审查', icon: 'shield' },
  truth_revise: { name: '修正真相', progress: '正在按审查意见修正…', short: '真相修正', icon: 'pencil' },
  opening: { name: '写开场', progress: '正在写开场…', short: '原子开局', icon: 'door' },
  turn: { name: '行动回合', progress: '正在推演你的行动…', short: '行动回合', icon: 'scroll' },
  state_sync: { name: '同步状态', progress: '正在同步状态…', short: '状态补全', icon: 'refresh' },
  reasoning: { name: '推理复盘', progress: '正在梳理已知证据…', short: '推理复盘', icon: 'brain' },
  accuse: { name: '终局裁决', progress: '正在整理你的主张…', short: '终局裁决', icon: 'scale' },
  accusation_rebound: { name: '指认回弹', progress: '正在写被驳回后的现场反应…', short: '指认回弹', icon: 'gavel' },
  epilogue: { name: '后日谈', progress: '正在写后日谈…', short: '结局后日谈', icon: 'sunrise' },
  format_repair: { name: '格式修复', progress: '正在修复输出格式…', short: '共享修复', icon: 'cog' },
} as const satisfies Record<string, StageMeta>

export type StageId = keyof typeof STAGE_META

export function isStageId(value: string): value is StageId {
  return value in STAGE_META
}

export function stageName(stage: string, fallback?: string): string {
  return isStageId(stage) ? STAGE_META[stage].name : (fallback ?? stage)
}

export function stageProgress(stage: string): string {
  return isStageId(stage) ? STAGE_META[stage].progress : '正在处理…'
}

export function stageShortName(stage: string): string {
  return isStageId(stage) ? STAGE_META[stage].short : stage
}

export function stageIcon(stage: string): string | null {
  return isStageId(stage) ? STAGE_META[stage].icon : null
}

/** 操作标签：换一批 / 重新生成 / 改写。颜色沿用 CSS 的 tag-<mode> / tag-<mode>-icon。 */
export type ProcessTagMode = 'reroll' | 'regenerate' | 'rewrite'

export interface TagMeta {
  label: string
  icon: string
}

export const TAG_META = {
  reroll: { label: '换一批', icon: 'sparkles' },
  regenerate: { label: '重新生成', icon: 'refresh' },
  rewrite: { label: '改写', icon: 'pencil' },
} as const satisfies Record<ProcessTagMode, TagMeta>

export function isProcessTagMode(value: string): value is ProcessTagMode {
  return value in TAG_META
}

/** 断点步骤与叙事步骤的并集（档案 / 时间线 / 运行记录共用）。 */
export type StepKind =
  | 'scene_select'
  | 'truth_locked'
  | 'opening'
  | 'action'
  | 'reasoning'
  | 'accuse'
  | 'failed_accusation'
  | 'epilogue'

export interface StepMeta {
  label: string
  icon: string
}

export const STEP_META = {
  scene_select: { label: '选场景', icon: 'map' },
  truth_locked: { label: '真相锁定', icon: 'book-open' },
  opening: { label: '开场', icon: 'door' },
  action: { label: '行动', icon: 'scroll' },
  reasoning: { label: '推理', icon: 'brain' },
  accuse: { label: '裁决', icon: 'scale' },
  failed_accusation: { label: '指认失败', icon: 'gavel' },
  epilogue: { label: '后日谈', icon: 'sunrise' },
} as const satisfies Record<StepKind, StepMeta>

/** 旧数据里出现过 verdict，按裁决显示；未知值原样返回，不吞数据。 */
export function stepLabel(stepType: string): string {
  if (stepType === 'verdict') return STEP_META.accuse.label
  return stepType in STEP_META ? STEP_META[stepType as StepKind].label : stepType
}

export function stepIcon(stepType: string): string {
  if (stepType === 'verdict') return STEP_META.accuse.icon
  return stepType in STEP_META ? STEP_META[stepType as StepKind].icon : 'scroll'
}

/** 时间线展示：行动回合带轮次，推理用「推理复盘」，其余用静态名。 */
export function checkpointStepLabel(stepType: string, turnNumber: number): string {
  if (stepType === 'action') return '第 ' + turnNumber + ' 回合'
  if (stepType === 'reasoning') return '推理复盘'
  return stepLabel(stepType)
}
