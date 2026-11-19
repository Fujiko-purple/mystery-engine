/**
 * 纯净交互流水（NarrativeTranscript）。
 *
 * 只存「玩家输入原文 -> AI 纯正文」，绝不混入 tool JSON、旧 options、状态快照或思考流。
 * turnId 是全局唯一定位键，与 Trace / TurnCheckpoint 严格对应。
 *
 * 依赖铁律：纯类型 + 纯函数；零外部依赖。
 */

/** 允许的步骤：开场、行动、推理、指认被驳回后的现场反应、终局后日谈 */
export type TranscriptStepType = 'opening' | 'action' | 'reasoning' | 'failed_accusation' | 'epilogue'

export const TRANSCRIPT_STEP_TYPES: readonly TranscriptStepType[] = [
  'opening',
  'action',
  'reasoning',
  'failed_accusation',
  'epilogue',
]

export function isTranscriptStepType(value: unknown): value is TranscriptStepType {
  return typeof value === 'string' && (TRANSCRIPT_STEP_TYPES as readonly string[]).includes(value)
}

export interface TranscriptEntry {
  /** 全局唯一绑定键（与 Trace / Checkpoint 严格对应） */
  turnId: string
  stepType: TranscriptStepType
  turnSeq: number
  /** 玩家输入原文（开场可为空串） */
  playerInput: string
  /** AI 纯正文（无工具 JSON、无旧选项、无系统标签） */
  narratorBody: string
  /** ISO 时间戳 */
  timestamp: string
}

/**
 * 把 transcript 压成 prompt-builder 需要的干净双消息对。
 * 只读取 playerInput / narratorBody，天然剥离任何后续附加字段。
 */
export function toCleanDialoguePairs(
  entries: readonly TranscriptEntry[],
): Array<{ playerInput: string; narratorBody: string }> {
  return entries.map((entry) => ({
    playerInput: entry.playerInput,
    narratorBody: entry.narratorBody,
  }))
}
