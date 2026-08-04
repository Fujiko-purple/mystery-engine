/**
 * 工具插件化核心类型
 * 一个工具 = ToolDef(schema + executor + 可选元数据),
 * 由 tools/index.ts 注册表统一派生 TOOLS/EXECUTORS/ROUND_LIMITS。
 * 新增工具:新建一个工具文件导出 ToolDef,在 tools/index.ts 注册即可,不改核心循环。
 */

import type { GameState, ToolResult } from './types'

/** OpenAI 兼容的 function 工具格式(发给 LLM 的 schema) */
export interface LlmTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

/** 工具执行器:纯函数改状态并返回结果(引擎内部格式) */
export type ToolExecutor = (
  state: GameState,
  args: Record<string, unknown>,
) => { state: GameState; result: ToolResult }

/** 工具定义:一个工具的完整描述,注册表从这里生成一切 */
export interface ToolDef {
  /** 工具名(与 AI 调用名一致,全局唯一) */
  name: string
  /** 工具说明(发给 LLM 的 description) */
  description: string
  /** 参数 JSON Schema */
  parameters: Record<string, unknown>
  /** 执行器 */
  executor: ToolExecutor
  /** 每回合调用上限(ROUND_LIMITS 数据源) */
  limit?: number
  /** 同回合只执行一次,重复调用回弹提示(如 set_options) */
  singleton?: boolean
  /** 本工具是「提供选项」工具(ensureOptions 兜底的目标,如 set_options) */
  isOptionsTool?: boolean
  /** 场景切换工具(正文合并用替换而非拼接,如 set_scene) */
  isSceneChange?: boolean
  /** 真相预生成专用,游戏回合不暴露(如 save_case_outline) */
  truthOnly?: boolean
}
