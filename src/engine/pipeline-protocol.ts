/**
 * Game State Machine ↔ Pipeline Runtime 的暂停/恢复协议(纯逻辑)。
 *
 * 游戏主状态机仍由 GamePhase 驱动固定入口;PipelineRuntime 只负责已接入的
 * 真相段。两者交界处只有两件事:
 * 1. Runtime 返回 waiting 时,把 checkpoint + gate 挂到 session.pipelinePause;
 * 2. 玩家决定后,状态机必须确认 phase 仍停在 truth 阶段(difficulty-select),
 *    再调用 resumeGenerateTruth 恢复;phase 已推进则说明 checkpoint 过期。
 *
 * 本模块不依赖 React/LLM,可被 Node 测试直接导入。
 */

import type { GamePhase, GameState } from './types'
import type { LlmMessage } from './llm'
import type { HumanGateRequest } from '../governance/pipeline-types'
import type { PipelineCheckpoint } from '../governance/pipeline-runtime'

/** 状态机关注的流程段(比 StageExecutor 更粗,用于 phase 对照)。 */
export type GameFlowStage = 'scene_generate' | 'scene_select' | 'truth' | 'opening' | 'turn' | 'reasoning' | 'accuse' | 'archive'

/** GamePhase → 当前状态机入口所属阶段。 */
export const GAME_PHASE_STAGE: Record<GamePhase, GameFlowStage> = {
  lobby: 'scene_generate',
  'scene-select': 'scene_generate',
  'difficulty-select': 'truth',
  playing: 'turn',
  'final-call': 'accuse',
  ended: 'accuse',
}

export function stageForPhase(phase: GamePhase): GameFlowStage {
  return GAME_PHASE_STAGE[phase]
}

/** Runtime 暂停点:与 GameSession.pipelinePause 同构。 */
export interface PipelinePauseState {
  checkpoint: PipelineCheckpoint
  gate: HumanGateRequest
}

export function isPipelinePaused(session: { pipelinePause?: PipelinePauseState }): boolean {
  return !!session.pipelinePause
}

/**
 * 真相流程只能在 difficulty-select(真相预生成)阶段恢复。
 * 其他 phase 说明状态机已经推进/重开,checkpoint 不再适用。
 */
export function truthResumePhaseError(phase: GamePhase): string | null {
  return phase === 'difficulty-select' ? null : `当前游戏阶段(${phase})不能恢复真相流程;请重新选择难度`
}

/* ---------------- 暂停快照(localStorage 可注入) ---------------- */

/** 真相 HumanGate 的本地暂停快照键。 */
export const TRUTH_PAUSE_STORAGE_KEY = 'mystery-truth-pause-v1'

/** 可被测试替换的最小 Storage 接口。 */
export interface TruthPauseStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * 暂停快照:保存恢复所需的最小会话切片。
 * gate 单独保存给 UI/排查;checkpoint 是 PipelineRuntime 恢复真相段所需的数据。
 */
export interface TruthPauseSnapshot {
  state: GameState
  messages: LlmMessage[]
  runId: string
  turnSeq: number
  gate: HumanGateRequest
  pausedAt: number
  checkpoint: PipelineCheckpoint
}

/** 只依赖会话结构,避免 store/game 循环依赖。 */
export interface TruthPauseSession {
  state: GameState
  messages: LlmMessage[]
  runId: string
  turnSeq?: number
  pipelinePause?: PipelinePauseState
}

function defaultTruthPauseStorage(): TruthPauseStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isTruthPauseSnapshot(value: unknown): value is TruthPauseSnapshot {
  if (!isRecord(value) || !isRecord(value.state)) return false
  if (value.state.phase !== 'difficulty-select') return false
  if (!Array.isArray(value.messages)) return false
  if (typeof value.runId !== 'string' || typeof value.turnSeq !== 'number') return false
  if (!isRecord(value.gate) || typeof value.gate.stageId !== 'string' || typeof value.gate.title !== 'string') return false
  if (!isRecord(value.checkpoint) || typeof value.checkpoint.runId !== 'string') return false
  if (!isRecord(value.checkpoint.vars) || typeof value.checkpoint.topologyFingerprint !== 'string') return false
  return true
}

/** 从当前暂停会话生成快照;没有暂停点时返回 null。 */
export function createTruthPauseSnapshot(session: TruthPauseSession, now = Date.now()): TruthPauseSnapshot | null {
  const pause = session.pipelinePause
  if (!pause) return null
  return {
    state: session.state,
    messages: session.messages,
    runId: session.runId,
    turnSeq: session.turnSeq ?? 0,
    gate: pause.gate,
    pausedAt: now,
    checkpoint: pause.checkpoint,
  }
}

export function serializeTruthPauseSnapshot(session: TruthPauseSession, now = Date.now()): string | null {
  const snapshot = createTruthPauseSnapshot(session, now)
  if (!snapshot) return null
  try {
    return JSON.stringify(snapshot)
  } catch {
    return null
  }
}

/** 解析快照;损坏/阶段不符/关键字段缺失时返回 null(调用方负责清理)。 */
export function parseTruthPauseSnapshot(raw: string | null): TruthPauseSnapshot | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return isTruthPauseSnapshot(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function saveTruthPauseSnapshot(
  session: TruthPauseSession,
  storage: TruthPauseStorage | null = defaultTruthPauseStorage(),
  now = Date.now(),
): boolean {
  if (!storage) return false
  const raw = serializeTruthPauseSnapshot(session, now)
  if (!raw) return false
  try {
    storage.setItem(TRUTH_PAUSE_STORAGE_KEY, raw)
    return true
  } catch {
    return false
  }
}

/** 读取并校验快照;损坏数据会从 storage 清理,不阻塞 App 启动。 */
export function loadTruthPauseSnapshot(storage: TruthPauseStorage | null = defaultTruthPauseStorage()): TruthPauseSnapshot | null {
  if (!storage) return null
  let raw: string | null = null
  try {
    raw = storage.getItem(TRUTH_PAUSE_STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null
  const snapshot = parseTruthPauseSnapshot(raw)
  if (!snapshot || snapshot.state.phase !== 'difficulty-select') {
    clearTruthPauseSnapshot(storage)
    return null
  }
  return snapshot
}

export function clearTruthPauseSnapshot(storage: TruthPauseStorage | null = defaultTruthPauseStorage()): void {
  try {
    storage?.removeItem(TRUTH_PAUSE_STORAGE_KEY)
  } catch {
    /* 隐私模式/配额异常不影响取消流程 */
  }
}
