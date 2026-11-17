/**
 * V4 前端状态绑定：唯一连接 UI 与 GameController 的桥。
 *
 * UI 只读 PlayerView；pending verdict 只暴露「理解卡」字段，verdict 在确认前不出现。
 */

import { create } from 'zustand'
import type { PlayerView } from './domain/views'
import type { TruthRevealView } from './engine/truth-reveal'
import type { GameSession, PendingVerdict, GameJournal } from './runtime/game-controller'
import {
  appendJournalCall,
  recordArchiveEvent,
  newGameSession,
  playerView,
  requestSceneOptions,
  chooseScene as chooseSceneController,
  chooseDifficulty as chooseDifficultyController,
  act as actController,
  submitHypothesis as submitHypothesisController,
  prepareVerdict,
  confirmVerdict,
  discardPendingVerdict,
  revealTruth as revealTruthController,
  truthRevealView,
  branchFromCheckpoint,
  resumeCase,
  resumeLatestV4Case,
  switchGameBranch,
} from './runtime/game-controller'
import type { TranscriptEntry } from './domain/transcript'
import type { TurnCheckpoint } from './domain/checkpoint'
import type { GameCallbacks } from './runtime/game-controller'
import type { JournalCall } from './governance/journal'
import { getJournalStorageError, saveGameJournal } from './runtime/journal-store'
import { createAiOperation, type AiOperation } from './runtime/ai-operation'

export interface ProcessEntry {
  id: string
  stage: string
  label: string
  status: 'running' | 'done' | 'failed'
  startedAt: number
  endedAt?: number
  durationMs?: number
  tools?: string[]
  call?: JournalCall
  /** 失败原因；当前进程内失败条目可重试。 */
  error?: string
  /** 重新执行产生该失败的操作；持久化恢复的旧记录没有这个函数。 */
  retry?: () => Promise<void>
}

export interface PendingUnderstanding {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
  reason: string
  missingEvidenceIds: string[]
}

interface StoreState {
  session: GameSession
  view: PlayerView | null
  history: TranscriptEntry[]
  busy: boolean
  error: string | null
  thinkingStream: string
  streamText: string
  stageLabel: string
  pendingUnderstanding: PendingUnderstanding | null
  truthView: TruthRevealView | null
  checkpoints: TurnCheckpoint[]
  /** 当前 Run 的人话运行记录（calls/turns/events）；无记录时 UI 回退 transcript 时间线 */
  journal: GameJournal
  /** 当前会话的实时阶段时间线（含尚未写入 journal 的生成/审查） */
  process: ProcessEntry[]
  /** 最近一次 AI 操作；用于统一重试 / 重新生成入口。 */
  lastOperation: AiOperation | null

  init(): void
  restoreLatest(): boolean
  loadCase(caseInstanceId: string): void
  requestScenes(): Promise<void>
  /** 换一批：重新采样约束并覆盖旧候选，不建分支。 */
  rerollScenes(): Promise<void>
  chooseScene(index: number): void
  chooseDifficulty(difficulty: '简单' | '标准' | '复杂' | '困难' | string): Promise<void>
  act(text: string): Promise<void>
  /** 从上一回合前的检查点分叉，并用同一玩家输入重新生成；旧分支保留。 */
  regenerateLastTurn(): Promise<void>
  /** 统一入口：按最近一次操作重试或重新生成。 */
  replayLastOperation(mode: 'retry' | 'regenerate'): Promise<void>
  submitHypothesis(text: string): Promise<void>
  prepareAccusation(text: string, attachedIds: string[]): Promise<void>
  confirmAccusation(): Promise<void>
  cancelAccusation(): void
  revealTruth(): void
  branch(checkpointId: string, title?: string): void
  switchBranch(branchId: string): void
  /** 记录归档事件并刷新 snapshot.journal（不改变游戏状态）。 */
  recordArchive(label: string, detail?: Record<string, unknown>): void
  clearError(): void
}


