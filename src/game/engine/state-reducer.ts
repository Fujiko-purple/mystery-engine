/**
 * 确定性状态归约器（纯函数）。
 *
 * 职责边界：
 * - 只依赖 domain 类型 / 纯函数，零 React / 零网络 / 零 I/O；
 * - 所有函数不修改入参，校验失败抛出 StateReducerError，绝不产生半套状态；
 * - 状态主权：phase / risk / npcStates / 证据 / 笔记 / 疑点 / links / 结局只在这里落地；
 * - AI 只提交结构化增量，正文由调用方写入 transcript，本文件只负责收下 lastText/lastAction。
 *
 * 与旧引擎的关键差异：没有 AP / cost / final-call；risk 是唯一全局压力；
 * 单个 NPC 翻脸或跑路不结束游戏；risk 触顶才进入 social_fail。
 */

import type { AccessPath, CaseBlueprint, CaseType, KeyEvidence } from '../domain/blueprint'
import { findKeyEvidence, findLocation, findNpc } from '../domain/blueprint'
import { clampRisk } from '../domain/risk'
import type {
  DiscoveredEvidence,
  EndingInfo,
  EndingOutcome,
  EvidenceLink,
  EvidenceLinkRelation,
  FlavorNote,
  GameState,
  MindPalaceState,
  NpcAttitude,
  NpcRuntimeState,
  Suspicion,
} from '../domain/state'
import {
  createEmptyMindPalace,
  createInitialGameState,
  isEndingOutcome,
  isEvidenceLinkRelation,
  isNpcAttitude,
  mergeDiscoveredEvidence,
} from '../domain/state'
import { evaluateEvidenceGate } from './verdict'

/* ------------------------------------------------------------------ */
/* 错误与公共类型                                                      */
/* ------------------------------------------------------------------ */

export type StateReducerErrorCode =
  | 'invalid_phase'
  | 'already_ended'
  | 'invalid_body'
  | 'invalid_options'
  | 'invalid_evidence_id'
  | 'evidence_locked'
  | 'invalid_scene_location'
  | 'unreachable_location'
  | 'invalid_note'
  | 'invalid_suspicion'
  | 'unknown_suspicion'
  | 'invalid_link'
  | 'invalid_npc'
  | 'invalid_attitude'
  | 'invalid_npc_delta'
  | 'invalid_risk_delta'
  | 'invalid_turn'
  | 'invalid_verdict'
  | 'invalid_scene_image'

export class StateReducerError extends Error {
  readonly code: StateReducerErrorCode

  constructor(code: StateReducerErrorCode, message: string) {
    super(message)
    this.name = 'StateReducerError'
    this.code = code
  }
}

function fail(code: StateReducerErrorCode, message: string): never {
  throw new StateReducerError(code, message)
}

/** 场景配图描述上限（与工具 Schema 一致） */
export const SCENE_IMAGE_MAX_LENGTH = 200

export interface NoteInput {
  category?: string
  text: string
}

export interface SuspicionInput {
  text: string
}

export interface ResolvedSuspicionInput {
  idOrText: string
  resolutionNote?: string
}

export interface LinkInput {
  fromId: string
  toId: string
  relation: EvidenceLinkRelation
  note?: string
}

export interface NpcDeltaInput {
  npcId: string
  attitude?: NpcAttitude
  /** 可选：NPC 本回合真实移动到哪个地点；必须是蓝图地点 ID。 */
  locationId?: string
  reason?: string
}

export interface RiskDeltaInput {
  delta: number
  reason?: string
}

export interface StartGameInput {
  /** 完整开场正文（写入 lastText；transcript 由调用方另行落盘） */
  body: string
  options: string[]
  unlockedEvidenceIds?: string[]
  notes?: NoteInput[]
  suspicions?: SuspicionInput[]
  sceneLocationId?: string
  /** 可选画面描述：GameState 没有该字段，由 runtime 存在 transcript/UI sidecar；此处只做校验 */
  sceneImage?: string
}

export interface TurnPatch {
  /** 完整回合正文；不传时保留 state.lastText（State-Sync 场景通常仍会传） */
  body?: string
  options?: string[]
  unlockedEvidenceIds?: string[]
  notes?: NoteInput[]
  suspicions?: SuspicionInput[]
  resolvedSuspicions?: ResolvedSuspicionInput[]
  links?: LinkInput[]
  npcDeltas?: NpcDeltaInput[]
  /** 工具 Schema 是 { delta, reason }；也接受直接传整数，便于 executor 复用 */
  riskDelta?: RiskDeltaInput | number
  sceneLocationId?: string
  sceneImage?: string
}

export interface TurnContext {
  turnId: string
  turnNumber: number
  /**
   * 玩家本回合输入的摘要。属于执行器上下文，不是模型提交的 patch；
   * 省略时保留原有 lastAction。
   */
  playerAction?: string
  /**
   * 本回合允许的最大 Risk 增量。
   * 普通探索回合固定 1（一次只记 1）；指认回弹由后果 AI 在 0..maxRisk 内裁量，
   * 传入 maxRisk。省略=1，且永远不得超过本局 maxRisk。
   */
  maxRiskDelta?: number
  /**
   * true = 本回合 riskDelta.reason 来自看过裁决说明的后果 AI（指认回弹），可能写出「谁无辜 / 谁是真凶」。
   * 这类理由只进 journal：HUD「上次警戒」改用中性文案，触顶时社交崩盘结局摘要也不拼理由。
   * 省略 = 普通回合，行为不变。
   */
  riskReasonPrivate?: boolean
}

/**
 * 指认回弹加 Risk 时给玩家看的中性理由。
 * 不提对象、不提对错：「上次警戒」在结局揭晓前对玩家可见，后日谈的 endingSummary 也会读到它。
 */
export const REBOUND_RISK_REASON = '当众提出的主张没有被现场接受，气氛骤然紧张'

/**
 * State-Sync 补写 Risk 时给玩家看的中性理由。
 * State-Sync 为了补字段能看到未解锁证据全文；它写出的 riskDelta.reason 只能进 journal，
 * 不能进 HUD「上次警戒」或社交失败结局摘要。
 */
export const STATE_SYNC_RISK_REASON = '玩家的鲁莽行动触发了现场警戒'

export interface MindPalaceInput {
  mode: Exclude<MindPalaceState['mode'], null>
  feedback: string
  turnId: string
  /** 玩家提交的原始假说（执行器从 UI 带入，模型不提交该字段） */
  hypothesis: string
}

