/**
 * 证据注册表(EvidenceRegistry)—— 确定性领域层,纯 TypeScript。
 *
 * 设计边界:
 * - 不依赖 React / 浏览器 / LLM;只处理结构化证据与已发现状态。
 * - 证据 ID 一旦注册不可变;别名用于吸收玩家/线索/旧数据里的不同叫法。
 * - 解锁条件全部由代码判定:场景、NPC、线索、行动、前置证据。
 * - discovered 状态归 Registry 所有;叙事层只能看到「已发现 + hint」视图,
 *   完整 truth/导演视图不进入叙事上下文。
 *
 * 本文件只做「证据是什么、何时可发现、已经发现什么」;
 * 终局胜负由 judgment-engine.ts 基于 requiredEvidenceIds 判定。
 */

import type { CaseTruth, ClueCategory } from '../engine/types'

/** 与线索分类共用同一套枚举(物证/证言/时间线/技术数据/推理/关键发现) */
export type EvidenceCategory = ClueCategory

/** 披露级别:导演专属 / 仅提示 / 可发现 / 已发现 */
export type EvidenceDisclosure = 'director-only' | 'hint' | 'discoverable' | 'discovered'

/** 证据来源(结构化的出处,便于上下文裁剪与溯源) */
export interface EvidenceSource {
  type: 'npc' | 'scene' | 'object' | 'document' | 'clue'
  refId?: string
}

/** 解锁条件:全部满足才可发现;空条件 = 初始可发现 */
export interface EvidenceUnlockRule {
  /** 必须先发现的证据 ID(可写别名,检查时归一化) */
  requiredEvidenceIds?: string[]
  /** 必须先发现的线索 ID(现有 state.clues[].id) */
  requiredClues?: string[]
  /** 已完成的行动(自由文本,归一化后精确比较) */
  requiredActions?: string[]
  /** 必须处于的场景 */
  requiredScene?: string
  /** 必须已接触的 NPC */
  requiredNpc?: string
}

/** 注册时允许省略默认值;register 会补全成 EvidenceDef */
export interface EvidenceDefInput {
  id: string
  label: string
  category?: EvidenceCategory
  description?: string
  source?: EvidenceSource
  unlock?: EvidenceUnlockRule
  disclosure?: EvidenceDisclosure
  pointsTo?: string[]
  contradicts?: string[]
  aliases?: string[]
}

/** 注册完成后的不可变证据定义(数组字段也做过去重/拷贝) */
export interface EvidenceDef {
  id: string
  label: string
  category: EvidenceCategory
  description: string
  source: EvidenceSource
  unlock: EvidenceUnlockRule
  disclosure: EvidenceDisclosure
  pointsTo: string[]
  contradicts: string[]
  aliases: string[]
}

/** 解锁判定上下文:全部可选,缺省视为「没有该事实」 */
export interface EvidenceUnlockContext {
  discoveredEvidenceIds?: Iterable<string>
  discoveredClueIds?: Iterable<string>
  completedActions?: Iterable<string>
  scene?: string
  npcs?: Iterable<string>
}

/** 解锁判定明细(失败时列出缺什么,供 UI/Trace 解释) */
export interface EvidenceUnlockStatus {
  known: boolean
  unlocked: boolean
  missingEvidenceIds: string[]
  missingClues: string[]
  missingActions: string[]
  missingScene: string | null
  missingNpc: string | null
}

/** discover 的返回:失败不抛异常,由调用方决定如何提示 */
export interface EvidenceDiscoveryResult {
  ok: boolean
  id: string
  alreadyDiscovered: boolean
  status: EvidenceUnlockStatus
  error?: string
}

/** 供叙事/前端使用的证据视图(不泄露 director-only) */
export interface EvidenceView {
  id: string
  label: string
  category: EvidenceCategory
  description: string
  source: EvidenceSource
  disclosure: EvidenceDisclosure
  discovered: boolean
  pointsTo: string[]
  contradicts: string[]
  aliases: string[]
}

const DISCLOSURES: readonly EvidenceDisclosure[] = ['director-only', 'hint', 'discoverable', 'discovered']
const CATEGORIES: readonly EvidenceCategory[] = ['物证', '证言', '时间线', '技术数据', '推理', '关键发现']

/** 判定用归一化:NFKC + 小写 + 去空白/中英文标点。ID、别名、场景、NPC 共用。 */
export function normalizeEvidenceKey(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\s，。,.!?;:：、()（）【】「」“”"'’‘《》〈〉\-—–_/\\|]+/g, '')
}

