/**
 * LLM HTTP 适配层 —— 多提供商 + 流式输出
 *
 * 从旧版引擎复制并去掉旧依赖：
 * - 自带 LlmTool 定义；
 * - 不依赖旧 prompt-loader / tool-schema-registry（trace 的 promptVersion=null、toolSchemaVersions=[]）；
 * - 网络协议、流式解析、失败 dump、无默认 max_tokens 行为与旧实现保持一致。
 *
 * 原始说明：
 * - OpenAI 兼容系(DeepSeek/GPT/Kimi/智谱/通义):流式(SSE),思维链/正文实时增量回调
 * - Anthropic 系(Claude):同样流式(SSE,content_block_delta),引擎内做协议转换；
 *   以前走非流式，长生成要等全部写完才有响应头，会被本地代理（Node fetch 默认 300 秒头超时）掐断
 * 引擎内部统一用 OpenAI 消息格式存储历史,llm.ts 负责双向转换。
 */

import {
  apiKeyIssue,
  getLlmConfig,
  getLlmStageParams,
  modelParamsOf,
  modelProtocolOf,
  sanitizeApiKey,
  type LlmConfig,
  type LlmProfile,
  type LlmSnapshot,
} from '../../config'
import { logChat, traceAppend } from '../../log'
import { createInlineThinkingSplitter, mergeReasoning, splitInlineThinking, splitOrphanThinkClose } from '../engine/inline-thinking'
import { createBodyStreamExtractor, type BodyStreamExtractor } from './stream-extract'

/** OpenAI 兼容的 function 工具格式（本引擎自有，不依赖旧 engine/tool-def 或 tools 注册表） */
export interface LlmTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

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
export type LlmToolChoice = 'auto' | 'required' | { type: 'function'; function: { name: string } }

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
  /** 本次调用的 token 用量；服务商返回了才有，没返回时缺省（不写 0）。 */
  usage?: LlmTokenUsage
}

/** token 用量（与运行记录的 JournalTokenUsage 同形）。 */
export interface LlmTokenUsage {
  promptTokens: number
  completionTokens: number
  cachedTokens: number
  totalTokens: number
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
  /** 模型路由阶段：格式修复可独立路由，但日志/归因仍用 stage。 */
  routeStage?: string
  /** 治理中心:提示词 id(如 action-protocol) */
  promptId?: string
  /** 治理中心:本局 id / 回合号 / 本轮唯一 id */
  runId?: string
  turn?: number
  turnId?: string
  /** 测试连接等场景:不写 trace/prompt 日志 */
  silent?: boolean
  /** 诊断用：强制工具调用（auto / required / 指定函数） */
  toolChoice?: LlmToolChoice
  /** 调用方取消信号；与空闲超时（15 分钟收不到任何数据）/ 总时长上限合并生效。 */
  signal?: AbortSignal
  /** 操作开始时拍下的模型配置；传了就不再读本地最新配置（中途换模型不影响进行中的操作）。 */
  llmSnapshot?: LlmSnapshot
}

/** 流式增量回调:前端可实时展示思维链/正文,不用等全部生成完 */
export interface StreamCallbacks {
  onReasoning?: (delta: string) => void
  onText?: (delta: string) => void
  /**
   * 工具调用参数流中根字段 body 的正文增量。
   * 叙事阶段通常把正文放在 submit_turn/start_game 的 body 参数里，
   * 不接这个回调的话，工具参数只有在整次调用结束后才可见。
   */
  onToolText?: (delta: string) => void
  /** 工具调用参数累计原文（过程面板“工具参数（生成中）”用，不进入模型上下文） */
  onToolArgs?: (argsText: string, toolName?: string) => void
  /** 本轮工具调用(用于游玩记录,排查 AI 是否漏调工具) */
  onTools?: (tools: Array<{ name: string; args: Record<string, unknown> }>) => void
}

/** 运行环境探测 */
const g = globalThis as { process?: { env?: Record<string, string | undefined> } }

/**
 * 空闲超时(毫秒)：连续这么久没有收到任何数据（响应头或任何一块流式数据）才算超时，
 * 每收到一块数据就重新计时。推理模型思考时可能很久才吐第一个字，默认 15 分钟。
 */
const REQUEST_IDLE_TIMEOUT = 900_000
/** 总时长上限：模型一直在输出也不能无限跑下去；放得很宽（60 分钟），只防异常的无尽输出。 */
const REQUEST_TOTAL_TIMEOUT = 3_600_000

/** 测试/诊断可注入更短的空闲超时；生产默认仍是 15 分钟。 */
function requestTimeoutMs(): number {
  const injected = Number((globalThis as { __GAME_REQUEST_TIMEOUT_MS__?: unknown }).__GAME_REQUEST_TIMEOUT_MS__)
  if (Number.isFinite(injected) && injected > 0) return injected
  const fromEnv = Number(g.process?.env?.GAME_REQUEST_TIMEOUT_MS)
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv
  return REQUEST_IDLE_TIMEOUT
}

function requestTotalTimeoutMs(): number {
  const injected = Number((globalThis as { __GAME_REQUEST_TOTAL_TIMEOUT_MS__?: unknown }).__GAME_REQUEST_TOTAL_TIMEOUT_MS__)
  if (Number.isFinite(injected) && injected > 0) return injected
  return Math.max(REQUEST_TOTAL_TIMEOUT, requestTimeoutMs())
}

function formatSpan(ms: number): string {
  return ms >= 60_000 ? Math.round(ms / 60_000) + ' 分钟' : Math.max(1, Math.round(ms / 1000)) + ' 秒'
}

/** 失败类别：给调用方判断用（玩家看的是 message）。 */
export type LlmFailureKind =
  | 'cancelled'
  | 'idle_timeout'
  | 'total_timeout'
  | 'network'
  | 'interrupted'
  | 'http'
  | 'upstream'
  | 'filtered'
  | 'truncated'
  | 'invalid_request'
  | 'invalid_response'

/**
 * 一次模型调用的失败。message 是给玩家看的平实中文；
 * partial 是失败前已经收到的半截输出（只写进运行记录方便排查，绝不落进正文）。
 */
export class LlmCallError extends Error {
  readonly kind: LlmFailureKind
  readonly status?: number
  /** HTTP 错误时服务端给的原始详情（不含提示语）。 */
  readonly detail?: string
  partial?: ChatResult

  constructor(kind: LlmFailureKind, message: string, extra: { status?: number; detail?: string; partial?: ChatResult } = {}) {
    super(message)
    this.name = 'LlmCallError'
    this.kind = kind
    if (extra.status !== undefined) this.status = extra.status
    if (extra.detail !== undefined) this.detail = extra.detail
    if (extra.partial) this.partial = extra.partial
  }
}