function stageLabelOf(stage: string): string {
  const labels: Record<string, string> = {
    scene_generate: '正在生成三份卷宗…',
    truth_generate: '正在构思案件真相…',
    truth_review: '正在独立审查案件逻辑…',
    truth_revise: '正在按审查意见修正…',
    opening: '正在写开场…',
    turn: '正在推演你的行动…',
    reasoning: '正在梳理已知证据…',
    accuse: '正在整理你的主张…',
    epilogue: '正在写后日谈…',
    state_sync: '正在同步状态…',
  }
  return labels[stage] ?? '正在处理…'
}

function understandingOf(pending: PendingVerdict | null): PendingUnderstanding | null {
  if (!pending) return null
  return {
    rawText: pending.rawText,
    targetText: pending.targetText,
    conclusionText: pending.conclusionText,
    citedEvidenceIds: [...pending.citedEvidenceIds],
    unmappedQuotes: [...pending.unmappedQuotes],
    reason: pending.reason,
    missingEvidenceIds: [...pending.missingEvidenceIds],
  }
}

function persistJournal(session: GameSession): string | null {
  if (!session.caseInstanceId) return null
  const ok = saveGameJournal(journalOf(session), session.caseInstanceId, session.runId)
  if (!ok) return '本局运行记录未能保存（本地存储可能已满）'
  return getJournalStorageError()
}

function processFromJournal(journal: GameJournal): ProcessEntry[] {
  return journal.calls.map((call, index) => {
    const startedAt = Date.parse(call.startedAt)
    const started = Number.isFinite(startedAt) ? startedAt : Date.now() + index
    return {
      id: 'journal-' + call.turnId + '-' + call.stage + '-' + index,
      stage: call.stage,
      label: stageLabelOf(call.stage),
      status: call.ok ? 'done' : 'failed',
      startedAt: started,
      endedAt: started + (call.durationMs ?? 0),
      durationMs: call.durationMs,
      tools: call.tools,
      call,
      error: call.ok ? undefined : call.response?.error,
    }
  })
}

function journalOf(session: GameSession): GameJournal {
  return {
    calls: [...session.journal.calls],
    turns: [...session.journal.turns],
    events: [...session.journal.events],
  }
}

function safeSnapshot(session: GameSession) {
  try {
    return snapshot(session)
  } catch (error) {
    return {
      session,
      view: null,
      history: [...session.transcript],
      checkpoints: [...session.checkpoints],
      pendingUnderstanding: understandingOf(session.pendingVerdict),
      truthView: null,
      journal: journalOf(session),
    }
  }
}

function snapshot(session: GameSession) {
  return {
    session,
    view: playerView(session),
    history: [...session.transcript],
    checkpoints: [...session.checkpoints],
    pendingUnderstanding: understandingOf(session.pendingVerdict),
    truthView: truthRevealView(session),
    journal: journalOf(session),
  }
}

const initialSession = newGameSession()