export interface VerdictInput {
  outcome: EndingOutcome
  summary: string
  missingEvidenceIds?: string[]
  citedEvidenceIds?: string[]
  epilogueText?: string
}

/* ------------------------------------------------------------------ */
/* 基础工具                                                            */
/* ------------------------------------------------------------------ */

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function requireText(value: unknown, code: StateReducerErrorCode, label: string): string {
  const normalized = text(value)
  if (!normalized) fail(code, label + '不能为空')
  return normalized
}

function asArray(value: unknown, code: StateReducerErrorCode, label: string): unknown[] {
  if (!Array.isArray(value)) fail(code, label + '必须是数组')
  return value
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => String(value).trim()).filter((value) => value.length > 0))]
}

function normalizeOptions(value: unknown, min: number, max: number): string[] {
  const raw = asArray(value, 'invalid_options', 'options')
  // 先去重再数：模型把同一条选项写了两遍不算超过上限
  const options = uniqueStrings(raw.map((item) => (typeof item === 'string' ? item : '')))
  if (options.length > max) fail('invalid_options', 'options 最多 ' + max + ' 条')
  if (options.length < min) fail('invalid_options', 'options 至少 ' + min + ' 条')
  return options
}

function normalizeEvidenceIds(value: unknown): string[] {
  if (value === undefined || value === null) return []
  const raw = asArray(value, 'invalid_evidence_id', 'unlockedEvidenceIds')
  return uniqueStrings(
    raw.map((item) => {
      if (typeof item !== 'string') fail('invalid_evidence_id', 'unlockedEvidenceIds 只能包含字符串')
      return item
    }),
  )
}

function validateSceneImage(value: unknown): void {
  if (value === undefined || value === null) return
  if (typeof value !== 'string') fail('invalid_scene_image', 'sceneImage 必须是字符串')
  const normalized = value.trim()
  if (normalized.length > SCENE_IMAGE_MAX_LENGTH) {
    fail('invalid_scene_image', 'sceneImage 不能超过 ' + SCENE_IMAGE_MAX_LENGTH + ' 字')
  }
}