/** 浏览器 / Node 底层的网络错误（Failed to fetch、network error、terminated…）翻成人话；不是网络错误就原样返回。 */
function networkError(error: unknown, phase: 'connect' | 'stream'): unknown {
  if (error instanceof LlmCallError) return error
  const message = error instanceof Error ? error.message : String(error)
  if (/ISO-8859-1|non ISO|Invalid character in header|header.*invalid/i.test(message)) {
    return new LlmCallError('invalid_request', 'API Key 或接口地址里有全角 / 中文 / 不可见字符，浏览器没法把它放进请求头：请到「API」设置里重新粘贴 Key（原始错误：' + message + '）')
  }
  const isNetwork = (error instanceof TypeError && !/is not a function|Cannot read|undefined|null/i.test(message))
    || /failed to fetch|network ?error|networkerror|load failed|terminated|socket hang up|ECONNRESET|other side closed/i.test(message)
  if (!isNetwork) return error
  if (phase === 'connect') {
    return new LlmCallError('network', '连不上本机的模型代理（/api）：开发服务器或桌面客户端可能已经关闭或正在重启，确认它在运行后重试（原始错误：' + message + '）')
  }
  return new LlmCallError('interrupted', '与模型服务的连接中途断开，结果不完整，这次不会保存：可以直接重试（原始错误：' + message + '）')
}

/** 一次请求的计时器：空闲超时（有数据到达就续期）+ 总时长上限 + 调用方取消，合成一个 signal。 */
interface RequestTimer {
  signal: AbortSignal
  /** 收到数据：空闲计时重新开始。 */
  touch: () => void
  /** 请求结束（成功或失败）必须调用：清掉计时器（Node 测试里不清会拖住进程）。 */
  dispose: () => void
  /** 把 fetch / read 抛出的错误翻成玩家能看懂的原因；phase 区分「连接阶段」和「读流阶段」。 */
  fail: (error: unknown, phase: 'connect' | 'stream') => never
}

function createRequestTimer(external?: AbortSignal): RequestTimer {
  const controller = new AbortController()
  let reason: 'idle' | 'total' | null = null
  const idleMs = requestTimeoutMs()
  const totalMs = requestTotalTimeoutMs()
  const fire = (why: 'idle' | 'total') => {
    if (reason || controller.signal.aborted) return
    reason = why
    controller.abort()
  }
  const arm = (ms: number, why: 'idle' | 'total') => {
    const timer = setTimeout(() => fire(why), ms)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    return timer
  }
  let idleTimer = arm(idleMs, 'idle')
  const totalTimer = arm(totalMs, 'total')
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onExternalAbort, { once: true })
  }
  return {
    signal: controller.signal,
    touch() {
      if (controller.signal.aborted) return
      clearTimeout(idleTimer)
      idleTimer = arm(idleMs, 'idle')
    },
    dispose() {
      clearTimeout(idleTimer)
      clearTimeout(totalTimer)
      external?.removeEventListener('abort', onExternalAbort)
    },
    fail(error, phase) {
      if (error instanceof LlmCallError) throw error
      if (external?.aborted) throw new LlmCallError('cancelled', '已取消本次生成')
      if (reason === 'idle') {
        throw new LlmCallError('idle_timeout', 'LLM 请求超时：已经 ' + formatSpan(idleMs) + '没有收到模型的任何数据，已停止等待（只要模型还在输出就不会触发）。可以重试，或换一个响应更快的模型')
      }
      if (reason === 'total') {
        throw new LlmCallError('total_timeout', 'LLM 请求超过总时长上限（' + formatSpan(totalMs) + '）：模型一直在输出但始终没有结束，已停止。可以重试，或在「API」设置里给该模型调小输出上限')
      }
      throw networkError(error, phase)
    },
  }
}

/** 截断时的统一提示：指向真正能改的地方，而不是「请重试」（重试结果一样）。 */
export const MAX_TOKENS_HINT = '输出上限超过了这个模型允许的最大值：在「API」设置里调小该模型的「输出上限」，或留空用默认'

/** 本地代理转发失败（Node 端 fetch failed + 原因码）时的人话。 */
function proxyFailureHint(detail: string): string {
  if (/ENOTFOUND|EAI_AGAIN/i.test(detail)) return '域名解析失败：检查接口地址拼写，或本机网络 / DNS'
  if (/ECONNREFUSED/i.test(detail)) return '对方拒绝连接：本地模型没有启动，或端口不对'
  if (/CERT|SSL|TLS|self[- ]signed|UNABLE_TO_VERIFY|EPROTO/i.test(detail)) return '证书或 TLS 握手失败：本地模型一般只支持 http，检查地址是不是写成了 https'
  if (/TIMEOUT|ETIMEDOUT|UND_ERR_CONNECT/i.test(detail)) return '连接超时：本机到服务商的网络不通。浏览器能打开不代表本地服务能连上——开了代理（如 Clash）时，本地服务不一定走代理'
  if (/ECONNRESET|socket|terminated|UND_ERR_SOCKET|other side closed/i.test(detail)) return '连接被对方中途断开：稍后重试'
  return '本地代理连不上模型服务：检查接口地址和本机网络（浏览器能打开不代表本地服务能连上）'
}

/** 流里 / 200 响应体里的错误消息附一句人话（余额、限流、Key）。 */
function upstreamHint(message: string): string {
  if (/insufficient[_ ]?(quota|balance|credit)|余额|额度|欠费|quota|balance|billing|credit/i.test(message)) return '。账户余额或额度不足：到服务商后台充值，或换一个 Key'
  if (/rate.?limit|too many requests|频繁|限流|\b429\b/i.test(message)) return '。被限流了：等一会儿再试'
  if (/unauthori[sz]ed|invalid.*(api.?key|token)|api.?key.*invalid|authentication|鉴权|令牌|\b401\b/i.test(message)) return '。Key 无效或已过期：检查「API」设置里的 Key'
  if (/content.?filter|safety|审核|敏感|违规/i.test(message)) return '。被服务商的内容审核拦下了：换个说法重试，或换一个模型'
  return ''
}

/** HTTP 错误状态 + 服务端详情 → 一句玩家能看懂的话（原始详情保留在前面，方便排查）。 */
export function describeHttpFailure(status: number, detail: string): string {
  const d = String(detail ?? '').trim()
  const hints: string[] = []
  const quota = /insufficient[_ ]?(quota|balance|credit)|余额|额度|欠费|quota|balance|billing|credit|payment required/i.test(d)
  if (status === 402 || quota) hints.push('账户余额或额度不足：到服务商后台充值，或换一个 Key')
  else if (status === 401) hints.push('API Key 无效或已过期：检查「API」设置里的 Key')
  else if (status === 403) hints.push('没有权限：这个 Key 不能用这个模型或接口，检查 Key 的权限，或换一个模型')
  else if (status === 404) hints.push('接口地址或模型 ID 不对：检查「API」设置里的地址（一般填到 /v1）和模型 ID')
  else if (status === 429) hints.push('请求太频繁或被限流：等一会儿再试')
  else if (status === 413) hints.push('请求太大：上下文超过了服务商允许的长度')
  else if (status === 400 && /max_tokens|max_completion_tokens|max_output_tokens|maximum.{0,40}tokens|output tokens/i.test(d)) hints.push(MAX_TOKENS_HINT)
  else if (status === 400 && /temperature/i.test(d)) hints.push('这个模型不接受当前的温度参数：在「API」设置里把该模型的「温度」留空')
  else if (status === 502 && /代理转发失败/.test(d)) hints.push(proxyFailureHint(d))
  else if (status >= 500) hints.push(d ? '服务端或中转出错：稍后重试' : '服务端或中转出错，而且没有给出原因（多半是中转或服务商临时故障）：稍后重试')
  return 'LLM 请求失败 (' + status + '): ' + (d || '（服务端没有返回错误详情）') + (hints.length ? '。' + hints.join('；') : '')
}

