/**
 * V4 提示词覆盖层（localStorage）。
 *
 * 设计边界：
 * - 默认提示词永远留在 src/game/prompts/*.md 与 prompts.generated.ts，覆盖层只读默认值；
 * - 覆盖只写浏览器 localStorage，不修改默认文件，也不依赖旧 V2 提示词接口；
 * - 版本历史按 prompt id 独立保存，最多保留 MAX_V4_PROMPT_VERSIONS 条；
 * - 任何损坏数据都回退默认：整段 JSON 损坏 -> 空覆盖；单条记录损坏 -> 跳过该条；
 * - 所有函数都支持注入 V4PromptStorage，便于 Node 测试与不同宿主复用。
 *
 * 存储键：
 * - mystery-v4-prompt-overrides-v1 -> Record<promptId, { id, text, version, updatedAt }>
 * - mystery-v4-prompt-versions-v1  -> Record<promptId, Array<{ id, text, version, updatedAt }>>
 */
import { getPrompt } from './index'
import { getContentPromptDefault } from '../runtime/prompt-content'

/** 覆盖正文存储键（主键；结构为 id -> override）。 */
export const V4_PROMPT_OVERRIDES_KEY = 'mystery-v4-prompt-overrides-v1'
/** 版本历史存储键；与主键分离，避免覆盖记录里混入历史数组。 */
export const V4_PROMPT_VERSIONS_KEY = 'mystery-v4-prompt-versions-v1'
/** 每个 prompt 最多保留的版本条数。 */
export const MAX_V4_PROMPT_VERSIONS = 50

/** 最小存储接口：浏览器 localStorage 与测试内存实现都满足。 */
export interface V4PromptStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** 一条提示词覆盖记录。 */
export interface V4PromptOverride {
  id: string
  text: string
  version: number
  updatedAt: string
}

/** 一条提示词版本记录（与覆盖记录同形，语义是历史快照）。 */
export interface V4PromptVersion extends V4PromptOverride {}

type OverrideMap = Record<string, V4PromptOverride>
type VersionMap = Record<string, V4PromptVersion[]>

function resolveStorage(storage?: V4PromptStorage | null): V4PromptStorage | null {
  if (storage !== undefined) return storage
  try {
    const globalStorage = (globalThis as { localStorage?: V4PromptStorage }).localStorage
    return globalStorage ?? null
  } catch {
    return null
  }
}

/** localStorage 在隐私模式/禁用 Cookie 时可能直接抛错；读取失败一律视为损坏并回退默认。 */
function readRaw(store: V4PromptStorage, key: string): string | null {
  try {
    return store.getItem(key)
  } catch {
    return null
  }
}

function requireStorage(storage?: V4PromptStorage | null): V4PromptStorage {
  const resolved = resolveStorage(storage)
  if (!resolved) throw new Error('当前环境不支持 localStorage，无法保存 V4 提示词覆盖')
  return resolved
}

function parseJson(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

function normalizeRecord(raw: unknown, fallbackId = ''): V4PromptOverride | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const id = String(value.id ?? fallbackId).trim()
  const text = String(value.text ?? '').trim()
  const version = Number(value.version)
  const updatedAt = String(value.updatedAt ?? '').trim()
  if (!id || !text || !Number.isInteger(version) || version < 1 || !updatedAt) return null
  return { id, text, version, updatedAt }
}

function readOverrides(store: V4PromptStorage): OverrideMap {
  const parsed = parseJson(readRaw(store, V4_PROMPT_OVERRIDES_KEY))
  const out: OverrideMap = {}
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const record = normalizeRecord(item)
      if (record) out[record.id] = record
    }
    return out
  }
  if (!parsed || typeof parsed !== 'object') return out
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const record = normalizeRecord(value, key)
    if (record) out[record.id] = record
  }
  return out
}

