/**
 * LLM API 封装 —— 多提供商 + 流式输出
 * - OpenAI 兼容系(DeepSeek/GPT/Kimi/智谱/通义):流式(SSE),思维链/正文实时增量回调
 * - Anthropic 系(Claude):非流式,引擎内做协议转换
 * 引擎内部统一用 OpenAI 消息格式存储历史,llm.ts 负责双向转换。
 */

import type { LlmTool } from './tools'
import { getLlmConfig, getLlmStageParams, type LlmConfig, type LlmProfile } from '../config'
import { logChat, traceAppend } from '../log'
import { getPromptVersion } from './prompt-loader'
import { getCachedToolSchemaVersion } from '../governance/tool-schema-registry'

/** OpenAI 兼容消息(引擎内部通用格式,Anthropic 转换以此为基准) */
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

/** 一次聊天返回:正文 + 思维链 + 工具调用(保留原始结构以便回传) */
export interface ChatResult {
  content: string | null
  /** AI 思维链(deepseek reasoning_content / anthropic thinking) */
  reasoning: string | null
  toolCalls: Array<{
    id: string
    name: string
    args: Record<string, unknown>
    raw: NonNullable<LlmMessage['tool_calls']>[number]
  }>
  /**
   * 输出是否被 max_tokens 截断(finish_reason=length)。
   * 推理模型的 reasoning_content 与正文共享预算,思考过长会硬截断正文;
   * 截断的正文绝不能当作完整正文(引擎必须触发重写)。
   */
  truncated?: boolean
}

/** 测试注入的聊天传输:替代真实网络请求(Node 测试/故障注入) */
export type ChatTransport = (
  messages: LlmMessage[],
  tools: LlmTool[],
  opts: ChatOptions,
  callbacks: StreamCallbacks,
) => Promise<ChatResult>

let testTransport: ChatTransport | null = null

/** 仅测试使用:注入/清除聊天传输;传 null 恢复真实网络 */
export function __setChatTransportForTest(transport: ChatTransport | null): void {
  testTransport = transport
}

interface ChatOptions {
  temperature?: number
  maxTokens?: number
  /** 治理中心:阶段 id(如 turn / truth_generate) */
  stage?: string
  /** 治理中心:提示词 id(如 action-protocol) */
  promptId?: string
  /** 治理中心:本局 id / 回合号 */
  runId?: string
  turn?: number
  /** 测试连接等场景:不写 trace/prompt 日志 */
  silent?: boolean
}

/** 流式增量回调:前端可实时展示思维链/正文,不用等全部生成完 */
export interface StreamCallbacks {
  onReasoning?: (delta: string) => void
  onText?: (delta: string) => void
  /** 本轮工具调用(用于游玩记录,排查 AI 是否漏调工具) */
  onTools?: (tools: Array<{ name: string; args: Record<string, unknown> }>) => void
}

/**
 * 请求超时(毫秒)
 * 注意:推理模型的 thinking 计入输出 token,思考可能长达数分钟、
 * 输出可达数万 token,超时只是「无响应保护」——默认 15 分钟,
 * 与 max_tokens=128K 的预算匹配(输出 128K 约需 10-15 分钟)。
 */
const REQUEST_TIMEOUT = 900_000

/**
 * 输出上限的候选阶梯:不同端点支持的 max_tokens 差异极大(4K/8K/16K/64K/128K 都有),
 * 按厂商或模型名写死既不准也不通用。策略:从高到低尝试,只有错误信息明确是
 * 「上限过大」时才降级重试;成功的值按「端点+模型」缓存在内存,后续请求直接用。
 */
const MAX_TOKEN_STEPS = [65_536, 16_384, 8_192, 4_096]
const learnedMaxTokens = new Map<string, number>()

/** 判断是否为「max_tokens 超过端点上限」类错误(各家文案不同,用宽松特征) */
function isMaxTokensError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return /max[_ ]?tokens|maximum.*token|too many tokens|context length|output tokens?/i.test(msg)
}

/** 按阶梯执行;显式指定 maxTokens 时只用该值,不做降级 */
async function withTokenFallback<T>(
  explicit: number | undefined,
  cacheKey: string,
  run: (maxTokens: number) => Promise<T>,
): Promise<T> {
  const learned = explicit === undefined ? learnedMaxTokens.get(cacheKey) : undefined
  const steps =
    explicit !== undefined
      ? [explicit]
      : learned !== undefined
        ? [learned, ...MAX_TOKEN_STEPS.filter((n) => n < learned)]
        : [...MAX_TOKEN_STEPS]
  let lastError: unknown
  for (let i = 0; i < steps.length; i++) {
    try {
      const result = await run(steps[i])
      if (explicit === undefined) learnedMaxTokens.set(cacheKey, steps[i])
      return result
    } catch (e) {
      lastError = e
      const retry = explicit === undefined && isMaxTokensError(e) && i < steps.length - 1
      if (!retry) throw e
    }
  }
  throw lastError
}