/** 从 JSON 响应里取错误消息（OpenAI / Anthropic / 各家中转的几种写法）；不是错误体返回 null。 */
function errorMessageOf(data: unknown, allowTopLevelMessage: boolean): string | null {
  if (!data || typeof data !== 'object') return null
  const d = data as { error?: unknown; message?: unknown; type?: unknown; choices?: unknown }
  if (typeof d.error === 'string' && d.error.trim()) return d.error.trim()
  if (d.error && typeof d.error === 'object') {
    const e = d.error as { message?: unknown; code?: unknown; type?: unknown; metadata?: { raw?: unknown } }
    const msg = typeof e.message === 'string' ? e.message.trim() : ''
    const code = typeof e.code === 'string' || typeof e.code === 'number' ? String(e.code) : typeof e.type === 'string' ? e.type : ''
    if (!msg && !code) return JSON.stringify(d.error).slice(0, 300)
    return msg ? msg + (code && !msg.includes(code) ? '（' + code + '）' : '') : code
  }
  if (allowTopLevelMessage && typeof d.message === 'string' && d.message.trim() && !Array.isArray(d.choices)) return d.message.trim()
  return null
}

/** 网页错误页 → 纯文本（中转返回 HTML 的 502 页面时，至少能看到标题）。 */
function htmlToText(raw: string): string {
  return String(raw ?? '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/** OpenAI 兼容的 usage（含 DeepSeek 的 prompt_cache_hit_tokens）；没有就返回 undefined。 */
function usageFromOpenAi(raw: unknown): LlmTokenUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const u = raw as {
    prompt_tokens?: unknown
    completion_tokens?: unknown
    total_tokens?: unknown
    prompt_tokens_details?: { cached_tokens?: unknown } | null
    prompt_cache_hit_tokens?: unknown
  }
  const prompt = tokenCount(u.prompt_tokens)
  const completion = tokenCount(u.completion_tokens)
  if (prompt === null && completion === null) return undefined
  const p = prompt ?? 0
  const c = completion ?? 0
  const cached = tokenCount(u.prompt_tokens_details?.cached_tokens) ?? tokenCount(u.prompt_cache_hit_tokens) ?? 0
  return { promptTokens: p, completionTokens: c, cachedTokens: cached, totalTokens: tokenCount(u.total_tokens) ?? p + c }
}

/** Anthropic 的 usage：输入 = input + 缓存读 + 缓存写；缓存命中 = 缓存读。 */
function usageFromAnthropic(raw: {
  input_tokens?: unknown
  output_tokens?: unknown
  cache_read_input_tokens?: unknown
  cache_creation_input_tokens?: unknown
}): LlmTokenUsage | undefined {
  const input = tokenCount(raw.input_tokens)
  const output = tokenCount(raw.output_tokens)
  if (input === null && output === null) return undefined
  const cacheRead = tokenCount(raw.cache_read_input_tokens) ?? 0
  const prompt = (input ?? 0) + cacheRead + (tokenCount(raw.cache_creation_input_tokens) ?? 0)
  const completion = output ?? 0
  return { promptTokens: prompt, completionTokens: completion, cachedTokens: cacheRead, totalTokens: prompt + completion }
}

/**
 * finish_reason / stop_reason 归类。未知值按正常结束处理（各家写法很多：stop / end_turn / eos / STOP…）。
 * 截断仍走 ChatResult.truncated（由 llm-client 统一报「调大输出上限」）；其余失败直接抛错。
 */
export function classifyFinishReason(reason: string | null | undefined): 'ok' | 'length' | 'filtered' | 'error' | 'resource' | null {
  if (!reason) return null
  const r = String(reason).toLowerCase()
  if (r === 'length' || r === 'max_tokens' || r === 'max_output_tokens') return 'length'
  if (/content_filter|safety|recitation|prohibited|blocklist|spii|refusal|sensitive/.test(r)) return 'filtered'
  if (r === 'error') return 'error'
  if (r === 'insufficient_system_resource') return 'resource'
  return 'ok'
}

/** 非正常结束（审核 / 服务端错误 / 资源不足）对应的错误；正常或截断返回 null。 */
function finishFailure(reason: string | undefined, partial: ChatResult): LlmCallError | null {
  const kind = classifyFinishReason(reason)
  if (kind === 'filtered') {
    return new LlmCallError('filtered', '模型的输出被服务商的内容审核拦下了（finish_reason=' + reason + '），这次结果不会保存：换个说法重试，或换一个审核宽松的模型', { partial })
  }
  if (kind === 'error') {
    return new LlmCallError('upstream', '模型服务在生成中途报错中止（finish_reason=error），结果不完整，这次不会保存：稍后重试', { partial })
  }
  if (kind === 'resource') {
    return new LlmCallError('upstream', '服务端资源不足，生成被中止（finish_reason=insufficient_system_resource），这次不会保存：稍后重试', { partial })
  }
  return null
}

/** OpenAI o 系列 / gpt-5 系列只接受默认温度：没配置时不发 temperature，否则必 400。 */
export function modelRejectsTemperature(model: string): boolean {
  const id = String(model ?? '').toLowerCase().replace(/^.*\//, '')
  return /^o\d+(?:$|[-_.])/.test(id) || /^gpt-5(?:$|[-_.])/.test(id)
}

/** o 系列 / gpt-5 系列不认 max_tokens，要用 max_completion_tokens。 */
function usesMaxCompletionTokens(model: string): boolean {
  return modelRejectsTemperature(model)
}

/** 没配置温度时的默认值：o / gpt-5 系列不发送，其余沿用 0.7。 */
export function defaultTemperatureFor(model: string): number | undefined {
  return modelRejectsTemperature(model) ? undefined : 0.7
}

/**
 * Anthropic 的 max_tokens 是协议必填项：没配置时取该型号允许的最大值。
 * 这里只是「第一次试哪个值」的猜测（已知型号上限较小的几类），真正以服务端报错为准：
 * 400 且明确是 max_tokens 超限时，按报错里的上限（或 64K→32K→16K→8K→4K）降一级重试，成功值按「端点+模型」缓存（经验 #71）。
 */
export function anthropicMaxTokensGuess(model: string): number {
  const id = String(model ?? '').toLowerCase().replace(/^.*\//, '')
  if (/^claude-3[-.]5|^claude-3-5/.test(id)) return 8_192
  if (/^claude-3-(opus|sonnet|haiku)|^claude-(2|instant)/.test(id)) return 4_096
  if (/^claude-opus-4(?:-[01])?(?:-\d{8})?(?:-thinking)?$|^claude-4-opus/.test(id)) return 32_000
  return 64_000
}

/** 同一端点+模型已经试出来的 Anthropic 输出上限。 */
const learnedAnthropicMaxTokens = new Map<string, number>()

/** 400「max_tokens 超限」时下一次该试的值；不是这类错误返回 null。 */
function nextAnthropicMaxTokens(error: unknown, current: number): number | null {
  if (!(error instanceof LlmCallError) || error.status !== 400) return null
  const detail = error.detail ?? error.message
  if (!/max_tokens/i.test(detail)) return null
  const match = detail.match(/max_tokens[^0-9]{0,20}\d+\s*>\s*(\d+)/i) ?? detail.match(/(?:maximum|at most|up to|不超过|最大)[^0-9]{0,40}(\d{3,7})/i)
  const parsed = match ? Number(match[1]) : NaN
  if (Number.isFinite(parsed) && parsed > 0 && parsed < current) return parsed
  return [64_000, 32_000, 16_000, 8_192, 4_096].find((value) => value < current) ?? null
}

/** 有的 OpenAI 兼容端点不认 stream_options：被拒过一次就记下来，之后不再发。 */
const streamOptionsUnsupported = new Set<string>()

function rejectsStreamOptions(error: unknown): boolean {
  return error instanceof LlmCallError
    && (error.status === 400 || error.status === 422)
    && /stream_options|include_usage/i.test(error.detail ?? error.message)
}

/* ---------------- OpenAI 兼容格式 ---------------- */

function buildOpenAiBody(messages: LlmMessage[], tools: LlmTool[], opts: ChatOptions, model: string) {
  return {
    model: undefined as string | undefined,
    messages: messages.map(({ role, content, tool_calls, tool_call_id }) => ({
      role,
      content,
      ...(tool_calls ? { tool_calls } : {}),
      ...(tool_call_id ? { tool_call_id } : {}),
    })),
    ...(tools.length ? { tools } : {}),
    ...(opts.toolChoice ? { tool_choice: opts.toolChoice } : {}),
    // 没配置温度、且模型不接受温度（o / gpt-5 系列）时不发送
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    // 不设默认输出上限:未显式配置时省略,使用厂商默认值；o / gpt-5 系列用 max_completion_tokens
    ...(opts.maxTokens !== undefined
      ? (usesMaxCompletionTokens(model) ? { max_completion_tokens: opts.maxTokens } : { max_tokens: opts.maxTokens })
      : {}),
  }
}

/**
 * 解析 OpenAI 非流式响应。
 * 思考字段兼容 `reasoning_content`（DeepSeek 等）与 `reasoning`（OpenRouter / 新版 vLLM）；
 * 写在正文里的 `<think>…</think>` / `<thought>…</thought>` 一并分流到 reasoning。
 * HTTP 200 却带错误体（中转余额不足 / 令牌失效时常见）、内容审核中止，都直接抛出可读原因。
 */
export function parseOpenAiResponse(data: unknown): ChatResult {
  const body = data as {
    choices?: Array<{
      message?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: NonNullable<LlmMessage['tool_calls']> }
      finish_reason?: string | null
    }>
    usage?: unknown
  }
  const choice = body?.choices?.[0]
  const message = choice?.message
  if (!message) {
    const error = errorMessageOf(data, true)
    if (error) throw new LlmCallError('upstream', '模型服务返回了错误：' + error + upstreamHint(error), { detail: error })
    throw new LlmCallError('invalid_response', 'LLM 返回空响应（没有 choices）：可以重试；反复出现时检查接口地址是不是 OpenAI 兼容格式')
  }
  const toolCalls = (message.tool_calls ?? []).map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    args: safeParse(tc.function.arguments),
    raw: tc,
  }))
  const fieldReasoning = typeof message.reasoning_content === 'string'
    ? message.reasoning_content
    : typeof message.reasoning === 'string'
      ? message.reasoning
      : null
  const inline = splitInlineThinking(message.content ?? '')
  const usage = usageFromOpenAi(body.usage)
  const result: ChatResult = {
    content: inline.content || null,
    reasoning: mergeReasoning(fieldReasoning, inline.reasoning),
    toolCalls,
    truncated: classifyFinishReason(choice?.finish_reason) === 'length',
    ...(usage ? { usage } : {}),
  }
  const failure = finishFailure(choice?.finish_reason ?? undefined, result)
  if (failure) throw failure
  return result
}