function normalizedTextKey(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export interface EndingCopy {
  title: string
  summary: string
}

/**
 * 结局文案按题材/人数适配：0 NPC 与日常案不出现「社交崩盘/指认凶手」。
 * 这是纯函数，测试不需要构造完整 GameState。
 */
export function endingCopyFor(caseType: CaseType, npcCount: number, outcome: EndingOutcome): EndingCopy {
  if (outcome === 'social_fail') {
    if (npcCount === 0) {
      return { title: '现场失控', summary: '关键现场被破坏或无法继续追查，调查被迫中断。' }
    }
    if (caseType === 'daily') {
      return { title: '调查中断', summary: '现场状况失控，调查无法继续。' }
    }
    return { title: '社交崩盘', summary: '现场警戒值达到上限，社交关系崩溃。' }
  }
  if (outcome === 'lose_wrong_target') {
    // wrong_target 与 wrong_mechanism 共用这个结局；用中性标题，具体原因由 ending.summary 说明。
    return { title: '结论有误', summary: '你的指认或对关键经过的判断与事情原委不符。' }
  }
  if (outcome === 'lose_insufficient') {
    return { title: '证据不足', summary: '关键证据不足，无法支撑你的结论。' }
  }
  return { title: '真相大白', summary: '你以完整的证据链还原了真相。' }
}

function makeSocialFailEnding(reason: string | null, blueprint: CaseBlueprint): EndingInfo {
  const copy = endingCopyFor(blueprint.caseType, blueprint.npcs.length, 'social_fail')
  return {
    outcome: 'social_fail',
    title: copy.title,
    summary: reason ? copy.summary + '（' + reason + '）' : copy.summary,
    epilogueText: '',
    missedEvidenceIds: [],
    truthRevealedToPlayer: false,
  }
}

function evidenceCard(definition: KeyEvidence, turnId: string, source: string): DiscoveredEvidence {
  return {
    evidenceId: definition.id,
    title: definition.title,
    category: definition.category,
    factText: definition.evidence,
    discoveredAtTurnId: turnId,
    sources: [source],
    isNew: true,
  }
}

function hasExplicitAccessGate(path: AccessPath): boolean {
  return Boolean(
    path.requiredLocationId ||
    path.requiredNpcId ||
    (path.requiredEvidenceIds && path.requiredEvidenceIds.length > 0),
  )
}

function accessPathSatisfied(path: AccessPath, state: GameState): boolean {
  const requiredEvidence = path.requiredEvidenceIds ?? []
  if (requiredEvidence.some((id) => !state.discoveredEvidence[id])) return false
  if (path.allowProxy) return true
  if (path.requiredLocationId && state.currentLocationId !== path.requiredLocationId) return false
  if (path.requiredNpcId) {
    const runtime = state.npcStates[path.requiredNpcId]
    if (!runtime) return false
    if (runtime.attitude === 'fled') return false
    if (runtime.locationId !== state.currentLocationId) return false
  }
  return true
}

/**
 * 证据是否有可用的解锁路径。
 *
 * 硬 gate 规则：
 * - 有显式 gate 的路径按 gate 判断；
 * - 没有任何 gate 的 location / npc / confront 路径不再放行（防止“正文提到就能拿”）；
 * - document 路径与 allowProxy 路径保留软路径语义。
 */
function canUnlockEvidence(definition: KeyEvidence, state: GameState): boolean {
  const paths = definition.accessPaths ?? []
  if (paths.length === 0) return true
  return paths.some((path) => {
    if (hasExplicitAccessGate(path)) return accessPathSatisfied(path, state)
    return path.allowProxy === true || path.sourceType === 'document'
  })
}

/**
 * 给 controller 的预过滤用：模型偶尔会多报一个当前条件不满足的 evidence ID。
 * 已发现的证据永远允许复述；新证据按 gate 判断。Reducer 仍保留最终硬校验。
 */
export function isEvidenceUnlockable(
  state: GameState,
  blueprint: CaseBlueprint,
  evidenceId: string,
  currentLocationId: string | null = state.currentLocationId,
): boolean {
  const definition = findKeyEvidence(blueprint, evidenceId)
  if (!definition) return false
  if (state.discoveredEvidence[evidenceId]) return true
  const gateState: GameState = { ...state, currentLocationId }
  return canUnlockEvidence(definition, gateState)
}

function mergeEvidenceIds(
  existing: Record<string, DiscoveredEvidence>,
  ids: readonly string[],
  blueprint: CaseBlueprint,
  turnId: string,
  source: string,
  gateState: GameState,
): Record<string, DiscoveredEvidence> {
  let next = { ...existing }
  for (const evidenceId of uniqueStrings(ids)) {
    const definition = findKeyEvidence(blueprint, evidenceId)
    if (!definition) fail('invalid_evidence_id', '证据 ID 不存在于蓝图：' + evidenceId)
    if (!existing[evidenceId] && !canUnlockEvidence(definition, gateState)) {
      fail('evidence_locked', '证据「' + definition.title + '」的当前地点/NPC/前置条件不满足，不能解锁')
    }
    next = mergeDiscoveredEvidence(next, evidenceCard(definition, turnId, source))
  }
  return next
}

function buildNotes(
  existing: readonly FlavorNote[],
  inputs: readonly NoteInput[],
  turnId: string,
  idPrefix: string,
): FlavorNote[] {
  const notes = existing.map((note) => ({ ...note }))
  const seenText = new Set(notes.map((note) => normalizedTextKey(note.text)))
  const usedIds = new Set(notes.map((note) => note.id))
  for (const [index, input] of inputs.entries()) {
    const noteText = requireText(input?.text, 'invalid_note', 'notes[' + index + '].text')
    const key = normalizedTextKey(noteText)
    if (seenText.has(key)) continue
    let id = idPrefix + '-' + (index + 1)
    let suffix = 1
    while (usedIds.has(id)) id = idPrefix + '-' + (index + 1) + '-' + ++suffix
    usedIds.add(id)
    seenText.add(key)
    notes.push({
      id,
      category: text(input?.category) || '观察',
      text: noteText,
      turnId,
      isNew: true,
    })
  }
  return notes
}

function buildSuspicions(
  existing: readonly Suspicion[],
  inputs: readonly SuspicionInput[],
  idPrefix: string,
): Suspicion[] {
  const suspicions = existing.map((suspicion) => ({ ...suspicion }))
  const seenText = new Set(suspicions.map((suspicion) => normalizedTextKey(suspicion.text)))
  const usedIds = new Set(suspicions.map((suspicion) => suspicion.id))
  for (const [index, input] of inputs.entries()) {
    const suspicionText = requireText(input?.text, 'invalid_suspicion', 'suspicions[' + index + '].text')
    const key = normalizedTextKey(suspicionText)
    if (seenText.has(key)) continue
    let id = idPrefix + '-' + (index + 1)
    let suffix = 1
    while (usedIds.has(id)) id = idPrefix + '-' + (index + 1) + '-' + ++suffix
    usedIds.add(id)
    seenText.add(key)
    suspicions.push({ id, text: suspicionText, resolved: false, isNew: true })
  }
  return suspicions
}

function resolveSuspicions(
  existing: readonly Suspicion[],
  inputs: readonly ResolvedSuspicionInput[],
): Suspicion[] {
  if (inputs.length === 0) return existing.map((suspicion) => ({ ...suspicion }))
  const suspicions = existing.map((suspicion) => ({ ...suspicion }))
  for (const [index, input] of inputs.entries()) {
    const target = requireText(input?.idOrText, 'invalid_suspicion', 'resolvedSuspicions[' + index + '].idOrText')
    const hit = suspicions.find((suspicion) => suspicion.id === target || normalizedTextKey(suspicion.text) === normalizedTextKey(target))
    if (!hit) fail('unknown_suspicion', '找不到要解决的疑点：' + target)
    hit.resolved = true
    hit.isNew = false
    const note = text(input?.resolutionNote)
    if (note) hit.resolutionNote = note
  }
  return suspicions
}

/** 无方向的关系：A 与 B 矛盾 / 关联 和 B 与 A 是同一条；「支撑」有方向。 */
const SYMMETRIC_LINK_RELATIONS: ReadonlySet<EvidenceLinkRelation> = new Set<EvidenceLinkRelation>(['矛盾', '关联'])

function linkKey(fromId: string, toId: string, relation: EvidenceLinkRelation): string {
  const swap = SYMMETRIC_LINK_RELATIONS.has(relation) && toId < fromId
  return (swap ? [toId, fromId] : [fromId, toId]).concat(relation).join('|')
}

/**
 * 思维殿堂关联按「两端 + 关系」去重：同一对证据同一关系只留一条，备注取最新的那次。
 * 以前把 note 也算进去重键，模型每次换个措辞就多堆一条一样的关联（真实存档里 ev-3 关联 ev-7 出现了两次）。
 * 旧档里已经堆积的重复在下一次归约时合并成一条。
 */
function buildLinks(
  existing: readonly EvidenceLink[],
  inputs: readonly LinkInput[],
  visibleIds: ReadonlySet<string>,
): EvidenceLink[] {
  const links: EvidenceLink[] = []
  const indexByKey = new Map<string, number>()
  for (const link of existing) {
    const key = linkKey(link.fromId, link.toId, link.relation)
    const at = indexByKey.get(key)
    if (at === undefined) {
      indexByKey.set(key, links.length)
      links.push({ ...link })
    } else if (text(link.note)) {
      links[at] = { ...links[at], note: link.note }
    }
  }
  for (const [index, input] of inputs.entries()) {
    const fromId = requireText(input?.fromId, 'invalid_link', 'links[' + index + '].fromId')
    const toId = requireText(input?.toId, 'invalid_link', 'links[' + index + '].toId')
    if (!visibleIds.has(fromId)) fail('invalid_link', 'links[' + index + '].fromId 不是已发现证据或笔记：' + fromId)
    if (!visibleIds.has(toId)) fail('invalid_link', 'links[' + index + '].toId 不是已发现证据或笔记：' + toId)
    const relation = input?.relation
    if (!isEvidenceLinkRelation(relation)) fail('invalid_link', 'links[' + index + '].relation 非法：' + String(relation))
    const note = text(input?.note)
    const key = linkKey(fromId, toId, relation)
    const at = indexByKey.get(key)
    if (at !== undefined) {
      // 同一条关联再次出现：只在备注真的变了时更新（并标新），空备注不覆盖已有备注
      if (note && note !== links[at].note) links[at] = { ...links[at], note, isNew: true }
      continue
    }
    indexByKey.set(key, links.length)
    links.push({ fromId, toId, relation, note, isNew: true })
  }
  return links
}

function defaultNpcState(blueprint: CaseBlueprint, npcId: string, fallbackLocationId: string | null): NpcRuntimeState {
  const definition = findNpc(blueprint, npcId)
  if (!definition) fail('invalid_npc', 'NPC 不存在于蓝图：' + npcId)
  return {
    npcId: definition.id,
    locationId: definition.initialLocationId || fallbackLocationId || blueprint.premise.initialLocationId,
    attitude: definition.initialAttitude,
    recentNotes: [],
    met: false,
  }
}

function applyNpcDeltas(
  existing: Readonly<Record<string, NpcRuntimeState>>,
  blueprint: CaseBlueprint,
  deltas: readonly NpcDeltaInput[],
  currentLocationId: string | null,
): Record<string, NpcRuntimeState> {
  const next: Record<string, NpcRuntimeState> = {}
  for (const [npcId, runtime] of Object.entries(existing)) {
    next[npcId] = { ...runtime, recentNotes: [...runtime.recentNotes] }
  }
  for (const [index, delta] of deltas.entries()) {
    const npcId = requireText(delta?.npcId, 'invalid_npc', 'npcDeltas[' + index + '].npcId')
    const definition = findNpc(blueprint, npcId)
    if (!definition) fail('invalid_npc', 'npcDeltas[' + index + '] 引用了未知 NPC：' + npcId)
    const previous = next[npcId] ?? defaultNpcState(blueprint, npcId, currentLocationId)
    let locationId = previous.locationId
    if (delta.locationId !== undefined) {
      locationId = text(delta.locationId)
      if (!findLocation(blueprint, locationId)) {
        fail('invalid_npc_delta', 'npcDeltas[' + index + '].locationId 不在蓝图地点中：' + locationId)
      }
    }
    if (delta.attitude !== undefined && !isNpcAttitude(delta.attitude)) {
      fail('invalid_attitude', 'npcDeltas[' + index + '].attitude 非法：' + String(delta.attitude))
    }
    const reason = text(delta.reason)
    const recentNotes = reason ? [...previous.recentNotes, reason].slice(-8) : [...previous.recentNotes]
    next[npcId] = {
      ...previous,
      attitude: delta.attitude ?? previous.attitude,
      locationId,
      met: previous.met === true || locationId === currentLocationId,
      recentNotes,
    }
  }
  return next
}

function parseRiskDelta(value: unknown, maxDelta = 1): { delta: number; reason: string } {
  if (value === undefined || value === null) return { delta: 0, reason: '' }
  const upper = Math.max(0, Math.trunc(maxDelta))
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > upper) {
      fail('invalid_risk_delta', 'riskDelta 只能是 0..' + upper + ' 的整数（Risk 不可降）')
    }
    return { delta: value, reason: '' }
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value as { delta?: unknown; reason?: unknown }
    const delta = record.delta ?? 0
    if (!Number.isInteger(delta) || (delta as number) < 0 || (delta as number) > upper) {
      fail('invalid_risk_delta', 'riskDelta.delta 只能是 0..' + upper + ' 的整数（Risk 不可降）')
    }
    if (record.reason !== undefined && typeof record.reason !== 'string') {
      fail('invalid_risk_delta', 'riskDelta.reason 必须是字符串')
    }
    return { delta: delta as number, reason: text(record.reason) }
  }
  fail('invalid_risk_delta', 'riskDelta 形状非法')
}