/** 运行环境探测 */
const g = globalThis as { process?: { env?: Record<string, string | undefined> } }

/* ---------------- OpenAI 兼容格式 ---------------- */

function buildOpenAiBody(messages: LlmMessage[], tools: LlmTool[], opts: ChatOptions) {
  return {
    model: undefined as string | undefined,
    messages: messages.map(({ role, content, tool_calls, tool_call_id }) => ({
      role,
      content,
      ...(tool_calls ? { tool_calls } : {}),
      ...(tool_call_id ? { tool_call_id } : {}),
    })),
    ...(tools.length ? { tools } : {}),
    temperature: opts.temperature ?? 0.7,
    // 输出上限按模型给默认值(见 defaultMaxTokens):thinking 与正文共享预算,
    // 设高只为留足预算防截断;按实际生成计费,设高不增加成本
    max_tokens: opts.maxTokens ?? 32_768,
  }
}

/** 解析 OpenAI 非流式响应 */
function parseOpenAiResponse(data: unknown): ChatResult {
  const choice = (data as {
    choices?: Array<{
      message?: { content?: string | null; reasoning_content?: string | null; tool_calls?: NonNullable<LlmMessage['tool_calls']> }
      finish_reason?: string | null
    }>
  })?.choices?.[0]
  const message = choice?.message
  if (!message) throw new Error('LLM 返回空响应')
  const toolCalls = (message.tool_calls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    args: safeParse(tc.function.arguments),
    raw: tc,
  }))
  return {
    content: message.content ?? null,
    reasoning: message.reasoning_content ?? null,
    toolCalls,
    truncated: choice?.finish_reason === 'length',
  }
}

/* ---------------- Anthropic 格式转换 ---------------- */

/** OpenAI 消息历史 → Anthropic 格式(system 单独抽取,相邻 user 合并) */
function toAnthropic(messages: LlmMessage[], tools: LlmTool[], opts: ChatOptions) {
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content ?? '')
    .join('\n')

  const out: Array<{ role: 'user' | 'assistant'; content: unknown }> = []
  for (const m of messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      // tool 结果 → user + tool_result block;与相邻 user 消息合并
      const block = { type: 'tool_result', tool_use_id: m.tool_call_id ?? '', content: m.content ?? '' }
      const last = out[out.length - 1]
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        last.content.push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
    } else if (m.role === 'assistant' && m.tool_calls?.length) {
      out.push({
        role: 'assistant',
        content: [
          ...(m.content ? [{ type: 'text', text: m.content }] : []),
          ...m.tool_calls.map((tc) => ({
            type: 'tool_use',
            id: tc.id,
            name: tc.function.name,
            input: safeParse(tc.function.arguments),
          })),
        ],
      })
    } else {
      out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content ?? '' })
    }
  }

  return {
    model: undefined as string | undefined,
    max_tokens: opts.maxTokens ?? 64_000,
    temperature: opts.temperature ?? 0.7,
    ...(system ? { system } : {}),
    messages: out,
    ...(tools.length ? { tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) } : {}),
  }
}

/** Anthropic 响应 → 引擎通用格式(工具调用转回 OpenAI 形状;thinking 块作为思维链) */
function parseAnthropicResponse(data: unknown): ChatResult {
  const d = data as {
    stop_reason?: string
    content?: Array<{ type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown }>
  }
  const blocks = d.content ?? []
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
  const thinking = blocks.filter((b) => b.type === 'thinking').map((b) => b.thinking ?? '').join('\n')
  const toolCalls = blocks
    .filter((b) => b.type === 'tool_use' && b.id && b.name)
    .map((b) => {
      const raw = {
        id: b.id as string,
        type: 'function' as const,
        function: { name: b.name as string, arguments: JSON.stringify(b.input ?? {}) },
      }
      return { id: raw.id, name: raw.function.name, args: b.input as Record<string, unknown>, raw }
    })
  return { content: text || null, reasoning: thinking || null, toolCalls, truncated: d.stop_reason === 'max_tokens' }
}

/* ---------------- 公共请求与流式解析 ---------------- */