/* ---------------- Anthropic 格式转换 ---------------- */

function toAnthropicToolChoice(choice: LlmToolChoice | undefined): Record<string, unknown> | undefined {
  if (!choice) return undefined
  if (choice === 'auto') return { type: 'auto' }
  if (choice === 'required') return { type: 'any' }
  return { type: 'tool', name: choice.function.name }
}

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
    // Anthropic Messages API 要求 max_tokens 必填，调用方已经按「显式配置 → 学到的值 → 型号猜测」给出
    max_tokens: opts.maxTokens ?? 64_000,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(system ? { system } : {}),
    messages: out,
    ...(tools.length ? { tools: tools.map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters })) } : {}),
    ...(toAnthropicToolChoice(opts.toolChoice) ? { tool_choice: toAnthropicToolChoice(opts.toolChoice) } : {}),
  }
}

/** Anthropic 非流式响应 → 引擎通用格式(工具调用转回 OpenAI 形状;thinking 块作为思维链) */
function parseAnthropicResponse(data: unknown): ChatResult {
  const d = data as {
    type?: string
    stop_reason?: string
    content?: Array<{ type: string; text?: string; thinking?: string; id?: string; name?: string; input?: unknown }>
    usage?: { input_tokens?: unknown; output_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown }
  }
  if (d?.type === 'error' || (!Array.isArray(d?.content) && errorMessageOf(data, true))) {
    const error = errorMessageOf(data, true) ?? '未知错误'
    throw new LlmCallError('upstream', '模型服务返回了错误：' + error + upstreamHint(error), { detail: error })
  }
  const blocks = d.content ?? []
  const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('')
  const thinking = blocks.filter((b) => b.type === 'thinking').map((b) => b.thinking ?? '').join('\n')
  // 中转偶尔把思考以 <think> 写进 text 块：同样分流，不进正文。
  const inline = splitInlineThinking(text)
  const toolCalls = blocks
    .filter((b) => b.type === 'tool_use' && b.id && b.name)
    .map((b) => {
      const raw = {
        id: b.id as string,
        type: 'function' as const,
        function: { name: b.name as string, arguments: JSON.stringify(b.input ?? {}) },
      }
      return { id: raw.id, name: raw.function.name, args: (b.input ?? {}) as Record<string, unknown>, raw }
    })
  const usage = d.usage ? usageFromAnthropic(d.usage) : undefined
  const result: ChatResult = {
    content: inline.content || null,
    reasoning: mergeReasoning(thinking, inline.reasoning),
    toolCalls,
    truncated: classifyFinishReason(d.stop_reason) === 'length',
    ...(usage ? { usage } : {}),
  }
  const failure = finishFailure(d.stop_reason, result)
  if (failure) throw failure
  return result
}

/* ---------------- 公共请求与流式解析 ---------------- */

