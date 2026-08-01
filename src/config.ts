/**
 * LLM 接入配置:前端可实时切换的 API 提供商
 * 配置存 localStorage,每次请求时读取(改完即时生效,无需重启)。
 * 支持 OpenAI 兼容系(DeepSeek/GPT/Kimi/智谱/通义)与 Anthropic 系(Claude)。
 */

export interface LlmConfig {
  /** 提供商 id */
  provider: string
  /** 模型名 */
  model: string
  /** API Key(可为空,空时由本地代理用 .env 的默认 Key 兜底) */
  apiKey: string
  /** API 基础地址 */
  baseUrl: string
}

/** 内置提供商预设 */
export const PROVIDERS: Array<{ id: string; name: string; baseUrl: string; model: string; note: string }> = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-flash', note: 'OpenAI 兼容协议' },
  { id: 'openai', name: 'OpenAI (GPT)', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', note: '需海外网络' },
  { id: 'kimi', name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', note: 'OpenAI 兼容协议' },
  { id: 'zhipu', name: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', note: 'OpenAI 兼容协议' },
  { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus', note: 'OpenAI 兼容协议' },
  { id: 'anthropic', name: 'Claude (Anthropic)', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5', note: 'Anthropic 协议(需海外网络)' },
]

/** 默认配置:DeepSeek(与本地 .env 配合,Key 可为空走代理兜底) */
export const DEFAULT_CONFIG: LlmConfig = {
  provider: 'deepseek',
  model: 'deepseek-v4-flash',
  apiKey: '',
  baseUrl: 'https://api.deepseek.com',
}

const STORAGE_KEY = 'mystery-llm-config'

/** 读取本地配置(带保护:Node 测试环境无 localStorage) */
function readLocal(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
  } catch {
    return null
  }
}

/** 获取当前 LLM 配置 */
export function getLlmConfig(): LlmConfig {
  const raw = readLocal()
  if (raw) {
    try {
      return { ...DEFAULT_CONFIG, ...JSON.parse(raw) }
    } catch {
      /* 配置损坏时回退默认 */
    }
  }
  return { ...DEFAULT_CONFIG }
}

/** 保存 LLM 配置 */
export function saveLlmConfig(cfg: LlmConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg))
  } catch {
    /* 存储不可用时静默失败 */
  }
}

/* ---------------- 游戏规则文件读写(前端编辑器) ---------------- */

/** 读取 config/system-prompt.md(经本地 dev server) */
export async function loadPromptFile(): Promise<string> {
  const res = await fetch('/api/config/system-prompt')
  if (!res.ok) throw new Error(`读取失败 (${res.status})`)
  return await res.text()
}

/** 保存到 config/system-prompt.md(写入本地文件,下一回合即生效) */
export async function savePromptFile(content: string): Promise<void> {
  const res = await fetch('/api/config/system-prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: content,
  })
  if (!res.ok) throw new Error(`保存失败 (${res.status}): ${await res.text()}`)
}