function uniqueStrings(values: readonly string[] | undefined): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values ?? []) {
    const text = String(value ?? '').trim()
    if (!text) continue
    const key = normalizeEvidenceKey(text)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}

function normalizedSet(values: Iterable<string> | undefined): Set<string> {
  const set = new Set<string>()
  for (const value of values ?? []) {
    const key = normalizeEvidenceKey(value)
    if (key) set.add(key)
  }
  return set
}

function normalizeUnlock(rule: EvidenceUnlockRule | undefined): EvidenceUnlockRule {
  if (!rule) return {}
  const normalized: EvidenceUnlockRule = {}
  if (rule.requiredEvidenceIds?.length) normalized.requiredEvidenceIds = uniqueStrings(rule.requiredEvidenceIds)
  if (rule.requiredClues?.length) normalized.requiredClues = uniqueStrings(rule.requiredClues)
  if (rule.requiredActions?.length) normalized.requiredActions = uniqueStrings(rule.requiredActions)
  const scene = String(rule.requiredScene ?? '').trim()
  if (scene) normalized.requiredScene = scene
  const npc = String(rule.requiredNpc ?? '').trim()
  if (npc) normalized.requiredNpc = npc
  return normalized
}

/** 证据注册表:ID/别名索引 + 解锁判定 + discovered 集合 */
export class EvidenceRegistry {
  private readonly defs = new Map<string, EvidenceDef>()
  private readonly aliasIndex = new Map<string, string>()
  private readonly discovered = new Set<string>()

  constructor(defs: readonly EvidenceDefInput[] = []) {
    for (const def of defs) this.register(def)
  }

  /** 便捷构造:CaseTruth.keyEvidence -> Registry(等价于 createEvidenceRegistry) */
  static fromCaseTruth(truth: CaseTruth, extraDefs: readonly EvidenceDefInput[] = []): EvidenceRegistry {
    return createEvidenceRegistry(truth, extraDefs)
  }

  /** 注册证据:重复 ID / 与其他证据冲突的别名会抛错(数据错误必须早失败) */
  register(input: EvidenceDefInput): EvidenceDef {
    const id = String(input?.id ?? '').trim()
    const label = String(input?.label ?? '').trim()
    if (!id) throw new Error('证据 ID 不能为空')
    if (!label) throw new Error(`证据 ${id} 缺少 label`)
    if (this.defs.has(id)) throw new Error(`证据 ID 重复: ${id}`)

    const category = input.category && CATEGORIES.includes(input.category) ? input.category : '关键发现'
    const disclosure =
      input.disclosure && DISCLOSURES.includes(input.disclosure) ? input.disclosure : 'discoverable'
    const aliases = uniqueStrings(input.aliases)
    const keys = uniqueStrings([id, label, ...aliases])
    for (const key of keys) {
      const normalized = normalizeEvidenceKey(key)
      const owner = this.aliasIndex.get(normalized)
      if (owner && owner !== id) throw new Error(`证据别名冲突:「${key}」已属于 ${owner}`)
    }

    const def: EvidenceDef = {
      id,
      label,
      category,
      description: String(input.description ?? '').trim() || label,
      source: input.source ? { ...input.source, refId: input.source.refId?.trim() || undefined } : { type: 'clue' },
      unlock: normalizeUnlock(input.unlock),
      disclosure,
      pointsTo: uniqueStrings(input.pointsTo),
      contradicts: uniqueStrings(input.contradicts),
      aliases,
    }
    this.defs.set(id, def)
    for (const key of keys) this.aliasIndex.set(normalizeEvidenceKey(key), id)
    return def
  }

  /** 按 ID / label / 别名取定义(归一化匹配) */
  get(ref: string): EvidenceDef | undefined {
    const id = this.resolve(ref)
    return id ? this.defs.get(id) : undefined
  }

  /** 按 ID / label / 别名解析为稳定 ID;未知返回 null */
  resolve(ref: string): string | null {
    const key = normalizeEvidenceKey(ref)
    if (!key) return null
    return this.aliasIndex.get(key) ?? null
  }

  has(ref: string): boolean {
    return this.resolve(ref) !== null
  }

  get size(): number {
    return this.defs.size
  }

  /** 单条证据视图(含 discovered 状态;不经过 visible 过滤,调用方自行控制披露) */
  getView(ref: string): EvidenceView | undefined {
    const def = this.get(ref)
    return def ? this.viewOf(def) : undefined
  }

  list(): EvidenceDef[] {
    return [...this.defs.values()]
  }