/** 非 2xx 时提取错误信息并抛出：JSON 取 error.message，HTML / 纯文本取前 200 字，再附一句人话提示。 */
async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return
  let detail = ''
  try {
    const raw = await res.text()
    try {
      const data = JSON.parse(raw) as unknown
      detail = errorMessageOf(data, true) ?? JSON.stringify(data).slice(0, 300)
    } catch {
      detail = htmlToText(raw).slice(0, 200)
    }
  } catch {
    /* 忽略响应体读取失败 */
  }
  throw new LlmCallError('http', describeHttpFailure(res.status, detail), { status: res.status, detail })
}

/** 统一非流式响应处理 */
async function handleResponse(res: Response, isAnthropic: boolean): Promise<ChatResult> {
  await ensureOk(res)
  const data = await res.json().catch(() => {
    throw new LlmCallError('invalid_response', '模型服务返回了无法解析的内容（不是 JSON）')
  })
  return isAnthropic ? parseAnthropicResponse(data) : parseOpenAiResponse(data)
}

/** 响应头声明的是 JSON 而不是 SSE：中转忽略了 stream:true，或者 HTTP 200 带 JSON 错误体。 */
function isJsonResponse(res: Response): boolean {
  const type = res.headers.get('content-type') ?? ''
  return /json/i.test(type) && !/event-stream/i.test(type)
}

/** 把一次非流式结果补发给流式回调，界面上仍能看到正文 / 思考。 */
function replayToCallbacks(result: ChatResult, callbacks: StreamCallbacks): ChatResult {
  if (result.reasoning) callbacks.onReasoning?.(result.reasoning)
  if (result.content) callbacks.onText?.(result.content)
  return result
}

/**
 * 逐块读 SSE：事件按空行切（兼容 `\r\n\r\n` 分隔），流结束时把最后一段（后面没有空行的）也解析掉。
 * 每收到一块数据就给空闲计时器续期。没有任何 `data:` 行时返回原文（判断是不是 JSON 错误体 / 网页）。
 */
async function readSse(
  res: Response,
  timer: RequestTimer,
  onData: (payload: string) => void,
): Promise<{ sawData: boolean; raw: string }> {
  const reader = res.body?.getReader()
  if (!reader) throw new LlmCallError('invalid_response', 'LLM 流式响应不可读')
  const decoder = new TextDecoder()
  let buffer = ''
  let sawData = false
  let raw = ''
  let finished = false
  const handleEvent = (event: string) => {
    for (const line of event.split(/\r?\n/)) {
      const t = line.trim()
      if (!t.startsWith('data:')) continue
      sawData = true
      onData(t.slice(5).trim())
    }
  }
  const flush = (final: boolean) => {
    const events = buffer.split(/\r?\n\r?\n/)
    buffer = final ? '' : (events.pop() ?? '')
    for (const event of events) handleEvent(event)
  }
  try {
    for (;;) {
      const { done, value } = await reader.read().catch((error: unknown) => timer.fail(error, 'stream'))
      if (done) break
      timer.touch()
      const text = decoder.decode(value, { stream: true })
      // 还没见到 data: 行时保留原文（最多 1MB），流结束后用来判断是不是 JSON / 网页
      if (!sawData && raw.length < 1_000_000) raw += text
      buffer += text
      flush(false)
    }
    finished = true
    // 冲刷 TextDecoder 内部缓冲（可能残留未完成的多字节 UTF-8 字符），并解析最后一段残留事件——
    // 否则尾部中文丢字 / 最后一条带 finish_reason 的事件丢失（截断检测失效）
    const tail = decoder.decode()
    if (!sawData) raw += tail
    buffer += tail
    flush(true)
    return { sawData, raw: sawData ? '' : raw }
  } finally {
    if (!finished) void reader.cancel().catch(() => {})
  }
}

/** 流里一个 data: 都没有：按 JSON（错误体 / 非流式结果）或网页处理。 */
function nonStreamBody(raw: string, isAnthropic: boolean, callbacks: StreamCallbacks): ChatResult {
  const text = raw.trim()
  if (!text) {
    throw new LlmCallError('interrupted', '模型服务没有返回任何数据就关闭了连接，这次不会保存：可以重试；反复出现时检查中转是否支持流式输出，或换一个模型')
  }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new LlmCallError('invalid_response', '模型服务返回了无法识别的内容（不是流式数据）：' + htmlToText(text).slice(0, 160))
  }
  return replayToCallbacks(isAnthropic ? parseAnthropicResponse(data) : parseOpenAiResponse(data), callbacks)
}

/** 截断 / 失败时已经收到的工具调用（只保留有 id 和名字的）。 */
function completedToolCalls(toolCalls: NonNullable<LlmMessage['tool_calls']>): ChatResult['toolCalls'] {
  return toolCalls
    .filter((tc) => tc && tc.id && tc.function.name)
    .map((tc) => ({ id: tc.id, name: tc.function.name, args: safeParse(tc.function.arguments), raw: tc }))
}

/** 失败时把已收到的半截输出挂到错误上（只进运行记录）。 */
function attachPartial(error: unknown, partial: () => ChatResult): unknown {
  if (error instanceof LlmCallError && !error.partial) {
    const value = partial()
    if (value.content || value.reasoning || value.toolCalls.length > 0) error.partial = value
  }
  return error
}

/**
 * OpenAI 兼容流式请求(SSE)
 * - reasoning_content / reasoning / content 增量实时回调(前端可流式展示思维链)
 * - content 里内联的 `<think>…</think>` / `<thought>…</thought>` 经分流器改走 onReasoning，
 *   标签被拆在两个 delta 里也能识别；不进 onText、不进最终 content
 * - tool_calls 按 index 增量拼接(流式协议要求)
 * - 流内 error 对象、HTTP 200 的 JSON 错误体、content_filter / error 结束都抛可读原因；
 *   既没收到 [DONE] 也没收到 finish_reason 就结束 = 上游中途断开，当失败处理，不当半截结果
 */