function requireTurnNumber(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0) {
    fail('invalid_turn', 'turnNumber 必须是非负整数')
  }
  return value as number
}

function requireTurnId(value: unknown): string {
  const turnId = text(value)
  if (!turnId) fail('invalid_turn', 'turnId 不能为空')
  return turnId
}

function moveToLocation(
  state: GameState,
  blueprint: CaseBlueprint,
  targetId: string,
): { currentLocationId: string; sceneName: string; sceneDesc: string; visitedLocationIds: string[]; npcStates: Record<string, NpcRuntimeState> } {
  const target = findLocation(blueprint, targetId)
  if (!target) fail('invalid_scene_location', '地点不存在于蓝图：' + targetId)
  if (target.id !== state.currentLocationId) {
    if (!state.currentLocationId) fail('invalid_scene_location', '当前地点为空，无法移动')
    const current = findLocation(blueprint, state.currentLocationId)
    if (!current) fail('invalid_scene_location', '当前地点不在蓝图中：' + state.currentLocationId)
    if (!current.connectedIds.includes(target.id)) {
      fail('unreachable_location', '地点不可直达：' + current.id + ' -> ' + target.id)
    }
  }
  const visited = uniqueStrings([...state.visitedLocationIds, target.id])
  const npcStates: Record<string, NpcRuntimeState> = {}
  for (const [npcId, runtime] of Object.entries(state.npcStates)) {
    npcStates[npcId] = {
      ...runtime,
      recentNotes: [...runtime.recentNotes],
      met: runtime.met === true || runtime.locationId === target.id,
    }
  }
  return {
    currentLocationId: target.id,
    sceneName: target.name,
    sceneDesc: target.publicDesc,
    visitedLocationIds: visited,
    npcStates,
  }
}

/**
 * 本回合证据 gate 用的状态：玩家本回合结束时所在的地点 + 已应用 npcDeltas 的 NPC 位置 / 态度。
 * 同一回合 NPC 可以走到玩家所在地点再交出证据；reducer 与 controller 的预过滤共用这一份，
 * 不能一边用移动后的位置、一边用移动前的位置（否则合法证据会在预过滤里被静默丢掉）。
 */
function turnGateState(
  state: GameState,
  blueprint: CaseBlueprint,
  npcDeltas: readonly NpcDeltaInput[],
  gateLocationId: string | null,
): GameState {
  const npcStates = npcDeltas.length > 0
    ? applyNpcDeltas(state.npcStates, blueprint, npcDeltas, gateLocationId)
    : state.npcStates
  return { ...state, currentLocationId: gateLocationId, npcStates }
}

/* ------------------------------------------------------------------ */
/* 结构化字段边界裁剪（controller 在调用 reducer 之前使用）             */
/* ------------------------------------------------------------------ */

/*
 * reducer 对越界字段一律硬失败，这是对的（状态不能半套）；但一处小越界就让整回合正文作废、
 * 又不进格式修复，代价太大。这里只做「确定性边界检查 + 能安全裁剪的就裁剪」：
 * - 选项截到 4 条、非法 relation 的 link 丢弃、非法 npcDelta 丢弃、riskDelta 夹到 0..上限的整数；
 * - 涉及世界事实的（移动到不直连地点）不替模型选路，只是不移动，并给玩家一句轻提示；
 * - 证据按「本回合结束时」的地点与 NPC 位置做 gate，不满足的不入卷宗。
 * 每一处裁剪都记一条备注，调用方写进过程面板。这里不做任何语义判断，也不编造世界事实。
 */

