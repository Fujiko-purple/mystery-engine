/**
 * 提示词文件目录 —— 运行时默认提示词的唯一来源（代码常量只做 fallback）。
 *
 * - 浏览器/Vite：public/prompts/<file>.md 作为静态资源，fetch('/prompts/<file>.md') 读取；
 * - Node 测试：fs 读取 public/prompts/<file>.md；
 * - 治理中心覆盖仍存 config/prompt-overrides.json，优先级高于文件默认值。
 *
 * 新增提示词：在 public/prompts 放 <id>.md，并在 PROMPT_FILES 登记；PROMPT_DEFS 只保留元数据。
 */
export const PROMPT_DIR = 'public/prompts'

export const PROMPT_FILES: Record<string, string> = {
  'engine-skeleton': 'engine-skeleton.md',
  'scene-protocol': 'scene-protocol.md',
  'start-game-prompt': 'start-game-prompt.md',
  'action-protocol': 'action-protocol.md',
  'truth-protocol': 'truth-protocol.md',
  'truth-review': 'truth-review.md',
  'truth-revise': 'truth-revise.md',
  'reasoning-prompt': 'reasoning-prompt.md',
  'judge-claim': 'judge-claim.md',
  'accuse-prompt': 'accuse-prompt.md',
  'clue-graph': 'clue-graph.md',
}