async function chatStreamOpenAi(
  url: string,
  headers: Record<string, string>,
  bodyObj: Record<string, unknown>,
  callbacks: StreamCallbacks,
  externalSignal?: AbortSignal,
): Promise<ChatResult> {
  const timer = createRequestTimer(externalSignal)
  let content = ''
  let reasoning = ''
  let finishReason: string | undefined
  let sawDone = false
  let usage: LlmTokenUsage | undefined
  // 流式工具调用:按 index 增量拼接
  const toolCalls: NonNullable<LlmMessage['tool_calls']> = []
  // 每个 tool call 独立提取 body 正文字段，边生成边推给 UI。
  const bodyExtractors = new Map<number, BodyStreamExtractor>()
  // 正文里的内联思考分流（跨 chunk 的状态机）
  const thinkSplitter = createInlineThinkingSplitter()
  const pushContent = (piece: { text: string; reasoning: string }) => {
    if (piece.reasoning) {
      reasoning += piece.reasoning
      callbacks.onReasoning?.(piece.reasoning)
    }
    if (piece.text) {
      content += piece.text
      callbacks.onText?.(piece.text)
    }
  }
  const partial = (): ChatResult => ({
    content: content || null,
    reasoning: reasoning || null,
    toolCalls: completedToolCalls(toolCalls),
    truncated: false,
    ...(usage ? { usage } : {}),
  })

  // 处理一条 SSE data 负载
  const handlePayload = (payload: string) => {
    if (!payload) return
    if (payload === '[DONE]') {
      sawDone = true
      return
    }
    let json: {
      error?: unknown
      usage?: unknown
      choices?: Array<{ finish_reason?: string | null; delta?: { content?: string; reasoning_content?: string; reasoning?: string; tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }> } }>
    }
    try {
      json = JSON.parse(payload)
    } catch {
      return
    }
    // 流内错误对象（OpenRouter 等会在中途下发 {"error":…}；本地代理在上游断开时也发这个）
    const streamError = errorMessageOf(json, false)
    if (streamError) {
      throw new LlmCallError('upstream', '模型服务在生成中途报错，结果不完整，这次不会保存：' + streamError + upstreamHint(streamError), { detail: streamError, partial: partial() })
    }
    const chunkUsage = usageFromOpenAi(json.usage)
    if (chunkUsage) usage = chunkUsage
    const choice = json?.choices?.[0]
    // 关键:截断检测(推理内容与正文共享 max_tokens 预算,思考过长会截断正文)
    if (choice?.finish_reason) finishReason = choice.finish_reason
    const delta = choice?.delta
    if (!delta) return
    // 两个字段同时出现时（个别中转会重复下发）只取 reasoning_content，避免思考翻倍
    const reasoningDelta = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : ''
    if (reasoningDelta) {
      reasoning += reasoningDelta
      callbacks.onReasoning?.(reasoningDelta)
    }
    if (typeof delta.content === 'string' && delta.content) {
      pushContent(thinkSplitter.push(delta.content))
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0
        if (!toolCalls[idx]) toolCalls[idx] = { id: '', type: 'function', function: { name: '', arguments: '' } }
        if (tc.id) toolCalls[idx].id = tc.id
        if (tc.function?.name) toolCalls[idx].function.name = tc.function.name
        if (tc.function?.arguments) {
          toolCalls[idx].function.arguments += tc.function.arguments
          // 叙事正文藏在工具参数 body 里；这里边拼接边解码，让主故事流和过程面板
          // 在模型还没写完整个 JSON 时就能看到正文。
          let extractor = bodyExtractors.get(idx)
          if (!extractor) {
            extractor = createBodyStreamExtractor()
            bodyExtractors.set(idx, extractor)
          }
          const bodyDelta = extractor.push(tc.function.arguments)
          if (bodyDelta) callbacks.onToolText?.(bodyDelta)
          callbacks.onToolArgs?.(toolCalls[idx].function.arguments, toolCalls[idx].function.name || undefined)
        } else if (tc.function?.name) {
          callbacks.onToolArgs?.(toolCalls[idx].function.arguments, toolCalls[idx].function.name)
        }
      }
    }
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...bodyObj, stream: true }),
      signal: timer.signal,
    }).catch((error: unknown) => timer.fail(error, 'connect'))
    timer.touch()
    await ensureOk(res)
    if (isJsonResponse(res)) {
      const data = await res.json().catch((error: unknown) => timer.fail(error, 'stream'))
      return replayToCallbacks(parseOpenAiResponse(data), callbacks)
    }

    const { sawData, raw } = await readSse(res, timer, handlePayload)
    if (!sawData) return nonStreamBody(raw, false, callbacks)

    // 放出分流器扣住的尾巴（例如正文最后一个字符正好是 `<`）
    pushContent(thinkSplitter.finish())
    // R1 形态：模板替模型写了 <think>，输出里只有「思考…</think>正文」。实时流已经放出去的收不回，
    // 但最终 content（transcript / 校验 / 后日谈的来源）必须只剩正文。
    if (!thinkSplitter.sawOpenTag) {
      const orphan = splitOrphanThinkClose(content)
      content = orphan.content
      if (orphan.reasoning) reasoning = mergeReasoning(reasoning, orphan.reasoning) ?? ''
    }
    for (const extractor of bodyExtractors.values()) {
      const tail = extractor.finish()
      if (tail) callbacks.onToolText?.(tail)
    }

    const result: ChatResult = { ...partial(), truncated: classifyFinishReason(finishReason) === 'length' }
    const failure = finishFailure(finishReason, result)
    if (failure) throw failure
    if (!sawDone && !finishReason) {
      throw new LlmCallError('interrupted', '上游连接中途断开，结果不完整（流结束时没有收到结束标记），这次不会保存：可以直接重试', { partial: result })
    }
    return result
  } catch (error) {
    throw attachPartial(error, partial)
  } finally {
    timer.dispose()
  }
}

/**
 * Anthropic 流式请求（Messages API，stream: true）。
 * message_start / content_block_start / content_block_delta（text / thinking / input_json）/ message_delta / message_stop；
 * 流内 `{"type":"error"}`、refusal 结束、没有 message_stop 就断开，都按失败处理。
 */
