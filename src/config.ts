/**
 * LLM 接入配置:支持多套「模型接入」档案(不同厂商/中转随意切换)。
 * 每套档案 = 名称 + 地址 + Key + 模型目录;模型目录可增删、改名、排序。
 * 游玩时在顶部模型切换器里选具体的「档案 + 模型」,不在档案里写死当前模型。
 */

import type { StageId } from './game/domain/stage-meta'
import { readRaw, removeRaw, writeRaw } from './game/runtime/browser-storage'

export type LlmProtocol = 'openai' | 'anthropic'

/** 模型目录里的一项:发给 API 的 id + 可选的显示名 */
export interface LlmModel {
  /** 模型 id(真正发给 API 的 model 字段) */
  id: string
  /** 显示名(可改名;留空则显示 id) */
  label?: string
  /** 模型上下文窗口(来自 /models 的 context_length;缺省时 UI 只显示估算 tokens) */
  contextWindow?: number
  /** 临时停用：不出现在模型选择器与模型路由里；缺省/true = 启用。 */
  enabled?: boolean
  /**
   * 这个模型走哪种协议（可选）。缺省时按模型自动识别：地址含 anthropic 或模型 id 以 claude 开头走
   * Anthropic，其余 OpenAI 兼容。中转把 Claude 包成 OpenAI 格式时，在这里改成 openai。
   */
  protocol?: LlmProtocol
  /** 采样温度（可选）。缺省时：o 系列 / gpt-5 系列不发送，其余 0.7。 */
  temperature?: number
  /**
   * 输出上限 max_tokens（可选）。缺省时 OpenAI 兼容协议不发送（用服务商默认值），
   * Anthropic 协议必须发送，取该型号允许的最大值（未知型号先试 64000，超限时按报错自动降级）。
   */
  maxTokens?: number
}

/** 一套模型接入配置 */
export interface LlmProfile {
  /** 稳定 id(本地生成,用于列表增删改) */
  id: string
  /** 显示名(如 猫站 / 公司中转) */
  name: string
  /** API 基础地址:OpenAI 兼容填到 /v1 为止;Anthropic 填域名 */
  baseUrl: string
  /** API Key(玩家在 UI 配置;留空 = 默认端点回退本机环境变量,交付版不预置) */
  apiKey: string
  /** 该配置的模型目录(顺序即展示顺序) */
  models: LlmModel[]
  /**
   * 站点级协议：只用于「获取可用模型」走哪个列表接口（地址含 anthropic，或目录里全是 Anthropic 模型时为 anthropic）。
   * 真正发请求时按「当前选中的模型」判定，见 modelProtocolOf。
   */
  protocol: LlmProtocol
  /** 临时停用整个站点：不出现在模型选择与路由里；缺省/true = 启用。 */
  enabled?: boolean
}

/** 某个阶段/角色使用的模型选择 */
export interface LlmModelChoice {
  profileId: string
  model: string
}

/** 治理中心:全局/角色/阶段模型路由(stage > role > selection) */
export interface LlmStageParams {
  temperature?: number
  maxTokens?: number
}

export interface LlmRouting {
  roles: Record<string, LlmModelChoice>
  stages: Record<string, LlmModelChoice>
  params: Record<string, LlmStageParams>
}

/** 引擎读取的当前配置:档案 + 游玩时选中的模型 */
export type LlmConfig = LlmProfile & { model: string }

/** 游玩时选中的「档案 + 模型」 */
export interface LlmSelection {
  profileId: string
  model: string
}

/** 全部档案 + 当前选择(选择可以为空:还没开始游玩/还没选模型) */
export interface LlmProfilesState {
  profiles: LlmProfile[]
  selection: LlmSelection | null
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

/** 某个模型实际走的协议：模型条目上显式设置的优先，否则按地址 + 模型 id 自动识别。 */
export function modelProtocolOf(profile: { baseUrl: string; models?: LlmModel[] }, modelId: string): LlmProtocol {
  const entry = profile.models?.find((item) => item.id === modelId)
  if (entry?.protocol === 'anthropic' || entry?.protocol === 'openai') return entry.protocol
  return detectProtocol(profile.baseUrl, modelId)
}

/** 某个模型条目上配置的生成参数（没配就是空对象）。 */
export function modelParamsOf(profile: { models?: LlmModel[] }, modelId: string): LlmStageParams {
  const entry = profile.models?.find((item) => item.id === modelId)
  if (!entry) return {}
  return {
    ...(entry.temperature !== undefined ? { temperature: entry.temperature } : {}),
    ...(entry.maxTokens !== undefined ? { maxTokens: entry.maxTokens } : {}),
  }
}

/** 站点级协议（只决定「获取可用模型」用哪个接口）：地址含 anthropic，或目录里每个模型都走 Anthropic。 */
function profileProtocolOf(baseUrl: string, models: LlmModel[]): LlmProtocol {
  if (/anthropic/i.test(baseUrl)) return 'anthropic'
  if (models.length === 0) return 'openai'
  return models.every((model) => modelProtocolOf({ baseUrl, models }, model.id) === 'anthropic') ? 'anthropic' : 'openai'
}

/** 温度：0..2 之间的数字才算配置了，否则视为没配。 */
export function cleanModelTemperature(value: unknown): number | undefined {
  if (value === '' || value === null || value === undefined) return undefined
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0 || n > 2) return undefined
  return Math.round(n * 100) / 100
}

