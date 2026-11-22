/**
 * LLM 调用适配层。
 *
 * 复用 llm-http.ts（多提供商/流式/日志实现），不再依赖旧版引擎。
 * 对外只暴露干净的 PromptMessage 与 GameToolDef，不把旧工具/旧消息格式带进新引擎。
 *
 * 同时在这里完成「真实调用 -> JournalCall」的计时与归因：
 * - 每次调用前后计时，成功/失败都产出 JournalCall；
 * - turnId 由调用方显式传入（行动/推理/裁决各自唯一），绝不退回 turnNumber；
 * - 通过 callbacks.onCall 交给 store/controller，UI 与运行记录共用同一份数据。
 */

import {
  chatCompletion,
  LlmCallError,
  type ChatResult,
  type LlmMessage,
  type LlmTool,
  type LlmToolChoice,
  type StreamCallbacks,
} from './llm-http'
import { getLlmConfig, type LlmSnapshot } from '../../config'
import type { JournalCall, JournalRequest, JournalStreamTiming } from '../governance/journal'
import type { PromptMessage } from '../engine/prompt-builder'
import type { GameToolDef } from '../engine/tool-defs'

/** 调用回调：在流式回调之外，额外把结构化 JournalCall 交给运行记录。 */
export interface CallHooks extends StreamCallbacks {
  /** 调用开始、请求已构造时触发；用于过程面板在生成过程中查看已发送内容。 */
  onCallStart?: (call: JournalCall) => void
  onCall?: (call: JournalCall) => void
  /** UI 取消当前生成时由 store 传入；控制器会透传到 fetch。 */
  signal?: AbortSignal
  /**
   * 这次操作开始时拍下的模型配置（store 在每次 run 时传入）。
   * 同一操作里的后续调用、后台分支都用它，中途在顶部换模型只影响之后新发起的操作。
   */
  llmSnapshot?: LlmSnapshot
}

export interface CallOptions {
  stage: string
  promptId: string
  runId: string
  turn?: number
  turnId?: string
  temperature?: number
  maxTokens?: number
  /** 诊断用：强制工具调用；默认不传，走厂商 auto */
  toolChoice?: LlmToolChoice
  /** 显式取消信号；未传时回退到 callbacks.signal。 */
  signal?: AbortSignal
  callbacks?: CallHooks
  /** 模型路由使用的阶段；格式修复可独立路由，但 Journal 仍记原阶段。 */
  routeStage?: string
  /** 调用类型与修复归因；主调用缺省为 primary。 */
  kind?: 'primary' | 'format-repair' | 'tool-repair'
  repairOfTurnId?: string
  repairAttempt?: number
  validationCodes?: string[]
}

export function toLlmMessages(messages: readonly PromptMessage[]): LlmMessage[] {
  return messages.map((message) => ({ role: message.role, content: message.content }))
}

export function toLlmTools(tools: readonly GameToolDef[]): LlmTool[] {
  return tools.map((tool) => ({
    type: 'function',
    function: {
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters,
    },
  }))
}

function nowIso(): string {
  return new Date().toISOString()
}

interface ModelInfo {
  model: string
  profileName?: string
}

function modelInfoOf(stage: string, snapshot?: LlmSnapshot): ModelInfo {
  try {
    const config = getLlmConfig(stage, snapshot)
    const model = String(config.model ?? '').trim() || 'configured'
    const profileName = String(config.name ?? '').trim()
    return { model, ...(profileName ? { profileName } : {}) }
  } catch {
    return { model: 'configured' }
  }
}

function buildRequest(
  messages: readonly PromptMessage[],
  tools: readonly GameToolDef[],
  options: CallOptions,
): JournalRequest {
  const params: Record<string, unknown> = {}
  if (options.temperature !== undefined) params.temperature = options.temperature
  if (options.maxTokens !== undefined) params.maxTokens = options.maxTokens
  if (tools.length > 0) params.toolNames = tools.map((tool) => tool.function.name)
  return {
    messages: messages.map((message) => ({ role: message.role, content: message.content })),
    ...(Object.keys(params).length > 0 ? { params } : {}),
  }
}

function emitCallStart(options: CallOptions, call: JournalCall): void {
  try {
    options.callbacks?.onCallStart?.(call)
  } catch (error) {
    console.warn('[game] journal onCallStart 回调失败：', error instanceof Error ? error.message : error)
  }
}