async function chatStreamAnthropic(
  url: string,
  headers: Record<string, string>,
  bodyObj: Record<string, unknown>,
  callbacks: StreamCallbacks,
  externalSignal?: AbortSignal,
): Promise<ChatResult> {
  const timer = createRequestTimer(externalSignal)
  let content = ''
  let reasoning = ''
  let stopReason: string | undefined
  let sawStop = false
  let inputUsage: { input_tokens?: unknown; cache_read_input_tokens?: unknown; cache_creation_input_tokens?: unknown } = {}
  let outputTokens: unknown
  const blocks = new Map<number, { type: string; id: string; name: string; json: string; extractor?: BodyStreamExtractor }>()
  const thinkSplitter = createInlineThinkingSplitter()
  const pushContent = (piece: { text: string; reasoning: string }) => {
    if (piece.reasoning) {
      reasoning += piece.reasoning
      callbacks.onReasoning?.(piece.reasoning)
    }
    if (piece.text) {
      content += piece.text
      callbacks.onText?.(piece.text)
    }
  }
  const toolCallsOf = (): ChatResult['toolCalls'] => [...blocks.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, block]) => block)
    .filter((block) => block.type === 'tool_use' && block.id && block.name)
    .map((block) => {
      const raw = { id: block.id, type: 'function' as const, function: { name: block.name, arguments: block.json || '{}' } }
      return { id: block.id, name: block.name, args: safeParse(block.json || '{}'), raw }
    })
  const partial = (): ChatResult => {
    const usage = usageFromAnthropic({ ...inputUsage, output_tokens: outputTokens })
    return {
      content: content || null,
      reasoning: reasoning || null,
      toolCalls: toolCallsOf(),
      truncated: false,
      ...(usage ? { usage } : {}),
    }
  }

  const handlePayload = (payload: string) => {
    if (!payload || payload === '[DONE]') return
    let json: {
      type?: string
      index?: number
      error?: unknown
      message?: { usage?: typeof inputUsage & { output_tokens?: unknown } }
      content_block?: { type?: string; id?: string; name?: string; text?: string; thinking?: string }
      delta?: { type?: string; text?: string; thinking?: string; partial_json?: string; stop_reason?: string | null }
      usage?: { output_tokens?: unknown; input_tokens?: unknown }
    }
    try {
      json = JSON.parse(payload)
    } catch {
      return
    }
    if (json.type === 'error' || json.error) {
      const error = errorMessageOf(json, false) ?? '未知错误'
      throw new LlmCallError('upstream', '模型服务在生成中途报错，结果不完整，这次不会保存：' + error + upstreamHint(error), { detail: error, partial: partial() })
    }
    const index = typeof json.index === 'number' ? json.index : 0
    switch (json.type) {
      case 'message_start': {
        const usage = json.message?.usage
        if (usage) {
          inputUsage = usage
          if (usage.output_tokens !== undefined) outputTokens = usage.output_tokens
        }
        return
      }
      case 'content_block_start': {
        const block = json.content_block ?? {}
        const entry = { type: String(block.type ?? ''), id: String(block.id ?? ''), name: String(block.name ?? ''), json: '' }
        blocks.set(index, entry)
        if (entry.type === 'text' && block.text) pushContent(thinkSplitter.push(block.text))
        if (entry.type === 'thinking' && block.thinking) {
          reasoning += block.thinking
          callbacks.onReasoning?.(block.thinking)
        }
        if (entry.type === 'tool_use') callbacks.onToolArgs?.('', entry.name || undefined)
        return
      }
      case 'content_block_delta': {
        const delta = json.delta ?? {}
        if (delta.type === 'text_delta' && delta.text) pushContent(thinkSplitter.push(delta.text))
        else if (delta.type === 'thinking_delta' && delta.thinking) {
          reasoning += delta.thinking
          callbacks.onReasoning?.(delta.thinking)
        } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const entry = blocks.get(index)
          if (!entry) return
          entry.json += delta.partial_json
          if (!entry.extractor) entry.extractor = createBodyStreamExtractor()
          const bodyDelta = entry.extractor.push(delta.partial_json)
          if (bodyDelta) callbacks.onToolText?.(bodyDelta)
          callbacks.onToolArgs?.(entry.json, entry.name || undefined)
        }
        return
      }
      case 'message_delta': {
        if (json.delta?.stop_reason) stopReason = json.delta.stop_reason
        if (json.usage?.output_tokens !== undefined) outputTokens = json.usage.output_tokens
        if (json.usage?.input_tokens !== undefined && inputUsage.input_tokens === undefined) inputUsage = { ...inputUsage, input_tokens: json.usage.input_tokens }
        return
      }
      case 'message_stop':
        sawStop = true
        return
      default:
        return
    }
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...bodyObj, stream: true }),
      signal: timer.signal,
    }).catch((error: unknown) => timer.fail(error, 'connect'))
    timer.touch()
    await ensureOk(res)
    if (isJsonResponse(res)) {
      const data = await res.json().catch((error: unknown) => timer.fail(error, 'stream'))
      return replayToCallbacks(parseAnthropicResponse(data), callbacks)
    }
    const { sawData, raw } = await readSse(res, timer, handlePayload)
    if (!sawData) return nonStreamBody(raw, true, callbacks)
    pushContent(thinkSplitter.finish())
    if (!thinkSplitter.sawOpenTag) {
      const orphan = splitOrphanThinkClose(content)
      content = orphan.content
      if (orphan.reasoning) reasoning = mergeReasoning(reasoning, orphan.reasoning) ?? ''
    }
    for (const block of blocks.values()) {
      const tail = block.extractor?.finish()
      if (tail) callbacks.onToolText?.(tail)
    }
    const result: ChatResult = { ...partial(), truncated: classifyFinishReason(stopReason) === 'length' }
    const failure = finishFailure(stopReason, result)
    if (failure) throw failure
    if (!sawStop && !stopReason) {
      throw new LlmCallError('interrupted', '上游连接中途断开，结果不完整（流结束时没有收到结束标记），这次不会保存：可以直接重试', { partial: result })
    }
    return result
  } catch (error) {
    throw attachPartial(error, partial)
  } finally {
    timer.dispose()
  }
}

export interface ModelInfo {
  id: string
  /** /models 返回的 context_length(若有) */
  contextWindow?: number
}