/** 输出上限：正整数才算配置了，否则视为没配（不替玩家设任何上限）。 */
export function cleanModelMaxTokens(value: unknown): number | undefined {
  if (value === '' || value === null || value === undefined) return undefined
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n < 1) return undefined
  return n
}

/** 本机 / 局域网地址：不写协议时补 http://（Ollama、LM Studio、vLLM 默认都没有 TLS）。 */
const LOCAL_HOST_PREFIX = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|[\w-]+\.local|host\.docker\.internal)(?::\d+)?(?:[/?#]|$)/i

/**
 * 地址归一化(容错玩家直接粘贴各种形态的 URL):
 * - 没写协议时自动补：本机 / 局域网地址补 http://，其余补 https://
 * - 去掉末尾斜杠
 * - 粘贴完整端点(.../chat/completions、.../messages、.../completions)时剥回 base
 */
export function normalizeBaseUrl(input: string): string {
  let url = String(input ?? '').trim()
  if (!url) return ''
  if (!/^https?:\/\//i.test(url)) url = (LOCAL_HOST_PREFIX.test(url) ? 'http://' : 'https://') + url
  url = url.replace(/\/+$/, '')
  url = url.replace(/\/(chat\/completions|messages|completions)$/i, '')
  return url
}

/** 零宽字符 / 软连字符：从聊天软件、网页复制 Key 时常被带进来，肉眼看不见。 */
const INVISIBLE_CHARS = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g

/**
 * Key 清洗：去掉首尾空白、换行、零宽字符和所有空格（Key 本身不含空格），再剥掉开头的「Bearer 」。
 * 全角 / 中文字符没法替玩家猜回去，留给 apiKeyIssue 提示。
 */
export function sanitizeApiKey(raw: unknown): string {
  let key = String(raw ?? '').replace(INVISIBLE_CHARS, '').trim()
  key = key.replace(/^bearer\s+/i, '')
  return key.replace(/\s+/g, '')
}

/** Key 里还有非 ASCII 字符时给一句人话（浏览器发请求头会直接报底层错误）；没问题返回 null。 */
export function apiKeyIssue(raw: unknown): string | null {
  const key = sanitizeApiKey(raw)
  const bad = [...new Set([...key].filter((ch) => {
    const code = ch.codePointAt(0) ?? 0
    return code < 0x21 || code > 0x7e
  }))]
  if (bad.length === 0) return null
  return 'Key 里有全角或中文字符（' + bad.slice(0, 3).join(' ') + '），多半是复制时带进来的：请到服务商后台重新复制一次'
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

/** 兼容旧数据:models 可能是 string[],model 可能是旧版的「当前模型」字段 */
type StoredProfile = Omit<Partial<LlmProfile>, 'models'> & {
  models?: Array<LlmModel | string>
  /** 旧版字段:档案自带的当前模型 */
  model?: string
}

/** 完整归一化一套配置:地址/名称/模型目录/协议 */
export function normalizeLlmProfile(profile: StoredProfile): LlmProfile {
  const baseUrl = normalizeBaseUrl(profile.baseUrl ?? '')
  const models: LlmModel[] = []
  const seen = new Set<string>()
  for (const item of Array.isArray(profile.models) ? profile.models : []) {
    const id = String(typeof item === 'string' ? item : item?.id ?? '').trim()
    const label = String(typeof item === 'string' ? '' : item?.label ?? '').trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    const contextWindow = typeof item === 'object' && Number.isFinite(Number((item as { contextWindow?: number }).contextWindow)) && Number((item as { contextWindow?: number }).contextWindow) > 0
      ? Number((item as { contextWindow?: number }).contextWindow)
      : undefined
    const enabled = typeof item === 'object' && (item as { enabled?: boolean }).enabled === false ? false : undefined
    const extra: Partial<LlmModel> = typeof item === 'object' && item ? item : {}
    const protocol = extra.protocol === 'anthropic' || extra.protocol === 'openai' ? extra.protocol : undefined
    const temperature = cleanModelTemperature(extra.temperature)
    const maxTokens = cleanModelMaxTokens(extra.maxTokens)
    models.push({
      id,
      ...(label ? { label } : {}),
      ...(contextWindow ? { contextWindow } : {}),
      ...(enabled === false ? { enabled: false } : {}),
      ...(protocol ? { protocol } : {}),
      ...(temperature !== undefined ? { temperature } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
    })
  }
  // 旧版档案只有一个 model 字段:补进模型目录
  const legacyModel = String(profile.model ?? '').trim()
  if (legacyModel && !seen.has(legacyModel)) {
    models.push({ id: legacyModel })
    seen.add(legacyModel)
  }
  return {
    id: String(profile.id ?? '').trim() || newId(),
    name: String(profile.name ?? '').trim() || hostName(baseUrl),
    baseUrl,
    apiKey: sanitizeApiKey(profile.apiKey),
    models,
    protocol: profileProtocolOf(baseUrl, models),
    ...(profile.enabled === false ? { enabled: false } : {}),
  }
}

/** 新建一套配置(用于「添加模型提供商」):不预填任何厂商/地址/模型 */
export function createLlmProfile(partial: Partial<LlmProfile> = {}): LlmProfile {
  return { id: newId(), name: '', baseUrl: '', apiKey: '', models: [], protocol: 'openai', ...partial }
}

/** 完全没有配置时给引擎的占位(chatCompletion 会直接抛「未配置模型」) */
const EMPTY_PROFILE: LlmProfile = { id: '', name: '', baseUrl: '', apiKey: '', models: [], protocol: 'openai' }

/** 读取全部配置;首次使用/旧版单配置时自动迁移 */
export function loadLlmProfiles(): LlmProfilesState {
  const raw = readRaw(STORAGE_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as {
        profiles?: StoredProfile[]
        selection?: LlmSelection | null
        /** 旧版字段:当前启用的档案 id */
        activeId?: string
      }
      const rawProfiles = Array.isArray(parsed.profiles) ? parsed.profiles : []
      const profiles = rawProfiles.map((p) => normalizeLlmProfile(p)).filter((p) => !!p.baseUrl)
      if (profiles.length > 0) {
        let selection: LlmSelection | null = null
        if (parsed.selection && profiles.some((p) => p.id === parsed.selection?.profileId)) {
          selection = { profileId: parsed.selection.profileId, model: String(parsed.selection.model ?? '') }
        } else if (parsed.activeId) {
          // 旧版:activeId + profile.model → selection
          const rawActive = rawProfiles.find((p) => p.id === parsed.activeId)
          const active = profiles.find((p) => p.id === parsed.activeId)
          const model = String(rawActive?.model ?? '') || active?.models[0]?.id || ''
          if (active && model) selection = { profileId: active.id, model }
        }
        // 选中的模型必须仍在该档案的模型目录里且处于启用状态；否则回退到第一个启用模型
        const selectedProfile = profiles.find((p) => p.id === selection?.profileId)
        if (selection && selectedProfile && isProfileEnabled(selectedProfile)) {
          const selectedModel = selectedProfile.models.find((m) => m.id === selection?.model)
          if (!selectedModel || !isModelEnabled(selectedModel)) selection = firstEnabledSelection(profiles, selectedProfile.id)
        } else if (selection) {
          selection = firstEnabledSelection(profiles)
        }
        return { profiles, selection }
      }
    } catch {
      /* 配置损坏:走迁移/空状态 */
    }
  }

  // 旧版单配置({provider,baseUrl,apiKey,model})→ 一条档案 + 选中该模型
  const legacy = readRaw(LEGACY_KEY)
  if (legacy) {
    try {
      const old = JSON.parse(legacy) as {
        baseUrl?: string
        apiKey?: string
        model?: string
        provider?: string
        protocol?: string
      }
      const legacyAnthropic = old.provider === 'anthropic' || old.protocol === 'anthropic'
      const migrated = normalizeLlmProfile({
        id: newId(),
        name: hostName(old.baseUrl ?? ''),
        baseUrl: old.baseUrl ?? '',
        apiKey: old.apiKey ?? '',
        // 旧版协议是档案上的显式选择：迁移成该模型条目上的显式协议，不被自动识别覆盖
        models: old.model ? [{ id: old.model, ...(legacyAnthropic ? { protocol: 'anthropic' as const } : {}) }] : [],
        protocol: legacyAnthropic ? 'anthropic' : 'openai',
      })
      const state: LlmProfilesState = {
        profiles: [migrated],
        selection: migrated.models[0] ? { profileId: migrated.id, model: migrated.models[0].id } : null,
      }
      saveLlmProfiles(state)
      try {
        removeRaw(LEGACY_KEY)
      } catch {
        /* 忽略 */
      }
      return state
    } catch {
      /* 旧配置损坏:用空状态 */
    }
  }
  return { profiles: [], selection: null }
}

/** 通知 UI(顶部模型切换器)配置有更新;Node 环境无 window,忽略 */
function notifyProfilesChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('llm-profiles-changed'))
  } catch {
    /* 忽略 */
  }
}

/** 保存全部配置(自动归一化 id/模型目录/协议;无效的 selection 自动清空) */
export function saveLlmProfiles(state: LlmProfilesState): void {
  try {
    const profiles = state.profiles.map((p) => normalizeLlmProfile(p)).filter((p) => !!p.baseUrl)
    let selection = state.selection
    if (selection) {
      const profile = profiles.find((p) => p.id === selection?.profileId)
      const model = profile?.models.find((m) => m.id === selection?.model)
      if (!profile || !isProfileEnabled(profile) || !model || !isModelEnabled(model)) {
        selection = firstEnabledSelection(profiles, selection.profileId)
      }
    }
    writeRaw(STORAGE_KEY, JSON.stringify({ profiles, selection }))
    notifyProfilesChanged()
  } catch {
    /* 存储不可用时静默失败 */
  }
}

/** 游玩时选择「档案 + 模型」;下一回合的请求生效 */
export function selectLlmModel(profileId: string, model: string): void {
  const state = loadLlmProfiles()
  const profile = state.profiles.find((item) => item.id === profileId)
  if (!profile || !isProfileEnabled(profile)) return
  const target = profile.models.find((item) => item.id === model)
  if (!target || !isModelEnabled(target)) return
  saveLlmProfiles({ ...state, selection: { profileId, model } })
}

/** 模型是否启用（缺省视为启用）。 */
export function isModelEnabled(model: LlmModel): boolean {
  return model.enabled !== false
}

/** 整个模型站点是否启用（缺省视为启用）。 */
export function isProfileEnabled(profile: LlmProfile): boolean {
  return profile.enabled !== false
}

/** 选一个可用的「站点 + 模型」：优先同站点第一个启用模型，否则第一个启用站点。 */
function firstEnabledSelection(profiles: LlmProfile[], preferredProfileId = ''): LlmSelection | null {
  const preferred = profiles.find((profile) => profile.id === preferredProfileId && isProfileEnabled(profile))
  const preferredModel = preferred?.models.find((model) => isModelEnabled(model))
  if (preferred && preferredModel) return { profileId: preferred.id, model: preferredModel.id }
  for (const profile of profiles) {
    if (!isProfileEnabled(profile)) continue
    const model = profile.models.find((item) => isModelEnabled(item))
    if (model) return { profileId: profile.id, model: model.id }
  }
  return null
}

/** 临时启用/停用一个模型；停用当前选中模型时自动回退到同配置第一个启用模型。 */
export function setLlmModelEnabled(profileId: string, modelId: string, enabled: boolean): LlmProfilesState {
  const state = loadLlmProfiles()
  const profiles = state.profiles.map((profile) => {
    if (profile.id !== profileId) return profile
    return {
      ...profile,
      models: profile.models.map((model) => {
        if (model.id !== modelId) return model
        const next: LlmModel = { ...model }
        if (enabled) delete next.enabled
        else next.enabled = false
        return next
      }),
    }
  })
  saveLlmProfiles({ profiles, selection: state.selection })
  return loadLlmProfiles()
}

/** 临时启用/停用一个站点；停用当前站点时自动回退到其它启用站点。 */
export function setLlmProfileEnabled(profileId: string, enabled: boolean): LlmProfilesState {
  const state = loadLlmProfiles()
  const profiles = state.profiles.map((profile) => {
    if (profile.id !== profileId) return profile
    const next: LlmProfile = { ...profile }
    if (enabled) delete next.enabled
    else next.enabled = false
    return next
  })
  saveLlmProfiles({ profiles, selection: state.selection })
  return loadLlmProfiles()
}

const ROUTING_KEY = 'mystery-llm-routing'

/** 历史配置里可能出现的非状态机键，保留兼容，避免旧路由配置直接失效。 */
type RoutingStage = StageId | 'image' | 'clue_graph'

/** 阶段 → 默认角色(用于角色级模型路由) */
const STAGE_ROLE: Partial<Record<RoutingStage, string>> = {
  scene_generate: 'director',
  truth_generate: 'director',
  truth_revise: 'director',
  truth_review: 'reviewer',
  opening: 'narrator',
  turn: 'narrator',
  accusation_rebound: 'narrator',
  reasoning: 'narrator',
  accuse: 'judge',
  image: 'image',
  clue_graph: 'director',
}

/** 只认注册过的阶段键：未知 stage 一律回退到默认模型，不让配置里拼错的键悄悄生效。 */
function stageRoleOf(stage: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(STAGE_ROLE, stage) ? STAGE_ROLE[stage as RoutingStage] : undefined
}

/** 读取模型路由(没有配置时返回空表) */
export function loadLlmRouting(): LlmRouting {
  try {
    const raw = readRaw(ROUTING_KEY)
    if (!raw) return { roles: {}, stages: {}, params: {} }
    const parsed = JSON.parse(raw) as Partial<LlmRouting>
    return { roles: parsed.roles ?? {}, stages: parsed.stages ?? {}, params: parsed.params ?? {} }
  } catch {
    return { roles: {}, stages: {}, params: {} }
  }
}

/** 保存模型路由（阶段/角色/参数）；阶段优先级高于角色，角色高于顶部选择。 */
export function saveLlmRouting(routing: LlmRouting): void {
  try {
    const clean: LlmRouting = {
      roles: routing.roles ?? {},
      stages: routing.stages ?? {},
      params: routing.params ?? {},
    }
    writeRaw(ROUTING_KEY, JSON.stringify(clean))
    try {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('llm-routing-changed'))
    } catch {
      /* 忽略 UI 通知失败 */
    }
  } catch {
    /* 存储不可用时静默失败 */
  }
}