  /** 解锁判定:所有条件同时满足;known=false 表示证据 ID 不存在 */
  unlockStatus(ref: string, context: EvidenceUnlockContext = {}): EvidenceUnlockStatus {
    const def = this.get(ref)
    if (!def) {
      return {
        known: false,
        unlocked: false,
        missingEvidenceIds: [],
        missingClues: [],
        missingActions: [],
        missingScene: null,
        missingNpc: null,
      }
    }

    const availableEvidence = new Set<string>(this.discovered)
    for (const raw of context.discoveredEvidenceIds ?? []) {
      const resolved = this.resolve(String(raw))
      availableEvidence.add(resolved ?? normalizeEvidenceKey(raw))
    }
    const clues = normalizedSet(context.discoveredClueIds)
    const actions = normalizedSet(context.completedActions)
    const scene = normalizeEvidenceKey(context.scene)
    const npcs = normalizedSet(context.npcs)

    const missingEvidenceIds = (def.unlock.requiredEvidenceIds ?? [])
      .filter((required) => {
        const resolved = this.resolve(required) ?? normalizeEvidenceKey(required)
        return !availableEvidence.has(resolved)
      })
      .map((required) => this.resolve(required) ?? required)

    const missingClues = (def.unlock.requiredClues ?? []).filter(
      (required) => !clues.has(normalizeEvidenceKey(required)),
    )
    const missingActions = (def.unlock.requiredActions ?? []).filter(
      (required) => !actions.has(normalizeEvidenceKey(required)),
    )
    const missingScene = def.unlock.requiredScene && scene !== normalizeEvidenceKey(def.unlock.requiredScene)
      ? def.unlock.requiredScene
      : null
    const missingNpc = def.unlock.requiredNpc && !npcs.has(normalizeEvidenceKey(def.unlock.requiredNpc))
      ? def.unlock.requiredNpc
      : null

    const unlocked =
      missingEvidenceIds.length === 0 &&
      missingClues.length === 0 &&
      missingActions.length === 0 &&
      missingScene === null &&
      missingNpc === null

    return {
      known: true,
      unlocked,
      missingEvidenceIds,
      missingClues,
      missingActions,
      missingScene,
      missingNpc,
    }
  }

  canDiscover(ref: string, context: EvidenceUnlockContext = {}): boolean {
    const def = this.get(ref)
    if (!def) return false
    if (def.disclosure !== 'discoverable' && def.disclosure !== 'discovered') return false
    return this.unlockStatus(def.id, context).unlocked
  }

  /** 尝试发现证据:未解锁/不存在/导演专属均返回 ok=false,不改变状态 */
  discover(ref: string, context: EvidenceUnlockContext = {}): EvidenceDiscoveryResult {
    const def = this.get(ref)
    const status = this.unlockStatus(ref, context)
    if (!def) {
      return { ok: false, id: String(ref ?? ''), alreadyDiscovered: false, status, error: `证据不存在: ${String(ref ?? '')}` }
    }
    if (this.discovered.has(def.id)) {
      return { ok: true, id: def.id, alreadyDiscovered: true, status }
    }
    if (def.disclosure !== 'discoverable' && def.disclosure !== 'discovered') {
      return { ok: false, id: def.id, alreadyDiscovered: false, status, error: `证据 ${def.id} 的披露级别为 ${def.disclosure},不可通过调查发现` }
    }
    if (!status.unlocked) {
      return { ok: false, id: def.id, alreadyDiscovered: false, status, error: `证据 ${def.id} 尚未解锁` }
    }
    this.discovered.add(def.id)
    return { ok: true, id: def.id, alreadyDiscovered: false, status }
  }

  discoverMany(refs: readonly string[], context: EvidenceUnlockContext = {}): EvidenceDiscoveryResult[] {
    return refs.map((ref) => this.discover(ref, context))
  }

  /** 直接设置 discovered(读档/迁移用,绕过 unlock;游戏内发现请用 discover) */
  markDiscovered(ref: string, value = true): boolean {
    const def = this.get(ref)
    if (!def) return false
    if (value) this.discovered.add(def.id)
    else this.discovered.delete(def.id)
    return true
  }

  isDiscovered(ref: string): boolean {
    const id = this.resolve(ref)
    return id !== null && this.discovered.has(id)
  }

  /** 已发现证据 ID(按字典序,保证快照/测试确定性) */
  getDiscoveredIds(): string[] {
    return [...this.discovered].sort((a, b) => a.localeCompare(b))
  }