export type PatchAdjustmentCode =
  | 'options_truncated'
  | 'link_dropped'
  | 'npc_delta_dropped'
  | 'risk_clamped'
  | 'move_dropped'
  | 'evidence_dropped'
  | 'scene_image_trimmed'

export interface PatchAdjustment {
  code: PatchAdjustmentCode
  /** 程序校验备注：进过程面板（可能含证据 / NPC ID，不直接给玩家看） */
  message: string
  /** 涉及世界事实的降级给玩家一句平实的轻提示；纯格式裁剪没有 */
  playerNotice?: string
}

export interface SanitizedTurnPatch {
  patch: TurnPatch
  adjustments: PatchAdjustment[]
}

export interface SanitizedStartGameInput {
  input: StartGameInput
  adjustments: PatchAdjustment[]
}

/** 「填了」= 不是 undefined / null / 空白字符串 */
function provided(value: unknown): boolean {
  if (value === undefined || value === null) return false
  return typeof value !== 'string' || value.trim().length > 0
}

function optionsWithinLimit(value: unknown, max: number, adjustments: PatchAdjustment[]): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const options = uniqueStrings(value.map((item) => (typeof item === 'string' ? item : '')))
  if (options.length <= max) return options
  adjustments.push({
    code: 'options_truncated',
    message: 'options 有 ' + options.length + ' 条，超过上限 ' + max + ' 条，只保留前 ' + max + ' 条',
  })
  return options.slice(0, max)
}

function sceneImageWithinLimit(value: unknown, adjustments: PatchAdjustment[]): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (trimmed.length <= SCENE_IMAGE_MAX_LENGTH) return trimmed
  // 按码点截，不把 emoji 截成半个代理对
  let out = ''
  for (const char of trimmed) {
    if (out.length + char.length > SCENE_IMAGE_MAX_LENGTH) break
    out += char
  }
  adjustments.push({ code: 'scene_image_trimmed', message: 'sceneImage 超过 ' + SCENE_IMAGE_MAX_LENGTH + ' 字，已截断' })
  return out
}

function sanitizeNpcDeltas(
  blueprint: CaseBlueprint,
  value: unknown,
  adjustments: PatchAdjustment[],
): NpcDeltaInput[] {
  if (!Array.isArray(value)) return []
  const out: NpcDeltaInput[] = []
  value.forEach((item: unknown, index) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : null
    const npcId = text(raw?.npcId)
    if (!raw || !npcId || !findNpc(blueprint, npcId)) {
      adjustments.push({ code: 'npc_delta_dropped', message: 'npcDeltas[' + index + '] 引用了蓝图里没有的 NPC「' + (npcId || '空') + '」，已丢弃这一条' })
      return
    }
    const rawLocation: unknown = raw.locationId
    const locationId = text(rawLocation)
    if (provided(rawLocation) && !findLocation(blueprint, locationId)) {
      adjustments.push({ code: 'npc_delta_dropped', message: 'npcDeltas[' + index + ']（' + npcId + '）的 locationId「' + String(rawLocation) + '」不在蓝图地点里，已丢弃这一条' })
      return
    }
    const rawAttitude: unknown = raw.attitude
    if (provided(rawAttitude) && !isNpcAttitude(rawAttitude)) {
      adjustments.push({ code: 'npc_delta_dropped', message: 'npcDeltas[' + index + ']（' + npcId + '）的 attitude「' + String(rawAttitude) + '」不是 cooperative / guarded / hostile / fled，已丢弃这一条' })
      return
    }
    const clean: NpcDeltaInput = { npcId }
    if (isNpcAttitude(rawAttitude)) clean.attitude = rawAttitude
    if (provided(rawLocation)) clean.locationId = locationId
    if (typeof raw.reason === 'string') clean.reason = raw.reason
    out.push(clean)
  })
  return out
}

function sanitizeRiskDelta(value: unknown, maxDelta: number, adjustments: PatchAdjustment[]): RiskDeltaInput | undefined {
  if (value === undefined || value === null) return undefined
  const upper = Math.max(0, Math.trunc(maxDelta))
  const record = typeof value === 'object' && !Array.isArray(value) ? value as { delta?: unknown; reason?: unknown } : null
  const rawDelta: unknown = record ? record.delta ?? 0 : value
  const reason = record && typeof record.reason === 'string' ? record.reason : undefined
  const delta = typeof rawDelta === 'number' ? rawDelta : Number(rawDelta)
  if (!Number.isFinite(delta)) {
    adjustments.push({ code: 'risk_clamped', message: 'riskDelta「' + String(rawDelta) + '」不是数字，按 0 处理' })
    return undefined
  }
  const clamped = Math.min(upper, Math.max(0, Math.trunc(delta)))
  if (clamped !== delta) {
    adjustments.push({
      code: 'risk_clamped',
      message: 'riskDelta=' + delta + ' 不是 0..' + upper + ' 的整数（Risk 不可降，一回合最多 +' + upper + '），按 ' + clamped + ' 处理',
    })
  }
  return reason === undefined ? { delta: clamped } : { delta: clamped, reason }
}

/** 普通回合的移动：只允许走到直接相连的地点；否则不移动（不替模型选路），并给玩家轻提示。 */
function sanitizeMove(
  state: GameState,
  blueprint: CaseBlueprint,
  value: unknown,
  adjustments: PatchAdjustment[],
): string | undefined {
  const targetId = text(value)
  if (!targetId) return undefined
  const target = findLocation(blueprint, targetId)
  if (!target) {
    adjustments.push({
      code: 'move_dropped',
      message: 'sceneLocationId「' + targetId + '」不在蓝图地点里，位置不变',
      playerNotice: '叙事里提到的去向不在这次的地图上，你的位置没有改变。',
    })
    return undefined
  }
  if (target.id === state.currentLocationId) return target.id
  const current = state.currentLocationId ? findLocation(blueprint, state.currentLocationId) : undefined
  if (!current) {
    adjustments.push({ code: 'move_dropped', message: '当前地点「' + String(state.currentLocationId) + '」不在蓝图里，本回合不移动' })
    return undefined
  }
  if (!current.connectedIds.includes(target.id)) {
    adjustments.push({
      code: 'move_dropped',
      message: 'sceneLocationId：' + current.id + ' → ' + target.id + ' 不直接相连，位置不变（一回合只能走到相邻地点）',
      playerNotice: '「' + current.name + '」和「' + target.name + '」不直接相连，这一回合你仍在「' + current.name + '」；可以先去相邻的地点再过去。',
    })
    return undefined
  }
  return target.id
}