/** 获取当前 API 的可用模型列表 + 厂商返回的上下文窗口元数据 */
export async function fetchModelCatalog(cfgOverride?: LlmConfig | LlmProfile): Promise<ModelInfo[]> {
  const cfg = cfgOverride ?? getLlmConfig()
  const isAnthropic = cfg.protocol === 'anthropic'
  const base = isAnthropic ? cfg.baseUrl.replace(/\/v1$/i, '') : cfg.baseUrl
  const res = await fetch(isAnthropic ? '/api/anthropic/models' : '/api/models', {
    method: 'GET',
    headers: {
      'X-Api-Key': sanitizeApiKey(cfg.apiKey),
      'X-Api-Base': base,
    },
    signal: AbortSignal.timeout(30_000),
  }).catch((error: unknown) => {
    if (error instanceof Error && /timeout|aborted/i.test(error.name + ' ' + error.message)) {
      throw new LlmCallError('idle_timeout', '获取模型列表超时（30 秒没有响应）：检查接口地址，或稍后再试')
    }
    throw networkError(error, 'connect')
  })
  await ensureOk(res)
  const data = (await res.json()) as unknown
  const raw = Array.isArray(data)
    ? data
    : Array.isArray((data as { data?: unknown[] })?.data)
      ? (data as { data: unknown[] }).data
      : Array.isArray((data as { models?: unknown[] })?.models)
        ? (data as { models: unknown[] }).models
        : []
  const seen = new Set<string>()
  const out: ModelInfo[] = []
  for (const item of raw) {
    const id = String(typeof item === 'string' ? item : (item as { id?: string; name?: string })?.id ?? (item as { name?: string })?.name ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const contextWindow = Number((item as { context_length?: unknown; context_window?: unknown })?.context_length ?? (item as { context_window?: unknown })?.context_window)
    out.push({ id, ...(Number.isFinite(contextWindow) && contextWindow > 0 ? { contextWindow } : {}) })
  }
  return out
}

/** 兼容旧调用方:只返回模型 id */
export async function fetchModels(cfgOverride?: LlmConfig | LlmProfile): Promise<string[]> {
  return (await fetchModelCatalog(cfgOverride)).map((item) => item.id)
}

/**
 * 记录一次完整 LLM 请求上下文(调试用):发送给 AI 的全部 messages + 工具 + 模型 + 该次回复的思维链
 * 思维链(reasoning)能暴露 AI 的误解点,配合上下文精确定位问题
 * 浏览器:经 /api/log 写入 logs/prompts/latest.jsonl(新开局清空);
 * Node 测试:DEBUG_PROMPTS=1 时写 logs/prompts/debug.jsonl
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
      const dir = new URL('../../../logs/prompts/', import.meta.url)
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
      const dir = new URL('../../../logs/prompts/', import.meta.url)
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
  effectiveOpts: ChatOptions,
  actualMaxTokens: number | null,
): Promise<void> {
  void traceAppend({
    ts: new Date().toISOString(),
    runId: opts.runId ?? null,
    turn: opts.turn ?? null,
    turnId: opts.turnId ?? null,
    stage: opts.stage ?? 'unknown',
    promptId: opts.promptId ?? null,
    promptVersion: null,
    model,
    params: { temperature: effectiveOpts.temperature ?? null, maxTokens: actualMaxTokens },
    tools: tools.map((t) => t.function.name),
    toolSchemaVersions: [],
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

/** 调用 LLM(自动分派;浏览器里 OpenAI 兼容系与 Anthropic 都走流式,Node 直连测试走非流式) */
export async function chatCompletion(
  messages: LlmMessage[],
  tools: LlmTool[],
  opts: ChatOptions = {},
  callbacks: StreamCallbacks = {},
  /** 覆盖本地配置(设置面板「测试连接」用,避免先保存才能测) */
  cfgOverride?: LlmConfig,
): Promise<ChatResult> {
  if (testTransport) return testTransport(messages, tools, opts, callbacks)
  const routeStage = opts.routeStage ?? opts.stage
  const cfg = cfgOverride ?? getLlmConfig(routeStage, opts.llmSnapshot)
  const stageParams = getLlmStageParams(routeStage, opts.llmSnapshot)
  const startedAt = Date.now()
  // Node 测试模式可用 LLM_MODEL 环境变量覆盖模型(浏览器无此环境变量,不受影响)
  const model = g.process?.env?.LLM_MODEL || cfg.model || cfg.models?.[0]?.id || ''
  if (!model) throw new Error('未配置模型:请在「API」设置里填写或选择模型')
  // 参数优先级：调用方显式 > 阶段参数 > 模型条目上的参数 > 默认（温度：o / gpt-5 系列不发，其余 0.7；输出上限：不发）
  const modelParams = modelParamsOf(cfg, model)
  const effectiveOpts: ChatOptions = {
    ...opts,
    temperature: opts.temperature ?? stageParams.temperature ?? modelParams.temperature ?? defaultTemperatureFor(model),
    maxTokens: opts.maxTokens ?? stageParams.maxTokens ?? modelParams.maxTokens,
  }
  // 协议按「这次用的模型」判定，不看站点第一个模型
  const protocol = modelProtocolOf(cfg, model)
  const record = (result: ChatResult, maxTokens: number | undefined) => {
    if (opts.silent) return
    void recordPrompt(messages, tools, model, result.reasoning)
    void recordTrace(result, messages, tools, model, opts, startedAt, effectiveOpts, maxTokens ?? null)
  }

  // Node 直连模式(测试脚本):OpenAI 兼容协议非流式直连
  const nodeEndpoint = g.process?.env?.LLM_ENDPOINT
  if (nodeEndpoint) {
    const nodeKey = g.process?.env?.LLM_API_KEY ?? g.process?.env?.DEEPSEEK_API_KEY ?? ''
    const body = { ...buildOpenAiBody(messages, tools, effectiveOpts, model), model }
    const timer = createRequestTimer(opts.signal)
    try {
      const res = await fetch(nodeEndpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sanitizeApiKey(nodeKey)}`,
        },
        body: JSON.stringify(body),
        signal: timer.signal,
      }).catch((error: unknown) => timer.fail(error, 'connect'))
      timer.touch()
      const result = await handleResponse(res, false)
      record(result, effectiveOpts.maxTokens)
      return result
    } catch (e) {
      // 必须 await:Node 测试脚本的失败处理标准写法是 catch 后立刻 process.exit(1),
      // 不 await 的话这个异步写盘(内部 await import('node:fs'))永远完不成,
      // failed.jsonl 恰好丢掉最需要的那次失败上下文(实测 401 请求零落盘)。
      await dumpFailed(messages, tools, model, e)
      throw e
    } finally {
      timer.dispose()
    }
  }

  // 浏览器：Key 先清洗；还有全角 / 中文字符时直接说清楚，不让浏览器抛底层的请求头错误
  const apiKey = sanitizeApiKey(cfg.apiKey)
  const keyProblem = apiKeyIssue(apiKey)
  if (keyProblem) throw new LlmCallError('invalid_request', keyProblem)

  // 浏览器:Anthropic 协议(流式)。max_tokens 必填：显式配置 > 已学到的值 > 型号猜测；
  // 没有显式配置时，400 且明确是 max_tokens 超限就降一级重试（经验 #71），显式配置的值不擅自改，只提示
  if (protocol === 'anthropic') {
    const cacheKey = cfg.baseUrl + '|' + model
    const explicit = effectiveOpts.maxTokens
    let maxTokens = explicit ?? learnedAnthropicMaxTokens.get(cacheKey) ?? anthropicMaxTokensGuess(model)
    for (let attempt = 0; ; attempt++) {
      const body = { ...toAnthropic(messages, tools, { ...effectiveOpts, maxTokens }), model }
      try {
        const result = await chatStreamAnthropic(
          '/api/anthropic/messages',
          {
            'Content-Type': 'application/json',
            'X-Api-Key': apiKey,
            // Anthropic 代理会自动补 /v1:玩家填了 /v1 也不至于变成 /v1/v1/messages
            'X-Api-Base': cfg.baseUrl.replace(/\/v1$/i, ''),
          },
          body,
          callbacks,
          opts.signal,
        )
        if (explicit === undefined) learnedAnthropicMaxTokens.set(cacheKey, maxTokens)
        record(result, maxTokens)
        return result
      } catch (e) {
        const next = explicit === undefined && attempt < 4 ? nextAnthropicMaxTokens(e, maxTokens) : null
        if (next !== null) {
          maxTokens = next
          continue
        }
        void dumpFailed(messages, tools, model, e)
        throw e
      }
    }
  }

  // 浏览器:OpenAI 兼容协议 → 流式(Key/Base 经请求头传给本地代理)。
  // 请求带 stream_options.include_usage 拿 token 用量；端点不认这个参数（400）时去掉它重试一次并记住
  for (let attempt = 0; ; attempt++) {
    const includeUsage = !streamOptionsUnsupported.has(cfg.baseUrl)
    const body = {
      ...buildOpenAiBody(messages, tools, effectiveOpts, model),
      model,
      ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
    }
    try {
      const result = await chatStreamOpenAi(
        '/api/chat/completions',
        {
          'Content-Type': 'application/json',
          'X-Api-Key': apiKey,
          'X-Api-Base': cfg.baseUrl,
        },
        body,
        callbacks,
        opts.signal,
      )
      record(result, effectiveOpts.maxTokens)
      return result
    } catch (e) {
      if (includeUsage && attempt === 0 && rejectsStreamOptions(e)) {
        streamOptionsUnsupported.add(cfg.baseUrl)
        continue
      }
      void dumpFailed(messages, tools, model, e)
      throw e
    }
  }
}

/** 解析 JSON 参数(容错:解析失败或不是对象都给空对象,让引擎走结构化校验/修复,不能返回 null 等 falsy 值) */
function safeParse(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}
