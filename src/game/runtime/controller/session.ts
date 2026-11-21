/**
 * 游戏控制器 · 会话工具：journal 记账、日志、提示词取用、新建会话、transcript / checkpoint 落盘。
 * 从 game-controller.ts 原样拆出。
 */

import { flowAppend, turnAppend } from '../../../log'
import type { CaseBlueprint } from '../../domain/blueprint'
import type { TurnCheckpoint } from '../../domain/checkpoint'
import { createInitialGameState, type GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'
import { toPlayerView } from '../../engine/projection'
import { type GameToolDef, getStageToolDefs } from '../../engine/tool-defs'
import {
  diffJson,
  inheritJournalForRun,
  type JournalCall,
  type JournalEvent,
  type JournalEventKind,
  type JournalStepType,
  type JournalTurn,
} from '../../governance/journal'
import { getPromptText } from '../../prompts/overrides'
import { getCaseStore } from '../checkpoints'
import type { GameCallbacks, GameJournal, GameSession, StageResult, ValidationReport } from './types'

export function reportStage(callbacks: GameCallbacks, stage: string, result: StageResult): void {
  try {
    callbacks.onStageResult?.(stage, result)
  } catch (error) {
    console.warn('[game] onStageResult 回调失败：', error instanceof Error ? error.message : error)
  }
}

export function reportValidation(callbacks: GameCallbacks, report: ValidationReport): void {
  try {
    callbacks.onValidation?.(report)
  } catch (error) {
    console.warn('[game] onValidation 回调失败：', error instanceof Error ? error.message : error)
  }
}

export function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState
}

/** 把权威状态转成可 JSON 序列化的普通对象（journal 只存快照，不持有领域引用）。 */
function jsonState(state: GameState): Record<string, unknown> {
  return JSON.parse(JSON.stringify(state)) as Record<string, unknown>
}

/** store 的 onCall 与测试共用：append 后替换 container，避免多处共享同一数组引用。 */
export function appendJournalCall(session: GameSession, call: JournalCall): void {
  session.journal = { ...session.journal, calls: [...session.journal.calls, call] }
}

/** 记录非 LLM 事件（选场景/选难度/确认主张/分支/归档）。 */
export function recordJournalEvent(
  session: GameSession,
  kind: JournalEventKind,
  label: string,
  detail: Record<string, unknown> = {},
  turnId?: string,
): JournalEvent {
  const event: JournalEvent = {
    runId: session.runId,
    ...(turnId ? { turnId } : {}),
    ts: nowIso(),
    kind,
    label,
    ...(Object.keys(detail).length > 0 ? { detail } : {}),
  }
  session.journal = { ...session.journal, events: [...session.journal.events, event] }
  return event
}

/** 分支继承：把父分支在分叉点之前的调用/回合/事件复制给新分支，并改成新 runId 供复盘过滤。 */
export function inheritJournal(journal: GameJournal, cutoffIso: string, runId: string): GameJournal {
  return inheritJournalForRun(journal, cutoffIso, runId)
}

/** 归档事件：UI 导出档案时调用（不改变游戏状态）。 */
export function recordArchiveEvent(session: GameSession, label: string, detail: Record<string, unknown> = {}): JournalEvent {
  return recordJournalEvent(session, 'archive', label, detail)
}

interface JournalTurnInput {
  turnId: string
  turnNumber: number
  stepType: JournalStepType
  action: string
  body: string
  options: string[]
  stateBefore: GameState
  stateAfter: GameState
  ending?: string | null
}

/** 写入一个可复盘步骤；stateDiff 由通用 JSON diff 生成，不依赖旧 GameState 类型。 */
export function recordJournalTurn(session: GameSession, input: JournalTurnInput): JournalTurn {
  const stateBefore = jsonState(input.stateBefore)
  const stateAfter = jsonState(input.stateAfter)
  const turn: JournalTurn = {
    runId: session.runId,
    turnId: input.turnId,
    turnNumber: Number.isFinite(input.turnNumber) ? input.turnNumber : session.state.turnCount,
    stepType: input.stepType,
    action: input.action,
    body: input.body,
    options: [...input.options],
    stateBefore,
    stateAfter,
    stateDiff: diffJson(stateBefore, stateAfter),
    ending: input.ending ?? input.stateAfter.ending?.outcome ?? null,
    ts: nowIso(),
  }
  session.journal = { ...session.journal, turns: [...session.journal.turns, turn] }
  return turn
}

export function logTurn(session: GameSession, before: GameState, after: GameState, action: string, options: string[]): void {
  try {
    const last = session.transcript[session.transcript.length - 1]
    void turnAppend({
      ts: nowIso(),
      runId: session.runId,
      turnId: last?.turnId,
      turn: after.turnCount,
      phase: after.phase,
      action,
      options,
      caseName: session.blueprint?.caseName ?? session.selectedCaseName ?? '',
      sceneName: after.sceneName,
      difficulty: after.difficulty,
      ending: after.ending?.outcome ?? null,
      stateBefore: before,
      stateAfter: after,
    })
  } catch {
    // 日志 fail-open
  }
}

