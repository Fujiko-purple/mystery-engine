/**
 * 工具注册表:汇总全部 ToolDef,统一派生引擎需要的产物
 * - TOOLS:发给 LLM 的工具清单(保持 tools.ts 原有顺序,影响上下文组织)
 * - EXECUTORS:applyTool 查表的执行器
 * - ROUND_LIMITS:每回合每工具调用上限(仅带 limit 的工具)
 * - TOOL_BY_NAME:按名查工具元数据(game.ts 用 isSceneChange/singleton 等)
 * 构建时校验重名/缺 schema,冲突直接 throw,防止静默覆盖。
 * 新增工具:新建工具文件导出 ToolDef → 在 TOOL_DEFS 注册 → 核心循环零改动。
 */

import type { LlmTool, ToolDef, ToolExecutor } from '../tool-def'
import { set_scene_options } from './set-scene-options'
import { start_game } from './start-game'
import { set_scene } from './set-scene'
import { award_ap } from './award-ap'
import { add_clue } from './add-clue'
import { add_suspicion } from './add-suspicion'
import { resolve_suspicion } from './resolve-suspicion'
import { add_link } from './add-link'
import { add_negative_impact } from './add-negative-impact'
import { set_options } from './set-options'
import { feedback_mind_palace } from './feedback-mind-palace'
import { save_case_outline } from './save-case-outline'
import { accuse } from './accuse'
import { add_easter_egg } from './easter-egg'
import { add_scene_image } from './add-scene-image'
import { submit_turn } from './submit-turn'

/** 全部工具定义(顺序保持 tools.ts 现状) */
export const TOOL_DEFS: ToolDef[] = [
  set_scene_options,
  start_game,
  set_scene,
  award_ap,
  add_clue,
  add_suspicion,
  resolve_suspicion,
  add_link,
  add_negative_impact,
  set_options,
  feedback_mind_palace,
  save_case_outline,
  accuse,
  add_easter_egg,
  add_scene_image,
  submit_turn,
]

// 构建时校验:重名 / 缺 schema → throw,防止静默覆盖
const seen = new Set<string>()
for (const d of TOOL_DEFS) {
  if (seen.has(d.name)) throw new Error(`工具重名: ${d.name}`)
  if (!d.description || !d.parameters) throw new Error(`工具缺 schema: ${d.name}`)
  seen.add(d.name)
}

/** 发给 LLM 的工具清单 */
export const TOOLS: LlmTool[] = TOOL_DEFS.map((d) => ({
  type: 'function',
  function: { name: d.name, description: d.description, parameters: d.parameters },
}))

/** 执行器表(applyTool 查表) */
export const EXECUTORS: Record<string, ToolExecutor> = Object.fromEntries(TOOL_DEFS.map((d) => [d.name, d.executor]))

/** 按名查工具元数据 */
export const TOOL_BY_NAME: Record<string, ToolDef> = Object.fromEntries(TOOL_DEFS.map((d) => [d.name, d]))

/** 每回合调用上限(仅带 limit 的工具) */
export const ROUND_LIMITS: Record<string, number> = Object.fromEntries(
  TOOL_DEFS.filter((d) => d.limit !== undefined).map((d) => [d.name, d.limit as number]),
)

// 供外部(如 llm.ts)按名引用类型
export type { LlmTool } from '../tool-def'