function readVersionMap(store: V4PromptStorage): VersionMap {
  const parsed = parseJson(readRaw(store, V4_PROMPT_VERSIONS_KEY))
  const out: VersionMap = {}
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue
    const list: V4PromptVersion[] = []
    for (const item of value) {
      const record = normalizeRecord(item, key)
      if (record) list.push(record)
    }
    if (!list.length) continue
    list.sort((a, b) => a.version - b.version)
    out[key] = list.slice(-MAX_V4_PROMPT_VERSIONS)
  }
  return out
}

function writeOverrides(store: V4PromptStorage, overrides: OverrideMap): void {
  if (Object.keys(overrides).length === 0) {
    store.removeItem(V4_PROMPT_OVERRIDES_KEY)
    return
  }
  store.setItem(V4_PROMPT_OVERRIDES_KEY, JSON.stringify(overrides))
}

function writeVersionMap(store: V4PromptStorage, versions: VersionMap): void {
  if (Object.keys(versions).length === 0) {
    store.removeItem(V4_PROMPT_VERSIONS_KEY)
    return
  }
  store.setItem(V4_PROMPT_VERSIONS_KEY, JSON.stringify(versions))
}

function lastVersion(versions: VersionMap, id: string): number {
  const list = versions[id]
  if (!list?.length) return 0
  return list[list.length - 1]?.version ?? 0
}


/* ------------------------------------------------------------------ */
/* 命名版本（预设）                                                     */
/* ------------------------------------------------------------------ */

/**
 * 与旧「覆盖 + 版本历史」并存的命名版本层：
 * - 每条提示词可以有多个命名预设；
 * - activePresetId 指向当前启用的预设；
 * - active 预设优先于旧 override；没有预设时仍回退旧 override / 默认。
 *
 * 这样旧数据不会被破坏，新 UI 可以把「文风 / 口径」保存成多个可切换版本。
 */
export const V4_PROMPT_PRESETS_KEY = 'mystery-v4-prompt-presets-v1'
export const MAX_V4_PROMPT_PRESETS = 50

export interface V4PromptPreset {
  id: string
  name: string
  text: string
  updatedAt: string
}

export interface V4PromptPresetState {
  activePresetId: string | null
  presets: V4PromptPreset[]
}

type PresetMap = Record<string, V4PromptPresetState>

function normalizePreset(raw: unknown): V4PromptPreset | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  const id = String(value.id ?? '').trim()
  const name = String(value.name ?? '').trim()
  const text = String(value.text ?? '').trim()
  const updatedAt = String(value.updatedAt ?? '').trim()
  if (!id || !name || !text || !updatedAt) return null
  return { id, name, text, updatedAt }
}

function readPresetMap(store: V4PromptStorage): PresetMap {
  const parsed = parseJson(readRaw(store, V4_PROMPT_PRESETS_KEY))
  const out: PresetMap = {}
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out
  for (const [promptId, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const raw = value as Record<string, unknown>
    const presets: V4PromptPreset[] = []
    for (const item of Array.isArray(raw.presets) ? raw.presets : []) {
      const preset = normalizePreset(item)
      if (preset) presets.push(preset)
    }
    if (!presets.length) continue
    const ids = new Set(presets.map((item) => item.id))
    const activeRaw = String(raw.activePresetId ?? '').trim()
    out[promptId] = {
      activePresetId: activeRaw && ids.has(activeRaw) ? activeRaw : null,
      presets: presets.slice(-MAX_V4_PROMPT_PRESETS),
    }
  }
  return out
}

function writePresetMap(store: V4PromptStorage, map: PresetMap): void {
  if (Object.keys(map).length === 0) {
    store.removeItem(V4_PROMPT_PRESETS_KEY)
    return
  }
  store.setItem(V4_PROMPT_PRESETS_KEY, JSON.stringify(map))
}

function normalizePresetName(value: unknown): string {
  const name = String(value ?? '').trim()
  if (!name) throw new Error('版本名称不能为空')
  return name.slice(0, 80)
}

function normalizePresetText(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text) throw new Error('版本正文不能为空')
  return text
}