export function logFlow(session: GameSession, stage: string, status: string, extra: Record<string, unknown> = {}): void {
  try {
    void flowAppend({
      ts: nowIso(),
      runId: session.runId,
      turnId: session.transcript[session.transcript.length - 1]?.turnId,
      turn: session.state.turnCount,
      stage,
      status,
      caseName: session.blueprint?.caseName ?? session.selectedCaseName ?? '',
      sceneName: session.state.sceneName,
      ...extra,
    })
  } catch {
    // 日志 fail-open
  }
}

export function id(prefix: string): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

export function nowIso(): string {
  return new Date().toISOString()
}

export function hashText(value: string): string {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

/** 测试/诊断用：当前生效的提示词（治理覆盖优先，其次默认）；未知 id 抛错。 */
export function promptText(id: string): string {
  return getPromptText(id)
}

export function skeleton(): string {
  return promptText('engine-skeleton') + '\n\n' + promptText('gm-rules')
}

/** 阶段实际下发的工具（含阶段专属 Schema）；过程面板记录的就是这一份。 */
export function stageTools(stage: string): GameToolDef[] {
  return getStageToolDefs(stage)
}

export function noteInputs(value: unknown): Array<{ category?: string; text: string }> {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    if (typeof item === 'string') return { text: item }
    if (item && typeof item === 'object') {
      const raw = item as { category?: unknown; text?: unknown }
      return { category: raw.category === undefined ? undefined : String(raw.category), text: String(raw.text ?? '') }
    }
    return { text: '' }
  }).filter((item) => item.text.trim().length > 0)
}

export function suspicionInputs(value: unknown): Array<{ text: string }> {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    if (typeof item === 'string') return { text: item }
    if (item && typeof item === 'object') return { text: String((item as { text?: unknown }).text ?? '') }
    return { text: '' }
  }).filter((item) => item.text.trim().length > 0)
}

function emptyLobbyBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-lobby',
    caseType: 'mystery',
    caseName: '',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: { sceneName: '', sceneDesc: '', openingHook: '', initialLocationId: 'loc-1' },
    worldTruth: { summary: '', coreMechanism: '', motiveOrRootCause: '', timeline: [] },
    locations: [{ id: 'loc-1', name: '', publicDesc: '', hiddenDetails: '', connectedIds: [] }],
    npcs: [],
    keyEvidence: [],
    riskRules: { maxRisk: 3, protectedActions: [], triggers: [] },
    verdictSpec: { target: '', coreConclusion: '', validProofPaths: [], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '', mechanismTag: '', twistTag: '' },
  }
}

export function newGameSession(): GameSession {
  const blueprint = emptyLobbyBlueprint()
  const state = createInitialGameState(blueprint, null)
  state.phase = 'lobby'
  state.caseBlueprint = null
  state.currentLocationId = null
  state.visitedLocationIds = []
  state.sceneName = ''
  state.sceneDesc = ''
  state.options = []
  return {
    runId: id('run'),
    store: getCaseStore(),
    caseInstanceId: null,
    branchId: null,
    state,
    blueprint: null,
    selectedCaseName: null,
    selectedGenreHint: null,
    selectedPlayerHook: null,
    customPremise: null,
    transcript: [],
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: 0,
    accusationSeq: 0,
    checkpoints: [],
    manifest: null,
    tropeHistory: [],
    historyTopics: '',
    journal: { calls: [], turns: [], events: [] },
  }
}

export function playerView(session: GameSession) {
  if (!session.blueprint) return null
  return toPlayerView({ blueprint: session.blueprint, state: session.state })
}

export function appendTranscript(
  session: GameSession,
  stepType: TranscriptEntry['stepType'],
  playerInput: string,
  narratorBody: string,
  explicitTurnId?: string,
): TranscriptEntry {
  const seq = ++session.turnSeq
  const entry: TranscriptEntry = {
    turnId: explicitTurnId ?? session.runId + ':' + stepType + ':' + seq,
    stepType,
    turnSeq: seq,
    playerInput,
    narratorBody,
    timestamp: nowIso(),
  }
  session.transcript = [...session.transcript, entry]
  return entry
}

export function checkpoint(session: GameSession, stepType: TurnCheckpoint['stepType'], turnNumber: number, actionSummary: string, stepTurnId?: string): TurnCheckpoint {
  const created: TurnCheckpoint = {
    turnId: stepTurnId ?? session.runId + ':checkpoint:' + (session.checkpoints.length + 1),
    parentTurnId: session.checkpoints[session.checkpoints.length - 1]?.turnId ?? null,
    stepType,
    turnNumber,
    actionSummary,
    gameState: JSON.parse(JSON.stringify(session.state)) as GameState,
    transcriptLength: session.transcript.length,
    createdAt: nowIso(),
  }
  session.checkpoints = [...session.checkpoints, created]
  return created
}

/** 本地 append 后同步到仓库；仓库失败只记日志，不破坏已提交的运行时状态。 */
export function persistStep(session: GameSession, entry: TranscriptEntry, cp: TurnCheckpoint): void {
  if (!session.caseInstanceId || !session.branchId) return
  try {
    session.store.appendCheckpoint(session.caseInstanceId, session.branchId, cp, entry)
  } catch (error) {
    console.warn('[game] checkpoint 持久化失败：', error instanceof Error ? error.message : error)
  }
}