/**
 * 一次操作开始时拍下的模型配置（档案 + 路由）。
 * 同一次操作里的后续调用（真相 → 审查 → 开场、行动 → 状态补全 → 格式修复）和后台分支都用这份，
 * 中途在顶部 / API 面板换模型只影响之后新发起的操作。
 */
export interface LlmSnapshot {
  profiles: LlmProfilesState
  routing: LlmRouting
}

export function captureLlmSnapshot(): LlmSnapshot {
  return { profiles: loadLlmProfiles(), routing: loadLlmRouting() }
}

/** 一条路由选择现在还能不能用（站点、模型都在且都启用）。 */
export function isLlmChoiceUsable(profiles: LlmProfile[], choice: LlmModelChoice | null | undefined): boolean {
  if (!choice) return false
  const profile = profiles.find((item) => item.id === choice.profileId)
  return !!profile && isProfileEnabled(profile) && profile.models.some((model) => model.id === choice.model && isModelEnabled(model))
}

/** 站点里第一个启用的模型 id（没有就是空串）；路由页选站点时自动填它。 */
export function firstEnabledModelId(profile: LlmProfile | undefined): string {
  return profile?.models.find((model) => isModelEnabled(model))?.id ?? ''
}

/**
 * 「获取可用模型 → 应用」的合并规则：
 * - 目录原有的模型保持原顺序；只有「出现在拉到的列表里、且被取消勾选」的才删除；
 *   列表里没有的（手动添加的、列表不全、拉取失败）一律保留；
 * - 新勾选的追加到末尾（按列表顺序），显示名 / 停用 / 参数这些本地设置原样保留。
 */
