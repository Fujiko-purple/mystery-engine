/**
 * 真实模型脚本（scripts/game-live-*.ts）共用的连接配置。
 *
 * 只从环境变量或调用方显式指定的本地文件读取，不内置任何个人路径或密钥。
 * - API Key：优先 LLM_API_KEY；也兼容 V4_KEY_FILE / LLM_KEY_FILE 指向
 *   { "keys": [{ "secret": "...", "enabled": true }] } 格式的 JSON。
 * - 端点：LLM_ENDPOINT（兼容 V4_LLM_ENDPOINT）；默认本地开发网关。
 * - 模型：LLM_MODEL（兼容 V4_LLM_MODEL）；默认本地开发网关的模型别名。
 * - 浏览器 fixture 用的 baseUrl：LLM_BASE_URL（兼容 V4_LLM_BASE），否则由端点去掉 /chat/completions 推导。
 */
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

export interface LiveModelConfig {
  apiKey: string
  endpoint: string
  baseUrl: string
  model: string
  keySource: string
  endpointHost: string
}

const DEFAULT_ENDPOINT = 'http://127.0.0.1:7863/v1/chat/completions'
const DEFAULT_MODEL = 'cn:deepseek-v4.1-flash'

function readKeyFile(file: string): string {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    throw new Error('LIVE_KEY_FILE_UNREADABLE: ' + file)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('LIVE_KEY_FILE_INVALID_JSON: ' + file)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('LIVE_KEY_FILE_INVALID_SHAPE: ' + file)
  }
  const keys = (parsed as { keys?: unknown }).keys
  if (!Array.isArray(keys)) throw new Error('LIVE_KEY_FILE_MISSING_KEYS_ARRAY: ' + file)
  for (const item of keys) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const secret = typeof record.secret === 'string' ? record.secret.trim() : ''
    if (record.enabled === true && secret) return secret
  }
  throw new Error('LIVE_KEY_FILE_NO_ENABLED_SECRET: ' + file)
}

export function loadLiveModelConfig(env: NodeJS.ProcessEnv = process.env): LiveModelConfig {
  let apiKey = (env.LLM_API_KEY ?? '').trim()
  let keySource = apiKey ? 'LLM_API_KEY' : ''
  if (!apiKey) {
    const file = (env.V4_KEY_FILE ?? env.LLM_KEY_FILE ?? '').trim()
    if (!file) {
      throw new Error('LIVE_LLM_KEY_MISSING: 请设置 LLM_API_KEY，或设置 V4_KEY_FILE 指向本地 keys JSON 文件')
    }
    apiKey = readKeyFile(file)
    keySource = basename(file)
  }
  const endpoint = (env.LLM_ENDPOINT ?? env.V4_LLM_ENDPOINT ?? DEFAULT_ENDPOINT).trim()
  const model = (env.LLM_MODEL ?? env.V4_LLM_MODEL ?? DEFAULT_MODEL).trim()
  if (!endpoint) throw new Error('LIVE_LLM_ENDPOINT_EMPTY: LLM_ENDPOINT 不能为空')
  if (!model) throw new Error('LIVE_LLM_MODEL_EMPTY: LLM_MODEL 不能为空')
  const baseUrl = (env.LLM_BASE_URL ?? env.V4_LLM_BASE ?? endpoint.replace(/\/chat\/completions\/?$/, '')).trim()
  let endpointHost = 'invalid-endpoint'
  try {
    endpointHost = new URL(endpoint).host
  } catch {
    // 报告只记录 host；URL 非法时保留 invalid-endpoint，避免把可能带凭据的地址写进日志。
  }
  return { apiKey, endpoint, baseUrl, model, keySource, endpointHost }
}

/** 把配置写回 process.env，供 runtime/llm-http.ts 的 Node 直连模式使用。 */
export function applyLiveModelConfig(config: LiveModelConfig): void {
  process.env.LLM_ENDPOINT = config.endpoint
  process.env.LLM_MODEL = config.model
  process.env.LLM_API_KEY = config.apiKey
}
