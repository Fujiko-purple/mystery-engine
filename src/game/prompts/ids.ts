/**
 * 默认提示词 ID 清单（唯一来源）。
 * 生成脚本、注册表和测试都从这里取顺序，避免 id 漂移。
 */
export const PROMPT_IDS = [
  'engine-skeleton',
  'gm-rules',
  'scene-protocol',
  'truth-protocol',
  'truth-review',
  'truth-revise',
  'start-game-prompt',
  'action-protocol',
  'state-sync',
  'reasoning-prompt',
  'verdict-judge-prompt',
  'accusation-rebound-prompt',
  'epilogue-prompt',
  'format-repair',
] as const

export type PromptId = (typeof PROMPT_IDS)[number]
