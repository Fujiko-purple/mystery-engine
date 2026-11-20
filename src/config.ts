/**
 * LLM 接入配置:支持多套「模型接入」档案(不同厂商/中转随意切换)。
 * 每套档案 = 名称 + 地址 + Key + 模型目录;模型目录可增删、改名、排序。
 * 游玩时在顶部模型切换器里选具体的「档案 + 模型」,不在档案里写死当前模型。
 */

import type { StageId } from './game/domain/stage-meta'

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
  /** 接口协议(由 detectProtocol 自动识别) */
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
    models.push({ id, ...(label ? { label } : {}), ...(contextWindow ? { contextWindow } : {}), ...(enabled === false ? { enabled: false } : {}) })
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
    apiKey: String(profile.apiKey ?? ''),
    models,
    protocol: detectProtocol(baseUrl, models[0]?.id ?? ''),
    ...(profile.enabled === false ? { enabled: false } : {}),
  }
}

/** 新建一套配置(用于「添加模型提供商」):不预填任何厂商/地址/模型 */
export function createLlmProfile(partial: Partial<LlmProfile> = {}): LlmProfile {
  return { id: newId(), name: '', baseUrl: '', apiKey: '', models: [], protocol: 'openai', ...partial }
}

/** 完全没有配置时给引擎的占位(chatCompletion 会直接抛「未配置模型」) */
const EMPTY_PROFILE: LlmProfile = { id: '', name: '', baseUrl: '', apiKey: '', models: [], protocol: 'openai' }

/** 读取本地字符串(Node 测试环境无 localStorage 时返回 null) */
function readLocal(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}

/** 读取全部配置;首次使用/旧版单配置时自动迁移 */
export function loadLlmProfiles(): LlmProfilesState {
  const raw = readLocal(STORAGE_KEY)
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
      const state: LlmProfilesState = {
        profiles: [migrated],
        selection: migrated.models[0] ? { profileId: migrated.id, model: migrated.models[0].id } : null,
      }
      saveLlmProfiles(state)
      try {
        localStorage.removeItem(LEGACY_KEY)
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
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ profiles, selection }))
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
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(ROUTING_KEY) : null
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
    localStorage.setItem(ROUTING_KEY, JSON.stringify(clean))
    try {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('llm-routing-changed'))
    } catch {
      /* 忽略 UI 通知失败 */
    }
  } catch {
    /* 存储不可用时静默失败 */
  }
}

/** 解析实际生效选择:stage > role > 顶部当前选择 */
export function resolveLlmChoice(stage?: string): LlmModelChoice | null {
  const state = loadLlmProfiles()
  const routing = loadLlmRouting()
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
export function getLlmStageParams(stage?: string): LlmStageParams {
  if (!stage) return {}
  return loadLlmRouting().params[stage] ?? {}
}

/** 引擎读取当前选中的「档案 + 模型」;未选择时返回空配置 */
export function getLlmConfig(stage?: string): LlmConfig {
  const { profiles } = loadLlmProfiles()
  const choice = resolveLlmChoice(stage)
  const profile = choice ? profiles.find((p) => p.id === choice.profileId) : undefined
  if (!profile || !choice) return { ...EMPTY_PROFILE, model: '' }
  return { ...profile, model: choice.model }
}