/** 读取某提示词的命名版本状态；未知 id 也可以返回空状态。 */
export function loadV4PromptPresetState(
  id: string,
  storage?: V4PromptStorage | null,
): V4PromptPresetState {
  const store = resolveStorage(storage)
  if (!store) return { activePresetId: null, presets: [] }
  const state = readPresetMap(store)[id]
  if (!state) return { activePresetId: null, presets: [] }
  return {
    activePresetId: state.activePresetId,
    presets: state.presets.map((preset) => ({ ...preset })),
  }
}

export function listV4PromptPresets(
  id: string,
  storage?: V4PromptStorage | null,
): V4PromptPreset[] {
  return loadV4PromptPresetState(id, storage).presets
}

export function getActiveV4PromptPreset(
  id: string,
  storage?: V4PromptStorage | null,
): V4PromptPreset | null {
  const state = loadV4PromptPresetState(id, storage)
  if (!state.activePresetId) return null
  return state.presets.find((preset) => preset.id === state.activePresetId) ?? null
}

function writeState(store: V4PromptStorage, id: string, state: V4PromptPresetState): void {
  const map = readPresetMap(store)
  map[id] = {
    activePresetId: state.activePresetId,
    presets: state.presets.slice(-MAX_V4_PROMPT_PRESETS),
  }
  writePresetMap(store, map)
}

/** 新建命名版本，并默认启用它。 */
export function createV4PromptPreset(
  id: string,
  name: string,
  text: string,
  storage?: V4PromptStorage | null,
): V4PromptPreset {
  const def = getPrompt(id)
  if (!def) throw new Error('缺少提示词: ' + id)
  const store = requireStorage(storage)
  const state = loadV4PromptPresetState(id, store)
  const preset: V4PromptPreset = {
    id: 'pp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    name: normalizePresetName(name),
    text: normalizePresetText(text),
    updatedAt: new Date().toISOString(),
  }
  const presets = [...state.presets, preset].slice(-MAX_V4_PROMPT_PRESETS)
  writeState(store, id, { activePresetId: preset.id, presets })
  return { ...preset }
}

/** 更新一个命名版本；不自动改变当前启用项。 */
export function updateV4PromptPreset(
  id: string,
  presetId: string,
  patch: { name?: string; text?: string },
  storage?: V4PromptStorage | null,
): V4PromptPreset {
  const def = getPrompt(id)
  if (!def) throw new Error('缺少提示词: ' + id)
  const store = requireStorage(storage)
  const state = loadV4PromptPresetState(id, store)
  const index = state.presets.findIndex((preset) => preset.id === presetId)
  if (index < 0) throw new Error('版本不存在: ' + presetId)
  const previous = state.presets[index]
  const next: V4PromptPreset = {
    ...previous,
    name: patch.name === undefined ? previous.name : normalizePresetName(patch.name),
    text: patch.text === undefined ? previous.text : normalizePresetText(patch.text),
    updatedAt: new Date().toISOString(),
  }
  const presets = state.presets.map((preset, itemIndex) => itemIndex === index ? next : preset)
  writeState(store, id, { activePresetId: state.activePresetId, presets })
  return { ...next }
}

/** 启用某个版本；传 null 表示取消启用（回退旧 override / 默认）。 */
export function activateV4PromptPreset(
  id: string,
  presetId: string | null,
  storage?: V4PromptStorage | null,
): void {
  const def = getPrompt(id)
  if (!def) throw new Error('缺少提示词: ' + id)
  const store = requireStorage(storage)
  const state = loadV4PromptPresetState(id, store)
  if (presetId !== null && !state.presets.some((preset) => preset.id === presetId)) {
    throw new Error('版本不存在: ' + presetId)
  }
  writeState(store, id, { activePresetId: presetId, presets: state.presets })
}

