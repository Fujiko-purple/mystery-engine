/**
 * LLM API 封装 —— 多提供商支持
 * - OpenAI 兼容系(DeepSeek/GPT/Kimi/智谱/通义):走 /api 代理,原生格式
 * - Anthropic 系(Claude):走 /api/anthropic 代理,引擎内做协议转换
 * 引擎内部统一用 OpenAI 消息格式存储历史,llm.ts 负责双向转换。
 */

import type { LlmTool } from './tools'
import { getLlmConfig } from '../config'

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
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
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
    tools,
    temperature: opts.temperature ?? 0.7,
    max_tokens: opts.maxTokens ?? 2048,
  }
}

function parseOpenAiResponse(data: unknown): ChatResult {
  const message = (data as {
    choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null; tool_calls?: NonNullable<LlmMessage['tool_calls']> } }>
  })?.choices?.[0]?.message
  if (!message) throw new Error('LLM 返回空响应')
  const toolCalls = (message.tool_calls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    args: safeParse(tc.function.arguments),
    raw: tc,
  }))
  return { content: message.content ?? null, reasoning: message.reasoning_content ?? null, toolCalls }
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
    max_tokens: opts.maxTokens ?? 2048,
    temperature: opts.temperature ?? 0.7,
    ...(system ? { system } : {}),
    messages: out,
    ...(tools.length ? { tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) } : {}),
  }
}

/** Anthropic 响应 → 引擎通用格式(工具调用转回 OpenAI 形状;thinking 块作为思维链) */
function parseAnthropicResponse(data: unknown): ChatResult {
  const d = data as {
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
  return { content: text || null, reasoning: thinking || null, toolCalls }
}

/* ---------------- 公共入口 ---------------- */

/**
 * 请求超时(毫秒)
 * 注意:推理模型(如 deepseek-v4-pro)思考可能长达数分钟,
 * 超时只是「无响应保护」,不能设太短——默认 5 分钟,长思考不会被误杀。
 */
const REQUEST_TIMEOUT = 300_000

/** 获取当前 API 的可用模型列表(OpenAI 兼容 GET /models;Anthropic GET /v1/models) */
export async function fetchModels(): Promise<string[]> {
  const cfg = getLlmConfig()
  const isAnthropic = cfg.provider === 'anthropic'
  const res = await fetch(isAnthropic ? '/api/anthropic/models' : '/api/models', {
    method: 'GET',
    headers: {
      'X-Api-Key': cfg.apiKey,
      'X-Api-Base': cfg.baseUrl,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  })
  if (!res.ok) throw new Error(`模型列表请求失败 (${res.status})`)
  const data = (await res.json()) as { data?: Array<{ id?: string }> }
  return (data?.data ?? []).map((m) => m.id ?? '').filter(Boolean)
}

/** 调用 LLM(自动分派:Node 直连 / 浏览器代理 / Anthropic 协议) */
export async function chatCompletion(
  messages: LlmMessage[],
  tools: LlmTool[],
  opts: ChatOptions = {},
): Promise<ChatResult> {
  const cfg = getLlmConfig()
  const model = cfg.model || 'deepseek-v4-flash'

  // Node 直连模式(测试脚本):OpenAI 兼容协议直连
  if (g.process?.env?.LLM_ENDPOINT) {
    const body = { ...buildOpenAiBody(messages, tools, opts), model }
    const res = await fetch(g.process.env.LLM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${g.process.env.DEEPSEEK_API_KEY ?? ''}`,
      },
      body: JSON.stringify(body),
    })
    return await handleResponse(res, false)
  }

  // 浏览器:Anthropic 协议走专用路径
  if (cfg.provider === 'anthropic') {
    const body = { ...toAnthropic(messages, tools, opts), model }
    const res = await fetch('/api/anthropic/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': cfg.apiKey,
        'X-Api-Base': cfg.baseUrl,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    })
    return await handleResponse(res, true)
  }

  // 浏览器:OpenAI 兼容协议,Key/Base 经请求头传给本地代理
  const body = { ...buildOpenAiBody(messages, tools, opts), model }
  const res = await fetch('/api/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Api-Key': cfg.apiKey,
      'X-Api-Base': cfg.baseUrl,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
  })
  return await handleResponse(res, false)
}

/** 统一响应处理与错误提取 */
async function handleResponse(res: Response, isAnthropic: boolean): Promise<ChatResult> {
  if (!res.ok) {
    let detail = ''
    try {
      const data = await res.json()
      detail = data?.error?.message ?? JSON.stringify(data).slice(0, 200)
    } catch {
      /* 忽略响应体解析失败 */
    }
    throw new Error(`LLM 请求失败 (${res.status}): ${detail}`)
  }
  const data = await res.json()
  return isAnthropic ? parseAnthropicResponse(data) : parseOpenAiResponse(data)
}

/** 解析 JSON 参数(容错:解析失败给空对象,让引擎报错回传 AI 修正) */
function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
