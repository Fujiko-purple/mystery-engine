/**
 * V4 确定性状态归约器（纯函数）。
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
  trustDelta?: number
  hostilityDelta?: number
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
}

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
  if (raw.length > max) fail('invalid_options', 'options 最多 ' + max + ' 条')
  const options = uniqueStrings(raw.map((item) => (typeof item === 'string' ? item : '')))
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

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.trunc(value)))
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
    return caseType === 'daily' || npcCount === 0
      ? { title: '结论有误', summary: '你的结论与事情原委不符。' }
      : { title: '指认有误', summary: '指认对象或核心结论与真相不符。' }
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

/** 证据是否有可用的显式 gate；旧蓝图/无 gate 路径一律放行（软路径）。 */
function canUnlockEvidence(definition: KeyEvidence, state: GameState): boolean {
  const paths = definition.accessPaths ?? []
  if (paths.length === 0) return true
  if (paths.some((path) => !hasExplicitAccessGate(path))) return true
  return paths.some((path) => accessPathSatisfied(path, state))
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

function buildLinks(
  existing: readonly EvidenceLink[],
  inputs: readonly LinkInput[],
  visibleIds: ReadonlySet<string>,
): EvidenceLink[] {
  const links = existing.map((link) => ({ ...link }))
  const seen = new Set(links.map((link) => [link.fromId, link.toId, link.relation, link.note].join('|')))
  for (const [index, input] of inputs.entries()) {
    const fromId = requireText(input?.fromId, 'invalid_link', 'links[' + index + '].fromId')
    const toId = requireText(input?.toId, 'invalid_link', 'links[' + index + '].toId')
    if (!visibleIds.has(fromId)) fail('invalid_link', 'links[' + index + '].fromId 不是已发现证据或笔记：' + fromId)
    if (!visibleIds.has(toId)) fail('invalid_link', 'links[' + index + '].toId 不是已发现证据或笔记：' + toId)
    const relation = input?.relation
    if (!isEvidenceLinkRelation(relation)) fail('invalid_link', 'links[' + index + '].relation 非法：' + String(relation))
    const note = text(input?.note)
    const key = [fromId, toId, relation, note].join('|')
    if (seen.has(key)) continue
    seen.add(key)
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
    trust: 50,
    hostility: 0,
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
    const trustDelta = delta.trustDelta ?? 0
    const hostilityDelta = delta.hostilityDelta ?? 0
    if (!Number.isInteger(trustDelta)) fail('invalid_npc_delta', 'npcDeltas[' + index + '].trustDelta 必须是整数')
    if (!Number.isInteger(hostilityDelta)) fail('invalid_npc_delta', 'npcDeltas[' + index + '].hostilityDelta 必须是整数')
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
      trust: clampPercent(previous.trust + trustDelta),
      hostility: clampPercent(previous.hostility + hostilityDelta),
      locationId,
      met: previous.met === true || locationId === currentLocationId,
      recentNotes,
    }
  }
  return next
}

function parseRiskDelta(value: unknown): { delta: number; reason: string } {
  if (value === undefined || value === null) return { delta: 0, reason: '' }
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < 0 || value > 1) {
      fail('invalid_risk_delta', 'riskDelta 只能是 0 / 1 的整数（Risk 不可降）')
    }
    return { delta: value, reason: '' }
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value as { delta?: unknown; reason?: unknown }
    const delta = record.delta ?? 0
    if (!Number.isInteger(delta) || (delta as number) < 0 || (delta as number) > 1) {
      fail('invalid_risk_delta', 'riskDelta.delta 只能是 0 / 1 的整数（Risk 不可降）')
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
  const visitedLocationIds = uniqueStrings([...base.visitedLocationIds, currentLocationId])
  const npcStates: Record<string, NpcRuntimeState> = {}
  for (const [npcId, runtime] of Object.entries(base.npcStates)) {
    npcStates[npcId] = {
      ...runtime,
      recentNotes: [...runtime.recentNotes],
      met: runtime.met === true || runtime.locationId === currentLocationId,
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
  // 同一回合 NPC 可以移动到玩家所在地点再交出证据；用移动后的 NPC 位置做 gate。
  const gateNpcStates = npcDeltas.length > 0
    ? applyNpcDeltas(state.npcStates, blueprint, npcDeltas, gateLocationId)
    : state.npcStates
  const gateState: GameState = { ...state, currentLocationId: gateLocationId, npcStates: gateNpcStates }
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

  const riskPatch = parseRiskDelta(patch?.riskDelta)
  const nextRisk = clampRisk(state.risk + riskPatch.delta, state.maxRisk)
  const maxed = state.maxRisk > 0 && nextRisk >= state.maxRisk
  const lastRiskReason = riskPatch.delta !== 0 ? riskPatch.reason || state.lastRiskReason || '现场行为触发警戒' : state.lastRiskReason
  const ending = maxed ? makeSocialFailEnding(lastRiskReason, blueprint) : state.ending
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

  const discoveredIds = new Set(Object.keys(state.discoveredEvidence))
  const cited = normalizeEvidenceIds(verdict.citedEvidenceIds ?? [])
  const validCited = cited.filter((id) => discoveredIds.has(id))
  const invalidCited = cited.length !== validCited.length

  const coreEvidenceIds = blueprint.keyEvidence.filter((item) => !item.isRedHerring).map((item) => item.id)
  const discoveredCoreCount = coreEvidenceIds.filter((id) => discoveredIds.has(id)).length
  // 「0 核心证据直接强行终局」必须被硬拦截（蓝图验收矩阵）；最小硬底线从 1 起。
  const floor = Math.max(1, Math.trunc(blueprint.verdictSpec.minEvidenceFloor || 0))
  const evidenceOk = !invalidCited && validCited.length >= floor && discoveredCoreCount >= floor

  const socialFail = verdict.outcome === 'social_fail'
  const outcome: EndingOutcome = socialFail || evidenceOk ? verdict.outcome : 'lose_insufficient'
  const endingCopy = endingCopyFor(blueprint.caseType, blueprint.npcs.length, outcome)
  const summary = text(verdict.summary) || endingCopy.summary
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