/** 非 2xx 时提取错误信息并抛出 */
async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return
  let detail = ''
  try {
    const data = await res.json()
    detail = data?.error?.message ?? JSON.stringify(data).slice(0, 200)
  } catch {
    /* 忽略响应体解析失败 */
  }
  throw new Error(`LLM 请求失败 (${res.status}): ${detail}`)
}

/** 统一非流式响应处理 */
async function handleResponse(res: Response, isAnthropic: boolean): Promise<ChatResult> {
  await ensureOk(res)
  const data = await res.json()
  return isAnthropic ? parseAnthropicResponse(data) : parseOpenAiResponse(data)
}

/**
 * OpenAI 兼容流式请求(SSE)
 * - reasoning_content / content 增量实时回调(前端可流式展示思维链)
 * - tool_calls 按 index 增量拼接(流式协议要求)
 */
async function chatStreamOpenAi(
  url: string,
  headers: Record<string, string>,
  bodyObj: Record<string, unknown>,
  callbacks: StreamCallbacks,
): Promise<ChatResult> {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...bodyObj, stream: true }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  })
  await ensureOk(res)

  const reader = res.body?.getReader()
  if (!reader) throw new Error('LLM 流式响应不可读')

  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let reasoning = ''
  let finishReason: string | undefined
  // 流式工具调用:按 index 增量拼接
  const toolCalls: NonNullable<LlmMessage['tool_calls']> = []

  // 处理一条 SSE data 负载(循环内与循环后冲刷共用)
  const handlePayload = (payload: string) => {
    if (!payload || payload === '[DONE]') return
    let json: { choices?: Array<{ finish_reason?: string | null; delta?: { content?: string; reasoning_content?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> } }> }
    try {
      json = JSON.parse(payload)
    } catch {
      return
    }
    const choice = json?.choices?.[0]
    // 关键:截断检测(推理内容与正文共享 max_tokens 预算,思考过长会截断正文)
    if (choice?.finish_reason) finishReason = choice.finish_reason
    const delta = choice?.delta
    if (!delta) return
    if (typeof delta.reasoning_content === 'string') {
      reasoning += delta.reasoning_content
      callbacks.onReasoning?.(delta.reasoning_content)
    }
    if (typeof delta.content === 'string') {
      content += delta.content
      callbacks.onText?.(delta.content)
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0
        if (!toolCalls[idx]) toolCalls[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (tc.id) toolCalls[idx].id = tc.id
        if (tc.function?.name) toolCalls[idx].function.name = tc.function.name
        if (tc.function?.arguments) toolCalls[idx].function.arguments += tc.function.arguments
      }
    }
  }
  // 处理 buffer 中完整的 SSE 事件(按空行分隔,最后一段可能不完整留给下一轮)
  const flush = () => {
    const events = buffer.split('\n\n')
    buffer = events.pop() ?? ''
    for (const ev of events) {
      for (const line of ev.split('\n')) {
        const t = line.trim()
        if (!t.startsWith('data:')) continue
        handlePayload(t.slice(5).trim())
      }
    }
  }

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    flush()
  }
  // 流结束:冲刷 TextDecoder 内部缓冲(可能残留未完成的多字节 UTF-8 字符),
  // 并处理最后一段残留事件——否则尾部中文丢字 / 最后一条带 finish_reason 的
  // SSE 丢失(truncated 检测失效,半截正文被误判为完整)
  buffer += decoder.decode()
  flush()

  const completed = toolCalls.filter((tc) => tc.id && tc.function.name)
  return {
    content: content || null,
    reasoning: reasoning || null,
    toolCalls: completed.map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: safeParse(tc.function.arguments),
      raw: tc,
    })),
    truncated: finishReason === 'length',
  }
}

/** 获取当前 API 的可用模型列表(OpenAI 兼容 GET /models;Anthropic GET /v1/models) */
export async function fetchModels(cfgOverride?: LlmConfig | LlmProfile): Promise<string[]> {
  const cfg = cfgOverride ?? getLlmConfig()
  const isAnthropic = cfg.protocol === 'anthropic'
  const base = isAnthropic ? cfg.baseUrl.replace(/\/v1$/i, '') : cfg.baseUrl
  const res = await fetch(isAnthropic ? '/api/anthropic/models' : '/api/models', {
    method: 'GET',
    headers: {
      'X-Api-Key': cfg.apiKey,
      'X-Api-Base': base,
    },
    signal: AbortSignal.timeout(30_000),
  })
  await ensureOk(res)
  // 各家返回结构不完全一致:OpenAI 兼容是 {data:[{id}]},有的中转直接给数组,
  // 也有 {models:[...]} / 字符串数组。这里做宽松解析 + 去重,不绑定某一家。
  const data = (await res.json()) as unknown
  const raw = Array.isArray(data)
    ? data
    : Array.isArray((data as { data?: unknown[] })?.data)
      ? (data as { data: unknown[] }).data
      : Array.isArray((data as { models?: unknown[] })?.models)
        ? (data as { models: unknown[] }).models
        : []
  const ids = raw
    .map((m) => (typeof m === 'string' ? m : String((m as { id?: string; name?: string })?.id ?? (m as { name?: string })?.name ?? '')))
    .map((m) => m.trim())
    .filter(Boolean)
  return [...new Set(ids)]
}

