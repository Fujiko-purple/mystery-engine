/**
 * V4 的 LLM 调用适配层。
 *
 * 复用现有 src/engine/llm.ts 的多提供商/流式/日志实现，但 V4 只暴露自己的
 * 干净 PromptMessage 与 V4ToolDef，不把旧工具/旧消息格式带进新引擎。
 */

import {
  chatCompletion,
  type ChatResult,
  type LlmMessage,
  type StreamCallbacks,
} from '../../engine/llm'
import type { LlmTool } from '../../engine/tool-def'
import type { PromptMessage } from '../engine/prompt-builder'
import type { V4ToolDef } from '../engine/tool-defs'

export interface V4CallOptions {
  stage: string
  promptId: string
  runId: string
  turn?: number
  turnId?: string
  temperature?: number
  maxTokens?: number
  callbacks?: StreamCallbacks
}

export function toLlmMessages(messages: readonly PromptMessage[]): LlmMessage[] {
  return messages.map((message) => ({ role: message.role, content: message.content }))
}

export function toLlmTools(tools: readonly V4ToolDef[]): LlmTool[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters,
    },
  }))
}

/** 调用一次 V4 阶段。callbacks 只用于 UI 流式展示，不参与状态。 */
export async function callV4Stage(
  messages: readonly PromptMessage[],
  tools: readonly V4ToolDef[],
  options: V4CallOptions,
): Promise<ChatResult> {
  ;(options.callbacks as { onStage?: (stage: string) => void } | undefined)?.onStage?.(options.stage)
  const debug = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.V4_DEBUG_CALLS
  const startedAt = Date.now()
  if (debug) console.error('[v4 call] -> ' + options.stage + ' ' + options.promptId + ' ' + options.turnId)
  const result = await chatCompletion(
    toLlmMessages(messages),
    toLlmTools(tools),
    {
      stage: options.stage,
      promptId: options.promptId,
      runId: options.runId,
      turn: options.turn,
      turnId: options.turnId,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
    },
    options.callbacks ?? {},
  )
  if (debug) console.error('[v4 call] <- ' + options.stage + ' ' + (Date.now() - startedAt) + 'ms tools=' + result.toolCalls.map((call) => call.name).join(','))
  return result
}

/** 从一次返回里找唯一工具调用；没有/多个都返回 null，由调用方决定重试。 */
export function findToolCall(result: ChatResult, name: string): Record<string, unknown> | null {
  const calls = result.toolCalls.filter((call) => call.name === name)
  return calls.length === 1 ? calls[0].args : null
}

/** 纯文本阶段（review/epilogue）读取正文；空字符串视为失败。 */
export function requireText(result: ChatResult): string {
  const text = String(result.content ?? '').trim()
  if (!text) throw new Error('模型没有返回正文')
  return text
}
