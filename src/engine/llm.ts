/**
 * LLM API 封装(DeepSeek,OpenAI 兼容协议)
 * 请求经 Vite 代理 /api 转发,Key 只在 dev server 环境,前端代码无密钥。
 */

import type { LlmTool } from './tools'

/** OpenAI 兼容消息(引擎自己组装,不直接暴露给 UI) */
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

/** 一次聊天返回:正文 + 工具调用(保留原始结构以便回传) */
export interface ChatResult {
  content: string | null
  toolCalls: Array<{
    id: string
    name: string
    args: Record<string, unknown>
    raw: LlmMessage['tool_calls'] extends Array<infer T> | undefined ? T : never
  }>
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
}

/**
 * 请求端点:浏览器(Vite)走 /api 代理(Key 由 dev server 注入);
 * Node 测试环境通过环境变量 LLM_ENDPOINT 直连,并自行携带 Key。
 */
const g = globalThis as { process?: { env?: Record<string, string | undefined> } }
const endpoint = g.process?.env?.LLM_ENDPOINT ?? '/api/chat/completions'
const isProxy = endpoint.startsWith('/')

/** 调用 DeepSeek 对话接口(非流式) */
export async function chatCompletion(
  messages: LlmMessage[],
  tools: LlmTool[],
  opts: ChatOptions = {},
): Promise<ChatResult> {
  const body = {
    model: 'deepseek-chat',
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

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (!isProxy) {
    // Node 直连模式:注入 Authorization(代理模式由 dev server 注入,此处不带)
    headers.Authorization = `Bearer ${g.process?.env?.DEEPSEEK_API_KEY ?? ''}`
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.json()).error?.message ?? ''
    } catch {
      /* 忽略响应体解析失败 */
    }
    throw new Error(`LLM 请求失败 (${res.status}): ${detail}`)
  }

  const data = await res.json()
  const message = data.choices?.[0]?.message
  if (!message) throw new Error('LLM 返回空响应')

  const toolCalls = (message.tool_calls ?? []).map((tc: ChatResult['toolCalls'][number]['raw']) => ({
    id: tc.id,
    name: tc.function.name,
    args: safeParse(tc.function.arguments),
    raw: tc,
  }))

  return { content: message.content ?? null, toolCalls }
}

/** 解析工具参数 JSON(容错:解析失败给空对象,让引擎报错回传 AI 修正) */
function safeParse(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}