export function mergePickedModels(
  existing: readonly LlmModel[],
  selected: readonly string[],
  listed: ReadonlyArray<{ id: string; contextWindow?: number }>,
): LlmModel[] {
  const listedById = new Map(listed.map((item) => [item.id, item]))
  const picked = new Set(selected)
  const out: LlmModel[] = []
  const seen = new Set<string>()
  for (const model of existing) {
    const id = model.id.trim()
    if (!id || seen.has(id)) continue
    const info = listedById.get(id)
    if (info && !picked.has(id)) continue
    seen.add(id)
    out.push(info?.contextWindow && !model.contextWindow ? { ...model, id, contextWindow: info.contextWindow } : { ...model, id })
  }
  for (const item of listed) {
    if (!picked.has(item.id) || seen.has(item.id)) continue
    seen.add(item.id)
    out.push({ id: item.id, ...(item.contextWindow ? { contextWindow: item.contextWindow } : {}) })
  }
  return out
}

/** 解析实际生效选择:stage > role > 顶部当前选择（传 snapshot 时用操作开始时拍下的配置） */
export function resolveLlmChoice(stage?: string, snapshot?: LlmSnapshot): LlmModelChoice | null {
  const state = snapshot?.profiles ?? loadLlmProfiles()
  const routing = snapshot?.routing ?? loadLlmRouting()
  const role = stage ? stageRoleOf(stage) : undefined
  // 逐级回退:阶段失效不会卡死整条路由;stage → role → 顶部 selection
  const candidates: Array<LlmModelChoice | null | undefined> = [
    stage ? routing.stages[stage] : undefined,
    role ? routing.roles[role] : undefined,
    state.selection,
  ]
  for (const choice of candidates) {
    if (!choice) continue
    const profile = state.profiles.find((p) => p.id === choice.profileId)
    if (profile && isProfileEnabled(profile) && profile.models.some((m) => m.id === choice.model && isModelEnabled(m))) {
      return { profileId: choice.profileId, model: choice.model }
    }
  }
  return null
}