function sanitizeEvidenceIds(
  gateState: GameState,
  blueprint: CaseBlueprint,
  value: unknown,
  adjustments: PatchAdjustment[],
): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const unknownIds: string[] = []
  const lockedIds: string[] = []
  for (const evidenceId of uniqueStrings(value.filter((item): item is string => typeof item === 'string'))) {
    if (!findKeyEvidence(blueprint, evidenceId)) unknownIds.push(evidenceId)
    else if (!isEvidenceUnlockable(gateState, blueprint, evidenceId, gateState.currentLocationId)) lockedIds.push(evidenceId)
    else out.push(evidenceId)
  }
  if (unknownIds.length > 0) {
    adjustments.push({ code: 'evidence_dropped', message: 'unlockedEvidenceIds 里有蓝图没有的证据 ID：' + unknownIds.join(', ') + '，已丢弃' })
  }
  if (lockedIds.length > 0) {
    adjustments.push({
      code: 'evidence_dropped',
      message: '证据 ' + lockedIds.join(', ') + ' 的获取条件（所在地点 / 在场 NPC / 前置证据）在本回合结束时不满足，没有记入卷宗',
    })
  }
  return out
}

function sanitizeLinks(value: unknown, visibleIds: ReadonlySet<string>, adjustments: PatchAdjustment[]): LinkInput[] {
  if (!Array.isArray(value)) return []
  const out: LinkInput[] = []
  value.forEach((item: unknown, index) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : null
    if (!raw) {
      adjustments.push({ code: 'link_dropped', message: 'links[' + index + '] 不是对象，已丢弃' })
      return
    }
    const relation: unknown = raw.relation
    if (!isEvidenceLinkRelation(relation)) {
      adjustments.push({ code: 'link_dropped', message: 'links[' + index + '].relation「' + String(relation) + '」不是 支撑 / 矛盾 / 关联，已丢弃这条关联' })
      return
    }
    const fromId = text(raw.fromId)
    const toId = text(raw.toId)
    if (!visibleIds.has(fromId) || !visibleIds.has(toId)) {
      adjustments.push({ code: 'link_dropped', message: 'links[' + index + ']（' + (fromId || '空') + ' → ' + (toId || '空') + '）指向的不是已发现证据或笔记，已丢弃' })
      return
    }
    out.push(typeof raw.note === 'string' ? { fromId, toId, relation, note: raw.note } : { fromId, toId, relation })
  })
  return out
}

/**
 * 行动回合的结构化字段裁剪：返回一份 reducer 不会因「小越界」失败的 patch，以及每一处裁剪的备注。
 * body / notes / suspicions / resolvedSuspicions 原样透传（由调用方与 reducer 处理）。
 */
export function sanitizeTurnPatch(
  state: GameState,
  blueprint: CaseBlueprint,
  patch: TurnPatch,
  options: { maxRiskDelta?: number } = {},
): SanitizedTurnPatch {
  const adjustments: PatchAdjustment[] = []
  const next: TurnPatch = { ...patch }
  if (patch.options !== undefined) next.options = optionsWithinLimit(patch.options, 4, adjustments)
  if (patch.sceneImage !== undefined) next.sceneImage = sceneImageWithinLimit(patch.sceneImage, adjustments)
  next.npcDeltas = sanitizeNpcDeltas(blueprint, patch.npcDeltas, adjustments)
  next.riskDelta = sanitizeRiskDelta(patch.riskDelta, options.maxRiskDelta ?? 1, adjustments)
  next.sceneLocationId = sanitizeMove(state, blueprint, patch.sceneLocationId, adjustments)
  // 证据 gate 与 reducer 一致：本回合结束时玩家所在地点 + 已应用 npcDeltas 的 NPC 位置
  const gateState = turnGateState(state, blueprint, next.npcDeltas, next.sceneLocationId ?? state.currentLocationId)
  const unlockedEvidenceIds = sanitizeEvidenceIds(gateState, blueprint, patch.unlockedEvidenceIds, adjustments)
  next.unlockedEvidenceIds = unlockedEvidenceIds
  const visibleIds = new Set<string>([
    ...Object.keys(state.discoveredEvidence),
    ...state.notes.map((note) => note.id),
    ...unlockedEvidenceIds,
  ])
  next.links = sanitizeLinks(patch.links, visibleIds, adjustments)
  return { patch: next, adjustments }
}

/** 开场的结构化字段裁剪：选项截到 4 条、起始地点必须存在、首批证据按开场所在地点做 gate。 */
export function sanitizeStartGameInput(
  state: GameState,
  blueprint: CaseBlueprint,
  input: StartGameInput,
): SanitizedStartGameInput {
  const adjustments: PatchAdjustment[] = []
  const next: StartGameInput = { ...input }
  next.options = optionsWithinLimit(input.options, 4, adjustments) ?? []
  if (input.sceneImage !== undefined) next.sceneImage = sceneImageWithinLimit(input.sceneImage, adjustments)
  if (input.sceneLocationId !== undefined) {
    const requested = text(input.sceneLocationId)
    if (requested && findLocation(blueprint, requested)) {
      next.sceneLocationId = requested
    } else {
      if (requested) adjustments.push({ code: 'move_dropped', message: '开场 sceneLocationId「' + requested + '」不在蓝图地点里，从初始地点开场' })
      next.sceneLocationId = undefined
    }
  }
  const base = createInitialGameState(blueprint, state.difficulty)
  const gateState: GameState = { ...base, currentLocationId: next.sceneLocationId ?? blueprint.premise.initialLocationId }
  next.unlockedEvidenceIds = sanitizeEvidenceIds(gateState, blueprint, input.unlockedEvidenceIds, adjustments)
  return { input: next, adjustments }
}

/* ------------------------------------------------------------------ */
/* 开场：start_game                                                    */
/* ------------------------------------------------------------------ */