/** 删除一个版本；若删的是当前启用项，则自动停用。 */
export function deleteV4PromptPreset(
  id: string,
  presetId: string,
  storage?: V4PromptStorage | null,
): void {
  const store = resolveStorage(storage)
  if (!store) return
  const state = loadV4PromptPresetState(id, store)
  const presets = state.presets.filter((preset) => preset.id !== presetId)
  if (presets.length === state.presets.length) return
  writeState(store, id, {
    activePresetId: state.activePresetId === presetId ? null : state.activePresetId,
    presets,
  })
}

/** 读取全部覆盖。损坏数据返回 {}，不抛异常；返回副本，调用方可安全修改。 */
export function loadV4PromptOverrides(storage?: V4PromptStorage | null): Record<string, V4PromptOverride> {
  const store = resolveStorage(storage)
  if (!store) return {}
  const overrides = readOverrides(store)
  return Object.fromEntries(Object.entries(overrides).map(([id, record]) => [id, { ...record }]))
}

/**
 * 取当前生效的提示词文本：覆盖优先，其次默认；未知 id 抛错。
 * 不缓存，保证治理中心保存后下一次 LLM 调用立即生效。
 */
export function getV4PromptText(id: string, storage?: V4PromptStorage | null): string {
  const def = getPrompt(id)
  if (!def) throw new Error('缺少提示词: ' + id)
  const contentDefault = getContentPromptDefault(id)
  if (contentDefault) return contentDefault
  const store = resolveStorage(storage)
  if (!store) return def.defaultText
  const presetState = readPresetMap(store)[id]
  if (presetState?.activePresetId) {
    const preset = presetState.presets.find((item) => item.id === presetState.activePresetId)
    if (preset) return preset.text
  }
  const override = readOverrides(store)[id]
  return override?.text ?? def.defaultText
}

/**
 * 保存一条覆盖：trim 正文、版本号单调递增、追加版本历史（最多 50 条）。
 * 未知 id / 空正文 / 无 storage 时抛错；保存成功返回新记录。
 */
export function setV4PromptOverride(
  id: string,
  text: string,
  storage?: V4PromptStorage | null,
): V4PromptOverride {
  const def = getPrompt(id)
  if (!def) throw new Error('缺少提示词: ' + id)
  const clean = String(text ?? '').trim()
  if (!clean) throw new Error('提示词正文不能为空')
  const store = requireStorage(storage)
  const overrides = readOverrides(store)
  const versions = readVersionMap(store)
  const version = Math.max(overrides[id]?.version ?? 0, lastVersion(versions, id)) + 1
  const record: V4PromptOverride = {
    id,
    text: clean,
    version,
    updatedAt: new Date().toISOString(),
  }
  writeOverrides(store, { ...overrides, [id]: record })
  const history = [...(versions[id] ?? []), record].slice(-MAX_V4_PROMPT_VERSIONS)
  writeVersionMap(store, { ...versions, [id]: history })
  return { ...record }
}

/** 恢复默认：删除覆盖记录；版本历史保留，便于再次回退。不存在时 no-op。 */
export function resetV4PromptOverride(id: string, storage?: V4PromptStorage | null): void {
  const store = resolveStorage(storage)
  if (!store) return
  const overrides = readOverrides(store)
  if (!overrides[id]) return
  delete overrides[id]
  writeOverrides(store, overrides)
}

/**
 * 某提示词的版本历史，按版本号从新到旧返回；无历史时若存在覆盖则返回该覆盖。
 * 返回副本，调用方修改不影响存储。
 */
export function listV4PromptVersions(id: string, storage?: V4PromptStorage | null): V4PromptVersion[] {
  const store = resolveStorage(storage)
  if (!store) return []
  const versions = readVersionMap(store)
  const list = versions[id]?.length ? versions[id] : (() => {
    const override = readOverrides(store)[id]
    return override ? [override] : []
  })()
  return [...list].sort((a, b) => b.version - a.version).map((record) => ({ ...record }))
}