export const useV4Store = create<StoreState>((set, get) => {
  /** 统一异步包装：busy/错误/流式状态，失败保留 controller 已回滚的状态。 */
  async function run(
    fn: (session: GameSession, callbacks: GameCallbacks) => Promise<unknown>,
    operation?: AiOperation,
  ): Promise<void> {
    if (get().busy) return
    set((state) => ({
      busy: true,
      error: null,
      lastOperation: operation ?? state.lastOperation,
      thinkingStream: '',
      streamText: '',
      stageLabel: '准备中…',
      process: state.process.map((entry) => entry.status === 'running' ? { ...entry, status: 'failed' as const, endedAt: Date.now() } : entry),
    }))
    const session = get().session
    const callbacks: GameCallbacks = {
      onText: (delta) => set((state) => ({ streamText: state.streamText + delta })),
      onReasoning: (delta) => set((state) => ({ thinkingStream: state.thinkingStream + delta })),
      onStage: (stage) => set((state) => ({
        stageLabel: stageLabelOf(stage),
        process: [...state.process, {
          id: stage + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          stage,
          label: stageLabelOf(stage),
          status: 'running' as const,
          startedAt: Date.now(),
        }],
      })),
      onStateSync: () => set({}),
      onCallStart: (call) => set((state) => {
        const entries = [...state.process]
        let index = -1
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].status === 'running' && entries[i].stage === call.stage) { index = i; break }
        }
        if (index >= 0) {
          entries[index] = {
            ...entries[index],
            tools: call.tools,
            call,
          }
        } else {
          entries.push({
            id: 'call-start-' + call.turnId + '-' + call.stage + '-' + entries.length,
            stage: call.stage,
            label: stageLabelOf(call.stage),
            status: 'running',
            startedAt: Date.parse(call.startedAt) || Date.now(),
            tools: call.tools,
            call,
          })
        }
        return { process: entries }
      }),
      onCall: (call) => {
        appendJournalCall(session, call)
        set((state) => {
          const entries = [...state.process]
          let index = -1
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].status === 'running' && entries[i].stage === call.stage) { index = i; break }
          }
          const endedAt = Date.parse(call.startedAt) + (call.durationMs ?? 0)
          const completed: ProcessEntry = {
            id: index >= 0 ? entries[index].id : 'call-' + call.turnId + '-' + call.stage + '-' + entries.length,
            stage: call.stage,
            label: stageLabelOf(call.stage),
            status: call.ok ? 'done' : 'failed',
            startedAt: index >= 0 ? entries[index].startedAt : Date.parse(call.startedAt) || Date.now(),
            endedAt: Number.isFinite(endedAt) ? endedAt : Date.now(),
            durationMs: call.durationMs,
            tools: call.tools,
            call,
          }
          if (index >= 0) entries[index] = completed
          else entries.push(completed)
          return { process: entries }
        })
      },
    }
    try {
      await fn(session, callbacks)
      const journalError = persistJournal(session)
      const storageError = session.store.lastStorageError ?? journalError
      set({ ...safeSnapshot(session), busy: false, error: storageError, thinkingStream: '', streamText: '', stageLabel: '' })
    } catch (error) {
      const journalError = persistJournal(session)
      const storageError = session.store.lastStorageError ?? journalError
      const message = error instanceof Error ? error.message : String(error)
      set((state) => {
        const process = [...state.process]
        for (let i = process.length - 1; i >= 0; i--) {
          if (process[i].status === 'failed' || process[i].status === 'running') {
            process[i] = {
              ...process[i],
              status: 'failed',
              endedAt: process[i].endedAt ?? Date.now(),
              error: message,
              retry: operation?.retry,
            }
            break
          }
        }
        return {
          ...safeSnapshot(session),
          process,
          busy: false,
          error: storageError ? message + '；' + storageError : message,
          thinkingStream: '',
          streamText: '',
          stageLabel: '',
        }
      })
    }
  }

  return {
    session: initialSession,
    view: playerView(initialSession),
    history: [],
    busy: false,
    error: null,
    thinkingStream: '',
    streamText: '',
    stageLabel: '',
    process: [],
    lastOperation: null,
    pendingUnderstanding: null,
    truthView: null,
    checkpoints: [],
    journal: journalOf(initialSession),

    init() {
      const session = newGameSession()
      set({ ...snapshot(session), process: [], lastOperation: null, busy: false, error: null, thinkingStream: '', streamText: '', stageLabel: '' })
    },

    restoreLatest() {
      const current = get().session
      try {
        const restored = resumeLatestV4Case(current)
        if (!restored) return false
        set({ ...snapshot(restored), process: processFromJournal(restored.journal), lastOperation: null, busy: false, error: null })
        return true
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
        return false
      }
    },

    loadCase(caseInstanceId) {
      const current = get().session
      try {
        const restored = resumeCase(current, caseInstanceId)
        set({ ...snapshot(restored), process: processFromJournal(restored.journal), lastOperation: null, busy: false, error: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async requestScenes() {
      await run((session, callbacks) => requestSceneOptions(session, callbacks), createAiOperation({
        label: '生成场景候选',
        stage: 'scene_generate',
        retry: () => get().requestScenes(),
      }))
    },

    async rerollScenes() {
      await run((session, callbacks) => requestSceneOptions(session, callbacks, { reroll: true }), createAiOperation({
        label: '换一批场景候选',
        stage: 'scene_generate',
        retry: () => get().rerollScenes(),
      }))
    },

    chooseScene(index) {
      const session = get().session
      chooseSceneController(session, index)
      set({ ...snapshot(session) })
    },

    async chooseDifficulty(difficulty) {
      await run((session, callbacks) => chooseDifficultyController(session, difficulty as never, callbacks), createAiOperation({
        label: '生成案件真相并开局',
        stage: 'truth_generate',
        retry: () => get().chooseDifficulty(difficulty),
      }))
    },

    async act(text) {
      await run((session, callbacks) => actController(session, text, callbacks), createAiOperation({
        label: '推演行动回合',
        stage: 'turn',
        retry: () => get().act(text),
        regenerate: () => get().regenerateLastTurn(),
      }))
    },

    async regenerateLastTurn() {
      const session = get().session
      if (get().busy) return
      if (session.state.ending) {
        set({ error: '本局已经结束，不能重新生成' })
        return
      }
      const last = [...session.transcript].reverse().find((entry) => entry.stepType === 'action') ?? null
      if (!last) {
        set({ error: '还没有可重新生成的行动回合' })
        return
      }
      const index = session.checkpoints.findIndex((checkpoint) => checkpoint.turnId === last.turnId)
      const before = index > 0 ? session.checkpoints[index - 1] : null
      if (!before) {
        set({ error: '缺少可回溯的检查点，无法重新生成' })
        return
      }
      try {
        const branched = branchFromCheckpoint(session, before.turnId, '重新生成 · 第 ' + last.turnSeq + ' 回合')
        set({ ...snapshot(branched), process: processFromJournal(branched.journal), error: null, busy: false })
        await get().act(last.playerInput)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async replayLastOperation(mode) {
      const operation = get().lastOperation
      if (!operation) {
        set({ error: '没有可重放的 AI 操作' })
        return
      }
      if (mode === 'retry') {
        await operation.retry()
        return
      }
      if (!operation.regenerate) {
        set({ error: '当前操作不支持重新生成；可以重试或从历史检查点手动分支' })
        return
      }
      await operation.regenerate()
    },

    async submitHypothesis(text) {
      await run((session, callbacks) => submitHypothesisController(session, text, callbacks), createAiOperation({
        label: '推理复盘',
        stage: 'reasoning',
        retry: () => get().submitHypothesis(text),
      }))
    },

    async prepareAccusation(text, attachedIds) {
      await run((session, callbacks) => prepareVerdict(session, text, attachedIds, callbacks), createAiOperation({
        label: '理解终局主张',
        stage: 'accuse',
        retry: () => get().prepareAccusation(text, attachedIds),
      }))
    },

    async confirmAccusation() {
      await run((session, callbacks) => confirmVerdict(session, callbacks), createAiOperation({
        label: '终局裁决并写后日谈',
        stage: 'epilogue',
        retry: () => get().confirmAccusation(),
      }))
    },

    cancelAccusation() {
      const session = get().session
      discardPendingVerdict(session)
      set({ ...snapshot(session) })
    },

    revealTruth() {
      const session = get().session
      try {
        revealTruthController(session)
        set({ ...snapshot(session) })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    branch(checkpointId, title) {
      const session = get().session
      try {
        const branched = branchFromCheckpoint(session, checkpointId, title)
        set({ ...snapshot(branched), process: processFromJournal(branched.journal), lastOperation: null, error: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    switchBranch(branchId) {
      const session = get().session
      try {
        const switched = switchGameBranch(session, branchId)
        set({ ...snapshot(switched), process: processFromJournal(switched.journal), lastOperation: null, error: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    recordArchive(label, detail) {
      const session = get().session
      recordArchiveEvent(session, label, detail)
      persistJournal(session)
      set({ journal: journalOf(session) })
    },

    clearError() {
      set({ error: null })
    },
  }
})

/** 便捷选择器：只给 UI 的玩家视图。 */
export function selectV4View(state: StoreState): PlayerView | null {
  return state.view
}
