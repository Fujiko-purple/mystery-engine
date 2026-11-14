/**
 * LLM 接入配置:支持多套「模型接入」档案(不同厂商/中转随意切换)。
 * 每套档案 = 名称 + 地址 + Key + 模型;协议按地址/模型自动识别。
 * 引擎只读取「当前启用」的那一套;档案列表存 localStorage。
 */

export type LlmProtocol = 'openai' | 'anthropic'

/** 一套模型接入配置 */
export interface LlmProfile {
  /** 稳定 id(本地生成,用于列表增删改) */
  id: string
  /** 显示名(如 DeepSeek / 智谱 / 公司中转) */
  name: string
  /** API 基础地址:OpenAI 兼容填到 /v1 为止;Anthropic 填域名 */
  baseUrl: string
  /** API Key(留空 = 回退本地 .env 的默认 Key,仅 OpenAI 兼容路径可用) */
  apiKey: string
  /** 当前使用的模型 */
  model: string
  /** 该接入已启用的模型列表(「选择模型」里勾选的;至少包含 model) */
  models: string[]
  /** 接口协议(由 detectProtocol 自动识别) */
  protocol: LlmProtocol
}

/** 引擎读取的当前配置(= 当前启用的档案) */
export type LlmConfig = LlmProfile

/** 全部档案 + 当前启用项 */
export interface LlmProfilesState {
  activeId: string
  profiles: LlmProfile[]
}

const STORAGE_KEY = 'mystery-llm-profiles'
/** 旧版单配置键:首次读取时自动迁移成一条档案 */
const LEGACY_KEY = 'mystery-llm-config'

/** 按地址/模型识别协议:Claude 走 Anthropic 原生协议,其余一律 OpenAI 兼容 */
export function detectProtocol(baseUrl: string, model: string): LlmProtocol {
  const url = String(baseUrl ?? '')
  const m = String(model ?? '').trim()
  return /anthropic/i.test(url) || /^claude/i.test(m) ? 'anthropic' : 'openai'
}

/**
 * 地址归一化(容错玩家直接粘贴各种形态的 URL):
 * - 自动补 https://
 * - 去掉末尾斜杠
 * - 粘贴完整端点(.../chat/completions、.../messages、.../completions)时剥回 base
 */
export function normalizeBaseUrl(input: string): string {
  let url = String(input ?? '').trim()
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  url = url.replace(/\/+$/, '')
  url = url.replace(/\/(chat\/completions|messages|completions)$/i, '')
  return url
}

/** 从地址取一个默认显示名(用户没填名称时):只取域名,不绑定任何厂商 */
function hostName(baseUrl: string): string {
  try {
    return new URL(normalizeBaseUrl(baseUrl)).hostname.replace(/^www\./i, '') || '自定义'
  } catch {
    return '自定义'
  }
}

/** 生成稳定 id */
function newId(): string {
  return `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/** 完整归一化一套配置:地址/名称/模型列表/协议 */
export function normalizeLlmProfile(profile: LlmProfile): LlmProfile {
  const baseUrl = normalizeBaseUrl(profile.baseUrl)
  const rawList = Array.isArray(profile.models) ? profile.models : []
  const list = [...new Set([...rawList, profile.model].map((m) => String(m ?? '').trim()).filter(Boolean))]
  // model 必须落在 models 里:旧数据没有 models 时用 model 补一条
  const model = String(profile.model ?? '').trim() || list[0] || ''
  const models = model && !list.includes(model) ? [model, ...list] : list
  return {
    id: String(profile.id ?? '').trim() || newId(),
    name: String(profile.name ?? '').trim() || hostName(baseUrl),
    baseUrl,
    apiKey: String(profile.apiKey ?? ''),
    model,
    models,
    protocol: detectProtocol(baseUrl, model),
  }
}

/** 新建一套配置(用于「添加模型提供商」):不预填任何厂商/地址/模型 */
export function createLlmProfile(partial: Partial<LlmProfile> = {}): LlmProfile {
  return { id: newId(), name: '', baseUrl: '', apiKey: '', model: '', models: [], protocol: 'openai', ...partial }
}

/** 完全没有配置时给引擎的占位(chatCompletion 会直接抛「未配置模型」) */
const EMPTY_PROFILE: LlmProfile = { id: '', name: '', baseUrl: '', apiKey: '', model: '', models: [], protocol: 'openai' }

/** 读取本地字符串(Node 测试环境无 localStorage 时返回 null) */
function readLocal(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

/** 读取全部配置;首次使用/旧版单配置时自动迁移成档案列表 */
export function loadLlmProfiles(): LlmProfilesState {
  const raw = readLocal(STORAGE_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<LlmProfilesState>
      const profiles = (Array.isArray(parsed.profiles) ? parsed.profiles : [])
        .map((p) => normalizeLlmProfile(p as LlmProfile))
        .filter((p) => !!p.baseUrl && !!p.model)
      if (profiles.length > 0) {
        const activeId = profiles.some((p) => p.id === parsed.activeId) ? String(parsed.activeId) : profiles[0].id
        return { activeId, profiles }
      }
    } catch {
      /* 配置损坏:走迁移/默认 */
    }
  }

  // 旧版单配置({provider,baseUrl,apiKey,model})→ 一条档案
  const legacy = readLocal(LEGACY_KEY)
  if (legacy) {
    try {
      const old = JSON.parse(legacy) as {
        baseUrl?: string
        apiKey?: string
        model?: string
        provider?: string
        protocol?: string
      }
      const migrated = normalizeLlmProfile({
        id: newId(),
        name: hostName(old.baseUrl ?? ''),
        baseUrl: old.baseUrl ?? '',
        apiKey: old.apiKey ?? '',
        model: old.model ?? '',
        models: old.model ? [old.model] : [],
        protocol: old.provider === 'anthropic' || old.protocol === 'anthropic' ? 'anthropic' : 'openai',
      })
      const state: LlmProfilesState = { activeId: migrated.id, profiles: [migrated] }
      saveLlmProfiles(state)
      try {
        localStorage.removeItem(LEGACY_KEY)
      } catch {
        /* 忽略 */
      }
      return state
    } catch {
      /* 旧配置损坏:用默认 */
    }
  }
  return { activeId: '', profiles: [] }
}

/** 通知 UI(顶部模型切换器)配置有更新;Node 环境无 window,忽略 */
function notifyProfilesChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('llm-profiles-changed'))
  } catch {
    /* 忽略 */
  }
}

/** 保存全部配置(自动归一化 id/协议) */
export function saveLlmProfiles(state: LlmProfilesState): void {
  try {
    const profiles = state.profiles.map((p) => normalizeLlmProfile(p))
    const activeId = profiles.some((p) => p.id === state.activeId) ? state.activeId : profiles[0]?.id ?? ''
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ activeId, profiles }))
    notifyProfilesChanged()
  } catch {
    /* 存储不可用时静默失败 */
  }
}

/** 引擎读取当前启用的档案 */
export function getLlmConfig(): LlmConfig {
  const state = loadLlmProfiles()
  return state.profiles.find((p) => p.id === state.activeId) ?? state.profiles[0] ?? EMPTY_PROFILE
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
  if (!res.ok) throw new Error(`保存失败 (${res.status}):${await res.text()}`)
}