  /** 叙事层可见证据 = 已发现 + hint(discoverable 未发现不可见,director-only 永不可见) */
  visible(): EvidenceView[] {
    return this.list()
      .filter(
        (def) =>
          def.disclosure !== 'director-only' && (this.discovered.has(def.id) || def.disclosure === 'hint'),
      )
      .map((def) => this.viewOf(def))
  }

  /** 导演/排查视图:全部证据(不得注入叙事模型) */
  directorView(): EvidenceView[] {
    return this.list().map((def) => this.viewOf(def))
  }

  private viewOf(def: EvidenceDef): EvidenceView {
    return {
      id: def.id,
      label: def.label,
      category: def.category,
      description: def.description,
      source: { ...def.source },
      disclosure: def.disclosure,
      discovered: this.discovered.has(def.id),
      pointsTo: [...def.pointsTo],
      contradicts: [...def.contradicts],
      aliases: [...def.aliases],
    }
  }

  /** 读档恢复 discovered:返回恢复成功/未知的 ID,未知项不静默忽略 */
  restoreDiscovered(refs: readonly string[]): { restored: string[]; unknown: string[] } {
    const restored: string[] = []
    const unknown: string[] = []
    for (const ref of refs) {
      const def = this.get(ref)
      if (!def) {
        unknown.push(String(ref))
        continue
      }
      this.discovered.add(def.id)
      restored.push(def.id)
    }
    return { restored, unknown }
  }
}

/** 从 GameState 的现有字段组装解锁上下文(纯适配,不修改状态) */
export interface EvidenceUnlockContextInput {
  clues?: ReadonlyArray<{ id: string }>
  sceneName?: string
  npcs?: ReadonlyArray<string | { name: string }>
  actions?: readonly string[]
  discoveredEvidenceIds?: readonly string[]
}

export function buildEvidenceUnlockContext(input: EvidenceUnlockContextInput): EvidenceUnlockContext {
  return {
    discoveredClueIds: (input.clues ?? []).map((clue) => clue.id),
    completedActions: input.actions,
    scene: input.sceneName,
    npcs: (input.npcs ?? []).map((npc) => (typeof npc === 'string' ? npc : npc.name)),
    discoveredEvidenceIds: input.discoveredEvidenceIds,
  }
}

/** keyEvidence 缺省 ID 规则:ev-1 / ev-2…(显式 id 优先,保证确定性) */
export function evidenceIdForIndex(index: number): string {
  return `ev-${index + 1}`
}

/** 从 CaseTruth.keyEvidence 派生证据定义(旧真相无 id 时自动编号) */
export function buildEvidenceDefsFromTruth(truth: CaseTruth): EvidenceDef[] {
  const items = Array.isArray(truth?.keyEvidence) ? truth.keyEvidence : []
  return items.map((item, index) => {
    const id = String(item?.id ?? '').trim() || evidenceIdForIndex(index)
    const label = String(item?.evidence ?? '').trim() || id
    const pointsTo = String(item?.pointsTo ?? '').trim()
    return {
      id,
      label,
      category: item?.category && CATEGORIES.includes(item.category) ? item.category : '关键发现',
      description: pointsTo || label,
      source: { type: 'clue', refId: id },
      unlock: normalizeUnlock(item?.unlock),
      disclosure: 'discoverable',
      pointsTo: pointsTo ? [pointsTo] : [],
      contradicts: [],
      aliases: uniqueStrings(item?.aliases),
    }
  })
}

/** 标准入口:CaseTruth -> EvidenceRegistry(可追加自定义证据定义) */
export function createEvidenceRegistry(truth: CaseTruth, extraDefs: readonly EvidenceDefInput[] = []): EvidenceRegistry {
  const registry = new EvidenceRegistry()
  const defs = buildEvidenceDefsFromTruth(truth)
  // AI 生成的别名可能互相冲突(label/alias 重名);内置真相做确定性去冲突,
  // 不因一条重复别名让整局 accuser 崩溃。
  const owner = new Map<string, string>()
  for (const def of defs) {
    owner.set(normalizeEvidenceKey(def.id), def.id)
    owner.set(normalizeEvidenceKey(def.label), def.id)
  }
  for (const def of defs) {
    const aliases = def.aliases.filter((alias) => {
      const key = normalizeEvidenceKey(alias)
      const existing = owner.get(key)
      return !existing || existing === def.id
    })
    registry.register({ ...def, aliases })
  }
  for (const def of extraDefs) registry.register(def)
  return registry
}