export function applyStartGame(state: GameState, blueprint: CaseBlueprint, input: StartGameInput): GameState {
  const body = requireText(input?.body, 'invalid_body', '开场 body')
  const options = normalizeOptions(input?.options, 1, 4)
  validateSceneImage(input?.sceneImage)
  const initialLocation = findLocation(blueprint, blueprint.premise.initialLocationId)
  if (!initialLocation) fail('invalid_scene_location', '蓝图初始地点不存在：' + blueprint.premise.initialLocationId)

  let currentLocationId = initialLocation.id
  let currentLocation = initialLocation
  if (input?.sceneLocationId !== undefined) {
    const requested = findLocation(blueprint, input.sceneLocationId)
    if (!requested) fail('invalid_scene_location', 'start_game.sceneLocationId 不存在：' + input.sceneLocationId)
    currentLocationId = requested.id
    currentLocation = requested
  }

  const base = createInitialGameState(blueprint, state.difficulty)
  const gateState: GameState = { ...base, currentLocationId, sceneName: currentLocation.name, sceneDesc: currentLocation.publicDesc }
  const discoveredEvidence = mergeEvidenceIds({}, normalizeEvidenceIds(input?.unlockedEvidenceIds), blueprint, 'opening', '开场', gateState)
  const notes = buildNotes([], asArray(input?.notes ?? [], 'invalid_note', 'notes') as NoteInput[], 'opening', 'note-open')
  const suspicions = buildSuspicions(
    [],
    asArray(input?.suspicions ?? [], 'invalid_suspicion', 'suspicions') as SuspicionInput[],
    'susp-open',
  )
  // base 以 premise.initialLocationId 为起点推导过 visited/met；开场若显式选了另一个地点，
  // 必须从「实际开场地点」重新推导，不能把没去过的初始地点与那里的 NPC 带进玩家视图。
  const visitedLocationIds = [currentLocationId]
  const npcStates: Record<string, NpcRuntimeState> = {}
  for (const [npcId, runtime] of Object.entries(base.npcStates)) {
    npcStates[npcId] = {
      ...runtime,
      recentNotes: [...runtime.recentNotes],
      met: runtime.locationId === currentLocationId,
    }
  }

  return {
    ...base,
    phase: 'playing',
    caseBlueprint: blueprint,
    currentLocationId,
    sceneName: currentLocation.name,
    sceneDesc: currentLocation.publicDesc,
    risk: 0,
    maxRisk: blueprint.riskRules.maxRisk,
    lastRiskReason: null,
    npcStates,
    discoveredEvidence,
    notes,
    suspicions,
    links: [],
    options,
    mindPalace: createEmptyMindPalace(),
    lastText: body,
    lastAction: '',
    turnCount: 0,
    ending: null,
    visitedLocationIds,
  }
}

/* ------------------------------------------------------------------ */
/* 行动回合：submit_turn                                               */
/* ------------------------------------------------------------------ */

export function applyTurnPatch(state: GameState, blueprint: CaseBlueprint, patch: TurnPatch, ctx: TurnContext): GameState {
  if (state.phase !== 'playing') fail('invalid_phase', '只有 playing 阶段可以提交行动回合')
  if (state.ending) fail('already_ended', '已有结局，不能继续提交行动回合')
  const turnNumber = requireTurnNumber(ctx?.turnNumber)
  const turnId = requireTurnId(ctx?.turnId)
  validateSceneImage(patch?.sceneImage)

  const body = patch?.body === undefined ? state.lastText : requireText(patch.body, 'invalid_body', '回合 body')
  const options = patch?.options === undefined ? [...state.options] : normalizeOptions(patch.options, 0, 4)
  const evidenceIds = normalizeEvidenceIds(patch?.unlockedEvidenceIds)
  const npcDeltas = asArray(patch?.npcDeltas ?? [], 'invalid_npc_delta', 'npcDeltas') as NpcDeltaInput[]
  const gateLocationId = patch?.sceneLocationId !== undefined ? patch.sceneLocationId : state.currentLocationId
  const gateState = turnGateState(state, blueprint, npcDeltas, gateLocationId)
  const discoveredEvidence = mergeEvidenceIds(
    state.discoveredEvidence,
    evidenceIds,
    blueprint,
    turnId,
    '第' + turnNumber + '回合',
    gateState,
  )

  const notes = buildNotes(
    state.notes,
    asArray(patch?.notes ?? [], 'invalid_note', 'notes') as NoteInput[],
    turnId,
    'note-' + turnId.replace(/[^a-zA-Z0-9_-]/g, '_'),
  )
  const suspiciousBase = buildSuspicions(
    state.suspicions,
    asArray(patch?.suspicions ?? [], 'invalid_suspicion', 'suspicions') as SuspicionInput[],
    'susp-' + turnId.replace(/[^a-zA-Z0-9_-]/g, '_'),
  )
  const suspicions = resolveSuspicions(
    suspiciousBase,
    asArray(patch?.resolvedSuspicions ?? [], 'invalid_suspicion', 'resolvedSuspicions') as ResolvedSuspicionInput[],
  )

  const visibleLinkIds = new Set<string>([
    ...Object.keys(discoveredEvidence),
    ...notes.map((note) => note.id),
  ])
  const links = buildLinks(
    state.links,
    asArray(patch?.links ?? [], 'invalid_link', 'links') as LinkInput[],
    visibleLinkIds,
  )

  let currentLocationId = state.currentLocationId
  let sceneName = state.sceneName
  let sceneDesc = state.sceneDesc
  let visitedLocationIds = [...state.visitedLocationIds]
  let npcStates = applyNpcDeltas(
    state.npcStates,
    blueprint,
    npcDeltas,
    currentLocationId,
  )
  if (patch?.sceneLocationId !== undefined) {
    const moved = moveToLocation({ ...state, npcStates }, blueprint, patch.sceneLocationId)
    currentLocationId = moved.currentLocationId
    sceneName = moved.sceneName
    sceneDesc = moved.sceneDesc
    visitedLocationIds = moved.visitedLocationIds
    npcStates = moved.npcStates
  }

  // 普通回合只允许 0/1；回弹阶段由调用方传入 maxRisk。
  const riskPatch = parseRiskDelta(patch?.riskDelta, ctx?.maxRiskDelta ?? 1)
  const nextRisk = clampRisk(state.risk + riskPatch.delta, state.maxRisk)
  const maxed = state.maxRisk > 0 && nextRisk >= state.maxRisk
  const privateReason = ctx?.riskReasonPrivate === true
  const lastRiskReason = riskPatch.delta !== 0
    ? (privateReason ? REBOUND_RISK_REASON : riskPatch.reason || state.lastRiskReason || '现场行为触发警戒')
    : state.lastRiskReason
  // 回弹路径的理由可能含真相：结局摘要只用中性文案，不拼括号理由
  const ending = maxed ? makeSocialFailEnding(privateReason ? null : lastRiskReason, blueprint) : state.ending
  const phase = maxed ? 'ended' : 'playing'

  return {
    ...state,
    phase,
    currentLocationId,
    sceneName,
    sceneDesc,
    risk: nextRisk,
    lastRiskReason,
    npcStates,
    discoveredEvidence,
    notes,
    suspicions,
    links,
    options: maxed ? [] : options,
    lastText: body,
    lastAction: ctx?.playerAction === undefined ? state.lastAction : text(ctx.playerAction),
    turnCount: turnNumber,
    ending,
    visitedLocationIds,
  }
}