function emitCall(options: CallOptions, call: JournalCall): void {
  try {
    options.callbacks?.onCall?.(call)
  } catch (error) {
    // 运行记录失败绝不能影响真实游戏调用
    console.warn('[game] journal onCall 回调失败：', error instanceof Error ? error.message : error)
  }
}

/** 记录各流式通道的第一条/最后一条增量时间，得到「思考 / 正文 / 工具参数」的实际区间。 */
function createStreamTiming(): {
  wrap: (callbacks?: CallHooks) => CallHooks | undefined
  snapshot: () => JournalStreamTiming
} {
  let thinkingFirst: number | null = null
  let thinkingLast = 0
  let textFirst: number | null = null
  let textLast = 0
  let toolFirst: number | null = null
  let toolLast = 0

  const mark = (channel: 'thinking' | 'text' | 'tool'): void => {
    const now = Date.now()
    if (channel === 'thinking') {
      if (thinkingFirst === null) thinkingFirst = now
      thinkingLast = now
      return
    }
    if (channel === 'text') {
      if (textFirst === null) textFirst = now
      textLast = now
      return
    }
    if (toolFirst === null) toolFirst = now
    toolLast = now
  }

  const span = (first: number | null, last: number): number | undefined =>
    first === null ? undefined : Math.max(0, last - first)

  return {
    wrap(callbacks) {
      if (!callbacks) return callbacks
      return {
        ...callbacks,
        onReasoning: (delta) => {
          if (delta) mark('thinking')
          callbacks.onReasoning?.(delta)
        },
        onText: (delta) => {
          if (delta) mark('text')
          callbacks.onText?.(delta)
        },
        onToolText: (delta) => {
          if (delta) mark('text')
          callbacks.onToolText?.(delta)
        },
        onToolArgs: (argsText, toolName) => {
          mark('tool')
          callbacks.onToolArgs?.(argsText, toolName)
        },
      }
    },
    snapshot() {
      const thinkingMs = span(thinkingFirst, thinkingLast)
      const textMs = span(textFirst, textLast)
      const toolArgsMs = span(toolFirst, toolLast)
      return {
        ...(thinkingMs !== undefined ? { thinkingMs } : {}),
        ...(textMs !== undefined ? { textMs } : {}),
        ...(toolArgsMs !== undefined ? { toolArgsMs } : {}),
      }
    },
  }
}

