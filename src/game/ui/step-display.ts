import type { CheckpointStepType } from '../domain/checkpoint'
import type { TranscriptStepType } from '../domain/transcript'

/** 断点步骤与叙事步骤的并集；两者共用同一套中文名。 */
export type StepKind = CheckpointStepType | TranscriptStepType

const STEP_LABELS: Record<StepKind, string> = {
  scene_select: '选场景',
  truth_locked: '真相锁定',
  opening: '开场',
  action: '行动',
  reasoning: '推理',
  accuse: '裁决',
  failed_accusation: '指认失败',
  epilogue: '后日谈',
}

/**
 * 步骤中文名：档案、设置与时间线共用一份。
 * 旧数据里出现过 verdict，按裁决显示；未知值原样返回，不吞数据。
 */
export function stepLabel(stepType: string): string {
  if (stepType === 'verdict') return '裁决'
  return STEP_LABELS[stepType as StepKind] ?? stepType
}

/** 时间线展示：行动回合带轮次，推理用「推理复盘」，其余用静态名。 */
export function checkpointStepLabel(stepType: string, turnNumber: number): string {
  if (stepType === 'action') return '第 ' + turnNumber + ' 回合'
  if (stepType === 'reasoning') return '推理复盘'
  return stepLabel(stepType)
}