/* ------------------------------------------------------------------ */
/* 思维殿堂：feedback_mind_palace                                      */
/* ------------------------------------------------------------------ */

export function applyMindPalace(state: GameState, input: MindPalaceInput): GameState {
  if (state.phase !== 'playing') fail('invalid_phase', '只有 playing 阶段可以进行推理复盘')
  if (state.ending) fail('already_ended', '已有结局，不能继续推理复盘')
  const mode = input?.mode
  if (mode !== 'guide' && mode !== 'correct' && mode !== 'complete') {
    fail('invalid_verdict', 'mindPalace.mode 必须是 guide / correct / complete')
  }
  const feedback = requireText(input?.feedback, 'invalid_verdict', 'mindPalace.feedback')
  const turnId = requireTurnId(input?.turnId)
  const hypothesis = text(input?.hypothesis)
  return {
    ...state,
    mindPalace: {
      mode,
      feedback,
      history: [...state.mindPalace.history, { hypothesis, mode, feedback, turnId }],
    },
  }
}

/* ------------------------------------------------------------------ */
/* 终局裁决：submit_verdict                                            */
/* ------------------------------------------------------------------ */

export function applyVerdict(state: GameState, blueprint: CaseBlueprint, verdict: VerdictInput): GameState {
  if (state.phase !== 'playing') fail('invalid_phase', '只有 playing 阶段可以提交终局裁决')
  if (state.ending) fail('already_ended', '已有结局，不能重复提交终局裁决')
  if (!isEndingOutcome(verdict?.outcome)) fail('invalid_verdict', 'verdict.outcome 非法')

  // 证据门控与 planVerdict / confirmVerdict 共用同一份纯函数，避免两份判断漂移。
  const gate = evaluateEvidenceGate({
    state,
    blueprint,
    citedEvidenceIds: verdict.citedEvidenceIds,
    requiresProof: verdict.outcome === 'win',
  })
  const socialFail = verdict.outcome === 'social_fail'
  const outcome: EndingOutcome = socialFail || gate.evidenceOk ? verdict.outcome : 'lose_insufficient'
  const endingCopy = endingCopyFor(blueprint.caseType, blueprint.npcs.length, outcome)
  // 失败结局的 summary 只用中性文案：judge.reason 可能含真凶/缺失证据，
  // 只允许进 journal 与过程面板，绝不写进结局摘要或后日谈输入。
  const summary = outcome === 'win' ? text(verdict.summary) || endingCopy.summary : endingCopy.summary
  const missingEvidenceIds = normalizeEvidenceIds(verdict.missingEvidenceIds ?? []).filter((id) =>
    blueprint.keyEvidence.some((item) => item.id === id),
  )
  const ending: EndingInfo = {
    outcome,
    title: endingCopy.title,
    summary,
    epilogueText: text(verdict.epilogueText),
    missedEvidenceIds: missingEvidenceIds,
    truthRevealedToPlayer: false,
  }
  return {
    ...state,
    phase: 'ended',
    ending,
    options: [],
  }
}

/* ------------------------------------------------------------------ */
/* 指认失败回弹                                                        */
/* ------------------------------------------------------------------ */

/**
 * 只累加「指认被驳回」次数。
 *
 * 不碰 risk / turnCount / options / ending：
 * - Risk 由 applyTurnPatch 按后果 AI 给的 riskDelta 落地；
 * - turnCount 也只在 applyTurnPatch 里 +1，避免同一个回弹回合被记两次。
 */
export function applyFailedAccusation(state: GameState): GameState {
  if (state.phase !== 'playing') fail('invalid_phase', '只有 playing 阶段可以记录指认失败')
  if (state.ending) fail('already_ended', '已有结局，不能记录指认失败')
  const previous = Number.isFinite(state.failedAccusationCount)
    ? Math.max(0, Math.trunc(state.failedAccusationCount))
    : 0
  return { ...state, failedAccusationCount: previous + 1 }
}

/**
 * 后果 AI 判定「当场结案」：落 lose_wrong_target。
 *
 * 不重新跑证据门控——进入回弹前 planVerdict 已经确认证据面成立；
 * summary 只用中性 endingCopy，judge.reason / riskDelta.reason 不进结局摘要。
 */
export function applyAccusationCaseClosed(state: GameState, blueprint: CaseBlueprint): GameState {
  if (state.phase !== 'playing') fail('invalid_phase', '只有 playing 阶段可以因指认失败结案')
  if (state.ending) fail('already_ended', '已有结局，不能重复结案')
  const copy = endingCopyFor(blueprint.caseType, blueprint.npcs.length, 'lose_wrong_target')
  const ending: EndingInfo = {
    outcome: 'lose_wrong_target',
    title: copy.title,
    summary: copy.summary,
    epilogueText: '',
    missedEvidenceIds: [],
    truthRevealedToPlayer: false,
  }
  return { ...state, phase: 'ended', ending, options: [] }
}

/* ------------------------------------------------------------------ */
/* 回合标记清理                                                        */
/* ------------------------------------------------------------------ */

export function clearTurnFlags(state: GameState): GameState {
  const discoveredEvidence: Record<string, DiscoveredEvidence> = {}
  for (const [evidenceId, evidence] of Object.entries(state.discoveredEvidence)) {
    discoveredEvidence[evidenceId] = { ...evidence, isNew: false }
  }
  return {
    ...state,
    discoveredEvidence,
    notes: state.notes.map((note) => ({ ...note, isNew: false })),
    suspicions: state.suspicions.map((suspicion) => ({ ...suspicion, isNew: false })),
    links: state.links.map((link) => ({ ...link, isNew: false })),
  }
}