/** 一次阶段级路由解析的完整结果（开局核验面板用；只读，不改配置）。 */
export type LlmRouteSource = 'stage' | 'role' | 'selection' | 'none'

export interface LlmStageRoute {
  stage: string
  /** 阶段默认角色（没有映射时为 null）。 */
  role: string | null
  /** 实际生效来源：stage > role > 顶部选择；都没有可用项时 none。 */
  source: LlmRouteSource
  profileId: string | null
  profileName: string | null
  model: string | null
  /** 路由里是否显式写过阶段/角色绑定（与能不能解析无关）。 */
  explicit: boolean
  /** 解析出的档案 Key 为空；本地端点或环境变量回退时合法，只做提醒。 */
  apiKeyMissing: boolean
}

/**
 * 解析某个阶段实际会用到的模型，并带上来源。
 * 只读 localStorage，不发请求；与 resolveLlmChoice 共用同一套回退顺序。
 */
export function describeLlmStageRoute(stage: string): LlmStageRoute {
  const state = loadLlmProfiles()
  const routing = loadLlmRouting()
  const role = stageRoleOf(stage) ?? null
  const stageChoice = routing.stages[stage]
  const roleChoice = role ? routing.roles[role] : undefined
  const candidates: Array<{ source: LlmRouteSource; choice: LlmModelChoice | null | undefined }> = [
    { source: 'stage', choice: stageChoice },
    { source: 'role', choice: roleChoice },
    { source: 'selection', choice: state.selection },
  ]
  const explicit = !!(stageChoice || roleChoice)
  for (const candidate of candidates) {
    const choice = candidate.choice
    if (!choice) continue
    const profile = state.profiles.find((item) => item.id === choice.profileId)
    const model = profile?.models.find((item) => item.id === choice.model)
    if (!profile || !isProfileEnabled(profile) || !model || !isModelEnabled(model)) continue
    return {
      stage,
      role,
      source: candidate.source,
      profileId: profile.id,
      profileName: profile.name,
      model: model.id,
      explicit,
      apiKeyMissing: !profile.apiKey.trim(),
    }
  }
  return { stage, role, source: 'none', profileId: null, profileName: null, model: null, explicit, apiKeyMissing: false }
}

/** 阶段级生成参数(可选):temperature / maxTokens */
export function getLlmStageParams(stage?: string, snapshot?: LlmSnapshot): LlmStageParams {
  if (!stage) return {}
  return (snapshot?.routing ?? loadLlmRouting()).params[stage] ?? {}
}

/**
 * 引擎读取当前选中的「档案 + 模型」;未选择时返回空配置。
 * protocol 按选中的这个模型判定（不是站点第一个模型）。
 */
export function getLlmConfig(stage?: string, snapshot?: LlmSnapshot): LlmConfig {
  const { profiles } = snapshot?.profiles ?? loadLlmProfiles()
  const choice = resolveLlmChoice(stage, snapshot)
  const profile = choice ? profiles.find((p) => p.id === choice.profileId) : undefined
  if (!profile || !choice) return { ...EMPTY_PROFILE, model: '' }
  return { ...profile, model: choice.model, protocol: modelProtocolOf(profile, choice.model) }
}