/**
 * 记录一次完整 LLM 请求上下文(调试用):发送给 AI 的全部 messages + 工具 + 模型 + 该次回复的思维链
 * 思维链(reasoning)能暴露 AI 的误解点,配合上下文精确定位问题
 * 浏览器:经 /api/log 写入 logs/prompts/latest.jsonl(新开局清空);
 * Node 测试:DEBUG_PROMPTS=1 时写 logs/prompts/playtest.jsonl
 */
async function recordPrompt(
  messages: LlmMessage[],
  tools: LlmTool[],
  model: string,
  reasoning: string | null = null,
): Promise<void> {
  // 思维链同步写入增量对话流(chat.jsonl)——与 buildMessages 的消息流记录互补
  if (reasoning) void logChat({ ts: new Date().toISOString(), kind: 'reasoning', reasoning })
  try {
    const entry = { ts: new Date().toISOString(), model, tools: tools.map((t) => t.function.name), messages, reasoning }
    if (g.process?.env?.LLM_ENDPOINT) {
      if (!g.process.env.DEBUG_PROMPTS) return
      const fs = await import('node:fs')
      const dir = new URL('../../logs/prompts/', import.meta.url)
      fs.mkdirSync(dir, { recursive: true })
      fs.appendFileSync(new URL('playtest.jsonl', dir), JSON.stringify(entry) + '\n', 'utf-8')
      return
    }
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-prompt', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 记录失败请求的完整上下文(调试用):写入 logs/prompts/failed.jsonl。
 * recordPrompt 只在请求成功后才调用,失败请求(400/5xx)会「无声消失」,
 * 没有完整 body 根本没法定位(如「孤儿 tool_calls」类 API 400)。
 * 失败 dump 确保任何请求失败都能抓到完整上下文。Node 测试直接写文件;浏览器经 /api/log。 */
async function dumpFailed(messages: LlmMessage[], tools: LlmTool[], model: string, err: unknown): Promise<void> {
  try {
    const entry = {
      ts: new Date().toISOString(),
      model,
      tools: tools.map((t) => t.function.name),
      messages,
      error: err instanceof Error ? err.message : String(err),
    }
    if (g.process?.env?.LLM_ENDPOINT) {
      const fs = await import('node:fs')
      const dir = new URL('../../logs/prompts/', import.meta.url)
      fs.mkdirSync(dir, { recursive: true })
      fs.appendFileSync(new URL('failed.jsonl', dir), JSON.stringify(entry) + '\n', 'utf-8')
      return
    }
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-failed', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 治理中心:把一次成功调用写入 logs/trace.jsonl(失败由 dumpFailed 另存) */
async function recordTrace(
  result: ChatResult,
  messages: LlmMessage[],
  tools: LlmTool[],
  model: string,
  opts: ChatOptions,
  startedAt: number,
  promptVersion: number | null,
  effectiveOpts: ChatOptions,
  actualMaxTokens: number,
): Promise<void> {
  void traceAppend({
    ts: new Date().toISOString(),
    runId: opts.runId ?? null,
    turn: opts.turn ?? null,
    stage: opts.stage ?? 'unknown',
    promptId: opts.promptId ?? null,
    promptVersion,
    model,
    params: { temperature: effectiveOpts.temperature ?? null, maxTokens: actualMaxTokens },
    tools: tools.map((t) => t.function.name),
    toolSchemaVersions: tools.map((t) => ({ name: t.function.name, version: getCachedToolSchemaVersion(t.function.name) })),
    request: { messages },
    response: {
      content: result.content,
      reasoning: result.reasoning,
      toolCalls: result.toolCalls.map((t) => ({ name: t.name, args: t.args })),
    },
    durationMs: Date.now() - startedAt,
    ok: true,
  })
}

/** 调用 LLM(自动分派;OpenAI 兼容系走流式,Anthropic/Node 测试走非流式) */
export async function chatCompletion(
  messages: LlmMessage[],
  tools: LlmTool[],
  opts: ChatOptions = {},
  callbacks: StreamCallbacks = {},
  /** 覆盖本地配置(设置面板「测试连接」用,避免先保存才能测) */
  cfgOverride?: LlmConfig,
): Promise<ChatResult> {
  if (testTransport) return testTransport(messages, tools, opts, callbacks)
  const cfg = cfgOverride ?? getLlmConfig(opts.stage)
  const stageParams = getLlmStageParams(opts.stage)
  const effectiveOpts = {
    ...opts,
    temperature: opts.temperature ?? stageParams.temperature,
    maxTokens: opts.maxTokens ?? stageParams.maxTokens,
  }
  const promptVersion = opts.promptId ? await getPromptVersion(opts.promptId) : null
  const startedAt = Date.now()
  // Node 测试模式可用 LLM_MODEL 环境变量覆盖模型(浏览器无此环境变量,不受影响)
  const model = g.process?.env?.LLM_MODEL || cfg.model || cfg.models?.[0]?.id || ''
  if (!model) throw new Error('未配置模型:请在「API」设置里填写或选择模型')
  /** 同一端点+模型共享学习到的输出上限 */
  const cacheKey = `${cfg.baseUrl}|${model}`
  const call = <T,>(run: (maxTokens: number) => Promise<T>) => withTokenFallback(effectiveOpts.maxTokens, cacheKey, run)

  // Node 直连模式(测试脚本):OpenAI 兼容协议非流式直连
  const nodeEndpoint = g.process?.env?.LLM_ENDPOINT
  if (nodeEndpoint) {
    const nodeKey = g.process?.env?.LLM_API_KEY ?? g.process?.env?.DEEPSEEK_API_KEY ?? ''
    return call(async (maxTokens): Promise<ChatResult> => {
      const body = { ...buildOpenAiBody(messages, tools, { ...effectiveOpts, maxTokens }), model }
      try {
        const res = await fetch(nodeEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${nodeKey}`,
          },
          body: JSON.stringify(body),
        })
        const result = await handleResponse(res, false)
        if (!opts.silent) {
          void recordPrompt(messages, tools, model, result.reasoning)
          recordTrace(result, messages, tools, model, opts, startedAt, promptVersion, effectiveOpts, maxTokens)
        }
        return result
      } catch (e) {
        // 必须 await:Node 测试脚本的失败处理标准写法是 catch 后立刻 process.exit(1),
        // 不 await 的话这个异步写盘(内部 await import('node:fs'))永远完不成,
        // failed.jsonl 恰好丢掉最需要的那次失败上下文(实测 401 请求零落盘)。
        await dumpFailed(messages, tools, model, e)
        throw e
      }
    })
  }

  // 浏览器:Anthropic 协议走专用路径(非流式)
  if (cfg.protocol === 'anthropic') {
    return call(async (maxTokens): Promise<ChatResult> => {
      const body = { ...toAnthropic(messages, tools, { ...effectiveOpts, maxTokens }), model }
      try {
        const res = await fetch('/api/anthropic/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Api-Key': cfg.apiKey,
            // Anthropic 代理会自动补 /v1:玩家填了 /v1 也不至于变成 /v1/v1/messages
            'X-Api-Base': cfg.baseUrl.replace(/\/v1$/i, ''),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT),
        })
        const result = await handleResponse(res, true)
        if (!opts.silent) {
          void recordPrompt(messages, tools, model, result.reasoning)
          recordTrace(result, messages, tools, model, opts, startedAt, promptVersion, effectiveOpts, maxTokens)
        }
        return result
      } catch (e) {
        void dumpFailed(messages, tools, model, e)
        throw e
      }
    })
  }

  // 浏览器:OpenAI 兼容协议 → 流式(Key/Base 经请求头传给本地代理)
  return call(async (maxTokens): Promise<ChatResult> => {
    const body = { ...buildOpenAiBody(messages, tools, { ...effectiveOpts, maxTokens }), model }
    try {
      const result = await chatStreamOpenAi(
        '/api/chat/completions',
        {
          'Content-Type': 'application/json',
          'X-Api-Key': cfg.apiKey,
          'X-Api-Base': cfg.baseUrl,
        },
        body,
        callbacks,
      )
      if (!opts.silent) {
        void recordPrompt(messages, tools, model, result.reasoning)
        recordTrace(result, messages, tools, model, opts, startedAt, promptVersion, effectiveOpts, maxTokens)
      }
      return result
    } catch (e) {
      void dumpFailed(messages, tools, model, e)
      throw e
    }
  })
}

/** 解析 JSON 参数(容错:解析失败给空对象,让引擎报错回传 AI 修正) */
function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