/** 调用一次 阶段。callbacks 只用于 UI 流式展示与运行记录，不参与状态。 */
export async function callStage(
  messages: readonly PromptMessage[],
  tools: readonly GameToolDef[],
  options: CallOptions,
): Promise<ChatResult> {
  // 修复调用不触发 onStage：它和主调用同 stage，但过程面板必须显示为独立「格式修复」条目。
  if ((options.kind ?? 'primary') === 'primary') {
    ;(options.callbacks as { onStage?: (stage: string) => void } | undefined)?.onStage?.(options.stage)
  }
  const debug = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GAME_DEBUG_CALLS
  const startedAt = nowIso()
  const startMs = Date.now()
  const streamTiming = createStreamTiming()
  const turnId = String(options.turnId ?? options.runId + ':' + options.stage)
  const routeStage = options.routeStage ?? options.stage
  const llmSnapshot = options.callbacks?.llmSnapshot
  const modelInfo = modelInfoOf(routeStage, llmSnapshot)
  const forceToolChoice = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.GAME_FORCE_TOOL_CHOICE === '1'
    && tools.length === 1
    ? 'required' as const
    : undefined
  const request = buildRequest(messages, tools, options)
  const toolSchema = tools.length > 0
    ? JSON.stringify(tools.map((tool) => tool.function), null, 2)
    : undefined
  // 真实字数在这里算一次：运行记录落盘会把单条消息截到 6000 字，事后重算会偏小。
  const requestChars = messages.reduce((sum, message) => sum + String(message.content ?? '').length, 0)
  const toolsChars = toolSchema ? toolSchema.length : 0
  const responseChars = (content: string | null, reasoning: string | null, toolCalls: Array<{ name: string; args: Record<string, unknown> }>): number =>
    String(content ?? '').length + String(reasoning ?? '').length + (toolCalls.length > 0 ? JSON.stringify(toolCalls).length : 0)
  const repairMeta = {
    kind: options.kind ?? 'primary',
    ...(options.repairOfTurnId ? { repairOfTurnId: options.repairOfTurnId } : {}),
    ...(options.repairAttempt !== undefined ? { repairAttempt: options.repairAttempt } : {}),
    ...(options.validationCodes?.length ? { validationCodes: [...options.validationCodes] } : {}),
  }
  emitCallStart(options, {
    runId: options.runId,
    turnId,
    stage: options.stage,
    promptId: options.promptId,
    model: modelInfo.model,
    ...(modelInfo.profileName ? { profileName: modelInfo.profileName } : {}),
    startedAt,
    durationMs: 0,
    ok: true,
    tools: tools.map((tool) => tool.function.name),
    ...(toolSchema ? { toolSchema } : {}),
    request,
    response: { content: null, reasoning: null, toolCalls: [] },
    attempt: 1,
    ...repairMeta,
  })
  if (debug) console.error('[call] -> ' + options.stage + ' ' + options.promptId + ' ' + turnId)
  try {
    const result = await chatCompletion(
      toLlmMessages(messages),
      toLlmTools(tools),
      {
        stage: options.stage,
        routeStage: options.routeStage,
        promptId: options.promptId,
        runId: options.runId,
        turn: options.turn,
        turnId: options.turnId,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        toolChoice: options.toolChoice ?? forceToolChoice,
        signal: options.signal ?? options.callbacks?.signal,
        ...(llmSnapshot ? { llmSnapshot } : {}),
      },
      streamTiming.wrap(options.callbacks) ?? {},
    )
    const durationMs = Math.max(0, Date.now() - startMs)
    if (debug) console.error('[call] <- ' + options.stage + ' ' + durationMs + 'ms tools=' + result.toolCalls.map((call) => call.name).join(','))
    if (result.truncated) {
      // 重试多半还是一样（输出上限没变）：指向真正能改的地方；半截输出挂在错误上，下面 catch 写进运行记录
      throw new LlmCallError(
        'truncated',
        '模型输出达到了输出上限被截断（finish_reason=length），结果不完整，这次不会保存。直接重试多半还是一样：'
          + '请在「API」设置里给这个模型调大「输出上限」（DeepSeek 等服务商不填时默认只有几千 token），或换一个输出上限更大的模型',
        { partial: result },
      )
    }
    emitCall(options, {
      runId: options.runId,
      turnId,
      stage: options.stage,
      promptId: options.promptId,
      model: modelInfo.model,
      ...(modelInfo.profileName ? { profileName: modelInfo.profileName } : {}),
      startedAt,
      durationMs,
      timing: streamTiming.snapshot(),
      ok: true,
      tools: result.toolCalls.map((call) => call.name),
      ...(toolSchema ? { toolSchema } : {}),
      // 服务商没返回用量时不写（以前写死 0，复盘导出里永远是 0）
      ...(result.usage ? { tokenUsage: { ...result.usage } } : {}),
      charStats: {
        request: requestChars,
        tools: toolsChars,
        response: responseChars(result.content, result.reasoning, result.toolCalls.map((call) => ({ name: call.name, args: call.args }))),
      },
      request,
      response: {
        content: result.content,
        reasoning: result.reasoning,
        toolCalls: result.toolCalls.map((call) => ({ name: call.name, args: call.args })),
      },
      attempt: 1,
      ...repairMeta,
    })
    return result
  } catch (error) {
    const durationMs = Math.max(0, Date.now() - startMs)
    const message = error instanceof Error ? error.message : String(error)
    if (debug) console.error('[call] !! ' + options.stage + ' ' + durationMs + 'ms ' + message)
    // 截断 / 中途断开 / 审核拦截时已经收到的半截输出：写进运行记录方便排查（不进正文、不落盘到 transcript）
    const partial = error instanceof LlmCallError ? error.partial : undefined
    const partialToolCalls = partial ? partial.toolCalls.map((call) => ({ name: call.name, args: call.args })) : []
    emitCall(options, {
      runId: options.runId,
      turnId,
      stage: options.stage,
      promptId: options.promptId,
      model: modelInfo.model,
      ...(modelInfo.profileName ? { profileName: modelInfo.profileName } : {}),
      startedAt,
      durationMs,
      timing: streamTiming.snapshot(),
      ok: false,
      tools: partialToolCalls.map((call) => call.name),
      ...(toolSchema ? { toolSchema } : {}),
      ...(partial?.usage ? { tokenUsage: { ...partial.usage } } : {}),
      charStats: {
        request: requestChars,
        tools: toolsChars,
        response: partial ? responseChars(partial.content, partial.reasoning, partialToolCalls) : 0,
      },
      request,
      response: {
        content: partial?.content ?? null,
        reasoning: partial?.reasoning ?? null,
        toolCalls: partialToolCalls,
        error: message,
      },
      attempt: 1,
      ...repairMeta,
    })
    throw error
  }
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
