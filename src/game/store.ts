/**
 * 前端状态绑定：唯一连接 UI 与 GameController 的桥。
 *
 * UI 只读 PlayerView；pending verdict 只暴露「理解卡」字段，verdict 在确认前不出现。
 */

import { create } from 'zustand'
import { captureLlmSnapshot } from '../config'
import type { TurnCheckpoint } from './domain/checkpoint'
import { stageProgress, TAG_META } from './domain/stage-meta'
import type { TranscriptEntry } from './domain/transcript'
import type { PlayerView } from './domain/views'
import { contractOf } from './engine/format-contracts'
import { FormatRepairNeededError } from './engine/format-repair'
import type { TruthRevealView } from './engine/truth-reveal'
import { type AiOperation, createAiOperation } from './runtime/ai-operation'
import { removeCaseFiles, renameCaseWithFolder, resolveCaseFolder, syncCaseDeletionToBrowser } from './runtime/case-store-idb'
import {
  acceptEndingSummary as acceptEndingSummaryController,
  act as actController,
  appendJournalCall,
  backToSceneSelect as backToSceneSelectController,
  branchFromCheckpoint,
  branchFromOpening,
  chooseDifficulty as chooseDifficultyController,
  chooseScene as chooseSceneController,
  confirmVerdict,
  discardPendingVerdict,
  flushUnsavedSteps,
  type GameCallbacks,
  type GameJournal,
  type GameSession,
  newGameSession,
  playerView,
  prepareVerdict,
  recordArchiveEvent,
  recordJournalEvent,
  regenerateEpilogue as regenerateEpilogueController,
  requestSceneOptions,
  resumeCase,
  resumeLatestCase,
  revealTruth as revealTruthController,
  startCustomCase as startCustomCaseController,
  startGame,
  submitHypothesis as submitHypothesisController,
} from './runtime/game-controller'
import { loadLastPlayedCase, rememberLastPlayedCase } from './runtime/last-played'
import { resolvePendingRestore } from './runtime/pending-state'
import {
  clearPendingRebound,
  loadPendingRebound,
  pendingVerdictOf,
  savePendingRebound,
  toPendingReboundSnapshot,
} from './runtime/pending-rebound-store'
import { clearPendingTurn, loadPendingTurn, savePendingTurn } from './runtime/pending-turn-store'
import { applyPrepDraft, clearPrepDraft, loadPrepDraft, savePrepDraft } from './runtime/prep-draft'
import { updateSaveStatus } from './runtime/save-status'
import { extractStringField } from './runtime/stream-extract'
import {
  callLabelOf,
  journalOf,
  liveProcessByRun,
  type PendingAction,
  type PendingFormatRepair,
  type PendingUnderstanding,
  persistJournal,
  type ProcessEntry,
  processFromJournal,
  type ProcessTagMeta,
  rememberLiveProcess,
} from './store-process'
import { liveSnapshot, safeSnapshot, snapshot } from './store-snapshot'

export { processOrderRank } from './store-process'
export type {
  ProcessEntry,
  PendingFormatRepair,
  PendingUnderstanding,
  ProcessTagMeta,
  PendingAction,
} from './store-process'

interface StoreState {
  session: GameSession
  view: PlayerView | null
  history: TranscriptEntry[]
  busy: boolean
  /** 所有正在生成的分支（可并行多条）；侧栏用它显示多条转圈。 */
  busyBranchIds: string[]
  /** 大厅阶段（抽卷宗 / 建案）是否有任务在跑；切到别的案件再回来仍然可见。 */
  lobbyBusy: boolean
  /** 大厅阶段任务的开始时间，用于计时。 */
  lobbyBusyStartedAt: number | null
  /** 大厅阶段任务当前所在的阶段 id（例如 scene_generate），用于按钮上的转圈归属。 */
  lobbyStage: string | null
  /** 大厅阶段最近一次失败（阶段 + 原因）：就地显示在生成进度旁边，不弹顶部横幅。 */
  prepError: { stage: string; message: string } | null
  /** 正在生成的分支：和 session.branchId 不同就说明「别的分支在生成」，进度 UI 不该显示成本分支。 */
  busyBranchId: string | null
  /** 正在生成的分支展示名，跨分支提示用。 */
  busyBranchTitle: string | null
  error: string | null
  /** 非阻塞降级提示：游戏继续，但玩家需要知道某一步被兜底了。 */
  notice: string | null
  thinkingStream: string
  streamText: string
  /** 流式工具参数原文（过程面板展示用，不是模型正文） */
  toolStream: string
  /** 当前正在流式输出的阶段；阶段切换时清空上一段流式文本 */
  streamStage: string | null
  stageLabel: string
  /** 本轮 AI 操作开始时间；生成进度 UI 用它圈定本轮阶段条目 */
  busyStartedAt: number | null
  pendingUnderstanding: PendingUnderstanding | null
  /**
   * 终局主张已确认、现场反应（回弹）还没写完：输入框上方显示「补写现场反应」，补写前不能继续行动。
   * 只有玩家自己写的对象，不带裁决内容。
   */
  reboundPending: { targetText: string } | null
  truthView: TruthRevealView | null
  checkpoints: TurnCheckpoint[]
  /** 当前 Run 的人话运行记录（calls/turns/events）；无记录时 UI 回退 transcript 时间线 */
  journal: GameJournal
  /** 刚刚「打到结局」的那一支；只用于自动弹一次结算，读档/切换不触发。 */
  justEnded: { branchId: string; at: number } | null
  /** 档案/分支清单版本号：任何会改变案件或分支集合的操作都 +1，供侧栏重读。 */
  casesRevision: number
  /** 当前会话的实时阶段时间线（含尚未写入 journal 的生成/审查） */
  process: ProcessEntry[]
  /** 最近一次 AI 操作；用于统一重试 / 重新生成入口。 */
  lastOperation: AiOperation | null
  /** 格式修复失败卡：再修复 / 重新生成 / 取消。只显示「当前这一局」的那一张（按 runId 归属）。 */
  pendingRepair: PendingFormatRepair | null
  /** 行动回合的乐观回显：发出即显示在右侧，成功后由 transcript 接替。 */
  pendingTurn: PendingAction | null

  init(): void
  restoreLatest(): boolean
  loadCase(caseInstanceId: string, branchId?: string): void
  requestScenes(): Promise<void>
  /** 换一批：重新采样约束并覆盖旧候选，不建分支。 */
  rerollScenes(): Promise<void>
  chooseScene(index: number): void
  /** 从难度页退回三份卷宗（不重新生成）；自定义场景没有候选时按钮不出现。 */
  backToScenes(): void
  /** 自定义场景走岔了：带着原文回到「新案件」页重写（草稿保留，不清空）。 */
  backToNewCase(): void
  /** 玩家自定义场景：跳过场景候选，直接进难度选择。 */
  startCustomCase(premise: string): void
  chooseDifficulty(difficulty: '简单' | '标准' | '复杂' | '困难' | string): Promise<void>
  /** 从开场前开新分支，重新生成开场；原分支完整保留。 */
  regenerateOpening(): Promise<void>
  /** 真相已锁定但开场没写成功（建案后中断 / 刷新回来）：只补写开场，不重新生成真相。 */
  writeOpening(): Promise<void>
  act(text: string, meta?: ProcessTagMeta): Promise<void>
  /** 恢复到「还没建案」的准备期页面（场景候选 / 难度）；没有草稿返回 false。 */
  resumePrepPage(): boolean
  /** 放弃准备期草稿（例如场景候选页点「返回」）。 */
  clearPrepDraft(): void
  /** 改案件显示名：只改案件标题（蓝图里的原名不可变），存档目录跟着改名。 */
  renameCase(caseInstanceId: string, name: string): Promise<void>
  /** 删除整个案件：所有分支、存档目录一起删。 */
  deleteCase(caseInstanceId: string): Promise<void>
  /** 中断某个案件（或其中一条分支）上正在跑的生成，删除前调用；返回中断了几条。 */
  abortTasksFor(caseInstanceId: string, branchId?: string): number
  /** 「存档未保存」提示上的重试：补写没进仓库的回合，再把整库写一遍。 */
  retrySave(): void
  /** 从上一回合前的检查点分叉，并用同一玩家输入重新生成；旧分支保留。 */
  regenerateLastTurn(): Promise<void>
  /** 从指定行动回合前的检查点分叉，并用该回合玩家输入重新生成；旧分支保留。 */
  regenerateTurn(turnId: string): Promise<void>
  /** 改写某条已发送的玩家输入：从上一检查点新建分支并重发这段新输入；旧分支保留。 */
  reviseTurn(turnId: string, text: string): Promise<void>
  /** 从指定推理复盘前的检查点分叉，并用同一假说重新生成；旧分支保留。 */
  regenerateReasoning(turnId: string): Promise<void>
  /** 统一入口：按最近一次操作重试或重新生成。 */
  replayLastOperation(mode: 'retry' | 'regenerate'): Promise<void>
  submitHypothesis(text: string, meta?: ProcessTagMeta): Promise<void>
  prepareAccusation(text: string, attachedIds: string[]): Promise<void>
  confirmAccusation(): Promise<void>
  /** 后日谈生成失败后：只重试后日谈，不重开裁决。 */
  regenerateEpilogue(): Promise<void>
  /** 后日谈生成失败后：接受结局摘要，不再调用模型。 */
  acceptEndingSummary(): void
  cancelAccusation(): void
  revealTruth(): void
  branch(checkpointId: string, title?: string): void
  switchBranch(branchId: string): void
  /** 记录归档事件并刷新 snapshot.journal（不改变游戏状态）。 */
  recordArchive(label: string, detail?: Record<string, unknown>): void
  /** 格式修复失败后：再修复一次。 */
  retryFormatRepair(): Promise<void>
  /** 格式修复失败后：重新生成这一阶段。 */
  regenerateFormatRepair(): Promise<void>
  /** 格式修复失败后：取消/返回（后日谈则接受结局摘要）。 */
  cancelFormatRepair(): void
  /** 中止当前 AI 请求；已提交的状态保持不变，失败会作为可重试记录保留。 */
  cancelCurrentRequest(): void
  clearError(): void
  setNotice(text: string): void
  clearNotice(): void
  /** 中断当前正在跑的请求（游戏内则该分支，大厅阶段则抽卷宗/建案）。 */
  cancelCurrentRequest(): void
  /** 案件/分支清单变化后通知侧栏重读。 */
  bumpCases(): void
  consumeJustEnded(): void
}

const initialSession = newGameSession()

export const useGameStore = create<StoreState>((set, get) => {
  interface RunningTask {
    /**
     * 任务所属 run。caseInstanceId / branchId 在开局阶段会「运行中途才出现」
     * （truth_locked 时建案），用它们判断「界面看的是不是这个任务」会在建案后失效，
     * 导致写开场那一阶段的进度不再进界面。runId 从任务开始到结束都不变。
     */
    runId: string
    /**
     * 任务自己的会话对象（引用，不是快照）。
     * 建案发生在运行中途：必须读 task.session 的实时 caseInstanceId / branchId，
     * 否则任务会被一直当成「大厅任务」，lobbyBusy 永远为真，切换案件被永久拦住。
     */
    session: GameSession
    branchTitle: string | null
    abort: AbortController
    startedAt: number
    /** 大厅阶段任务记一下阶段 id，失败时能对上「哪一步」 */
    stage?: string
    /** 任务开始时还没有案件（抽卷宗 / 建案）：结束提示按「案件」说，不按「分支」说。 */
    startedInPrep: boolean
    /** 建案后第一次看到 caseInstanceId 时清一次开局草稿（只做一次）。 */
    caseSeen?: boolean
    /** 所属分支 / 案件已被删除：请求已中断，结果丢弃，不再落盘、不再提示「切回即可看到」。 */
    discarded?: boolean
    /** 任务对应的操作；回到准备期页面时恢复「最近一次操作」用。 */
    operation?: AiOperation
    /** 任务自己的流式缓冲：每个 run 独立，切分支时只显示当前 run 的快照，绝不复用别的分支的文本。 */
    stream: { streamText: string; thinkingStream: string; toolStream: string; streamStage: string | null; stageLabel: string }
  }

  /**
   * 进行中的 AI 请求（可同时有多条：同一案件的不同分支可以并行生成）。
   * 每条任务带分支身份：切走分支不会中止，只有界面停在该分支时才把流式/过程状态写进 store。
   */
  const activeTasks: RunningTask[] = []

  /**
   * 按 run 归属的格式修复卡。界面上的 pendingRepair 只是「当前这一局」那一张：
   * 切到别的分支 / 案件时隐藏，切回来再出现；后台分支修复失败也记在这里，不再只剩一句提示。
   */
  const repairsByRun = new Map<string, PendingFormatRepair>()

  /**
   * 离开某一局时把它的会话对象原样留着，切回同一局时接回来，而不是从仓库重建一个新对象。
   *
   * 重建会丢掉只在内存里的东西：理解卡（pendingVerdict）、待写的回弹、没存上的回合队列；
   * 更糟的是格式修复的续跑闭包改的是旧对象，界面却换成了新对象——修好的回合看不见，
   * 下一回合 turnId 与它重复、静默存不进去（审查 A1）。仓库里这条分支比留着的会话还新时（被别处改过）就不用它。
   */
  const parkedSessions = new Map<string, GameSession>()
  const MAX_PARKED_SESSIONS = 24
  /**
   * 准备期（还没有案件）的界面状态。过程条目在 liveProcessByRun 里，这两个只存在 store 上，
   * 跟着会话一起留，切回准备期时才能把失败卡与「最近一次操作」一起还原。
   */
  const parkedPrepUi = new Map<string, { lastOperation: AiOperation | null; prepError: { stage: string; message: string } | null }>()

  function parkSession(session: GameSession): void {
    if (!session.runId) return
    // 准备期（场景候选 / 难度）没有 case/branch，但一样要留：否则切到别的案件再点「新案件」回来时，
    // 过程记录、失败卡、待重试的那一步全没了（经验 #102）。
    if (!session.caseInstanceId || !session.branchId) {
      parkedPrepUi.set(session.runId, { lastOperation: get().lastOperation, prepError: get().prepError })
    } else {
      parkedPrepUi.delete(session.runId)
    }
    parkedSessions.delete(session.runId)
    parkedSessions.set(session.runId, session)
    while (parkedSessions.size > MAX_PARKED_SESSIONS) {
      const oldest = parkedSessions.keys().next().value
      if (!oldest) break
      parkedSessions.delete(oldest)
      parkedPrepUi.delete(oldest)
    }
  }

  /** 按 runId 取回准备期会话（草稿里记着写它那次会话的 runId）。 */
  function takeParkedPrep(runId: string): {
    session: GameSession
    ui: { lastOperation: AiOperation | null; prepError: { stage: string; message: string } | null }
  } | null {
    const parked = parkedSessions.get(runId)
    if (!parked || parked.caseInstanceId || parked.branchId) return null
    parkedSessions.delete(runId)
    const ui = parkedPrepUi.get(runId) ?? { lastOperation: null, prepError: null }
    parkedPrepUi.delete(runId)
    return { session: parked, ui }
  }

  function takeParked(store: GameSession['store'], caseInstanceId: string, branchId: string): GameSession | null {
    for (const [runId, parked] of parkedSessions) {
      if (parked.caseInstanceId !== caseInstanceId || parked.branchId !== branchId) continue
      parkedSessions.delete(runId)
      try {
        const branch = store.getCase(caseInstanceId)?.branches[branchId]
        if (!branch || branch.runId !== parked.runId) return null
        // 仓库里比留着的会话还多检查点：被别的会话写过，以仓库为准
        if (branch.checkpoints.length > parked.checkpoints.length) return null
        return parked
      } catch {
        return null
      }
    }
    return null
  }

  /** 切到某一局：同一局留着的会话优先（原样接回），否则从仓库重建；顺带恢复「待补写的现场反应」。 */
  function resumeForView(current: GameSession, caseInstanceId: string, branchId?: string): GameSession {
    const targetBranchId = branchId || current.store.getCase(caseInstanceId)?.activeBranchId
    const parked = targetBranchId ? takeParked(current.store, caseInstanceId, targetBranchId) : null
    const resumed = parked ?? resumeCase(current, caseInstanceId, branchId)
    restorePendingReboundInto(resumed)
    return resumed
  }

  /** 界面上的修复卡跟着当前这一局走。 */
  function syncPendingRepair(): void {
    const next = repairsByRun.get(get().session.runId) ?? null
    if (get().pendingRepair !== next) set({ pendingRepair: next })
  }

  /** 过程条目去掉「重试」：旧失败条目的闭包记着旧回合的输入和盘面，再点会把旧回合拼到当前盘面上。 */
  function dropRetry(entry: ProcessEntry): ProcessEntry {
    if (!entry.retry) return entry
    const next = { ...entry }
    delete next.retry
    return next
  }

  /** 把「主张已确认、回弹待写」写进分支文件（没有就清掉）；锚点是当时分支最后一个检查点。 */
  function rememberPendingRebound(session: GameSession): void {
    if (!session.caseInstanceId || !session.branchId) return
    const anchorTurnId = session.checkpoints[session.checkpoints.length - 1]?.turnId ?? null
    if (!session.pendingRebound) {
      try {
        session.store.setBranchPendingRebound(session.caseInstanceId, session.branchId, null)
      } catch {
        /* 分支刚被删掉：没有可清理的记录 */
      }
      clearPendingRebound(session.caseInstanceId, session.branchId)
      return
    }
    const pending = session.pendingRebound.pending
    const snapshot = { pending, anchorTurnId, savedAt: Date.now() }
    try {
      session.store.setBranchPendingRebound(session.caseInstanceId, session.branchId, toPendingReboundSnapshot(pending, anchorTurnId))
    } catch {
      // 分支已删/不可写：仍写本地缓存，至少同一 origin 刷新不丢。
    }
    // 分支文件是主真源，但 setBranchPendingRebound 的落盘是异步的（可能稍后才失败，且失败不抛异常）。
    // 因此这里同步写一份本地备份；下次成功加载到分支里的 pendingRebound 后才清掉备份。
    // 只写分支再立即清本地会出现：写盘失败 → 刷新后主/备都没有 → 可零代价重新指认。
    savePendingRebound(session.caseInstanceId, session.branchId, snapshot)
  }

  /**
   * 读档 / 切回时恢复待写的回弹：分支文件是主真源，本地缓存只用于旧数据迁移。
   * 分支之后又有了别的步骤（锚点对不上）或本局已经结束，就作废。
   */
  function restorePendingReboundInto(session: GameSession): void {
    if (session.pendingRebound || !session.caseInstanceId || !session.branchId) return
    const anchor = session.checkpoints[session.checkpoints.length - 1]?.turnId ?? null
    let stored: { pending: NonNullable<GameSession['pendingRebound']>['pending']; anchorTurnId: string | null } | null = null
    try {
      const record = session.store.getBranch(session.caseInstanceId, session.branchId).pendingRebound
      if (record) stored = { pending: pendingVerdictOf(record), anchorTurnId: record.anchorTurnId ?? null }
    } catch {
      /* 分支读不到：按没有处理，后面再看本地缓存 */
    }
    if (!stored) {
      const legacy = loadPendingRebound(session.caseInstanceId, session.branchId)
      if (legacy) {
        stored = { pending: legacy.pending, anchorTurnId: legacy.anchorTurnId }
        // 锚点对得上才迁移，避免把过期的中间态写进存档；迁移写盘同样是异步的，先保留本地备份，
        // 等下一次加载确实从分支读到 pendingRebound 时再清。
        if (legacy.anchorTurnId === anchor && session.state.phase === 'playing') {
          try {
            session.store.setBranchPendingRebound(session.caseInstanceId, session.branchId, toPendingReboundSnapshot(legacy.pending, legacy.anchorTurnId, legacy.savedAt))
          } catch {
            /* 写不进去就继续用本地缓存这一份 */
          }
        }
      } else {
        clearPendingRebound(session.caseInstanceId, session.branchId)
      }
    } else {
      // 分支文件已经带了主真源，本地备份可以安全清理。
      clearPendingRebound(session.caseInstanceId, session.branchId)
    }
    if (!stored) return
    if (stored.anchorTurnId !== anchor || session.state.phase !== 'playing') {
      try {
        session.store.setBranchPendingRebound(session.caseInstanceId, session.branchId, null)
      } catch {
        /* 分支已经不存在 */
      }
      clearPendingRebound(session.caseInstanceId, session.branchId)
      return
    }
    session.pendingRebound = { pending: stored.pending }
  }

  /** 开局草稿对应的案件是否早就建好了（建案用的就是写草稿那次会话的 runId）。 */
  function draftAlreadyBuilt(store: GameSession['store'], runId: string | undefined): boolean {
    if (!runId) return false
    try {
      return store.listCases().some((item) => {
        const instance = store.getCase(item.caseInstanceId)
        return !!instance && Object.values(instance.branches).some((branch) => branch.runId === runId)
      })
    } catch {
      return false
    }
  }

  /**
   * 某条分支是否已经有任务在跑（同一分支不允许并发两次）。
   * 只比 branchId：分支 id 全局唯一，准备期任务的 branchId 是 null；
   * 若连 caseInstanceId 一起比，建案后这条任务就对不上了。
   */
  function branchHasTask(branchId: string | null): boolean {
    return activeTasks.some((task) => task.session.branchId === branchId)
  }

  /** 让 busy / busyBranchId / busyBranchIds 跟上「当前分支还有没有任务」。 */
  function syncViewBusy(): void {
    const current = get().session
    const viewTask = activeTasks.find((task) => task.runId === current.runId) ?? null
    // 准备期任务 = 会话还没有案件（建案后 task.session.caseInstanceId 会变成真实值）
    const lobbyTask = activeTasks.find((task) => task.session.caseInstanceId === null) ?? null
    set({
      busy: viewTask !== null,
      busyStartedAt: viewTask?.startedAt ?? null,
      busyBranchId: viewTask?.session.branchId ?? null,
      busyBranchTitle: viewTask?.branchTitle ?? null,
      busyBranchIds: [...new Set(activeTasks.map((task) => task.session.branchId).filter((id): id is string => !!id))],
      lobbyBusy: lobbyTask !== null,
      lobbyBusyStartedAt: lobbyTask?.startedAt ?? null,
      lobbyStage: lobbyTask ? get().lobbyStage : null,
    })
  }

  /**
   * 当前界面是否就停在任务所属那一局（run）上；不是时不写流式/过程状态，避免串到别的分支。
   * 用 runId 而不是 case/branch id：建案（truth_locked）会把 caseInstanceId / branchId
   * 从 null 变成真实值，用 id 判断的话从那一刻起「写开场」的进度就再也进不了界面。
   */
  function viewingTask(task: { runId: string }): boolean {
    return get().session.runId === task.runId
  }

  /**
   * 恢复某个会话的过程条目：该分支还有任务在跑时用实时快照（含"进行中"那一条），
   * 否则按 journal 重建（后台跑完的调用会出现在 journal 里，避免显示成永远"进行中"）。
   */
  function processForRun(session: GameSession): ProcessEntry[] {
    const live = liveProcessByRun.get(session.runId)
    if (live && activeTasks.some((task) => task.runId === session.runId)) return live
    return processFromJournal(session.journal)
  }

  /** 分支展示名；取不到返回 null，提示文案回退成「其他分支」。 */
  function branchTitleOf(session: GameSession): string | null {
    try {
      if (!session.caseInstanceId || !session.branchId) return null
      return session.store.listBranches(session.caseInstanceId).find((item) => item.branchId === session.branchId)?.title ?? null
    } catch {
      return null
    }
  }

  /** 案件显示名；没有案件或取不到时返回 null。 */
  function caseNameOf(session: GameSession): string | null {
    if (!session.caseInstanceId) return null
    try {
      return session.store.getCase(session.caseInstanceId)?.caseName ?? session.blueprint?.caseName ?? null
    } catch {
      return session.blueprint?.caseName ?? null
    }
  }

  /**
   * 后台任务结束提示里的「谁」：开局任务说案件（任务开始时还没有分支，以前只能写成「分支「其他分支」」），
   * 游戏内任务说分支；名字在结束时重新取（建案 / 改名都可能发生在任务中途）。
   */
  function taskLabelOf(task: RunningTask): string {
    if (task.startedInPrep) {
      const name = caseNameOf(task.session)
      return name ? '案件《' + name + '》' : '开局准备'
    }
    return '分支「' + (branchTitleOf(task.session) ?? task.branchTitle ?? '其他分支') + '」'
  }

  /** 刷新后恢复「已停止/失败」的玩家消息；状态 running 说明页面在生成中被刷新，按已停止处理。 */
  function restorePendingTurn(session: GameSession): PendingAction | null {
    const stored = loadPendingTurn(session.caseInstanceId, session.branchId)
    if (!stored) return null
    // 该分支确实还在生成（切走再切回）：保持 running，不误报「生成已中断」。
    const live = branchHasTask(session.branchId)
    const restored = resolvePendingRestore({ storedStatus: stored.status, storedError: stored.error, live })
    return {
      text: stored.text,
      startedAt: stored.startedAt,
      status: restored.status,
      error: restored.error,
      retry: () => get().act(stored.text),
    }
  }

  /** 回合落盘结果交给常驻的存档提示：有没写进仓库的回合就一直显示，直到补写成功。 */
  function reportStepSave(session: GameSession): void {
    if (session.persistError) updateSaveStatus({ stepError: session.persistError })
    else if (get().session.runId === session.runId) updateSaveStatus({ stepError: null })
  }

  /** 统一异步包装：busy/错误/流式状态，失败保留 controller 已回滚的状态。 */
  async function run(
    fn: (session: GameSession, callbacks: GameCallbacks) => Promise<unknown>,
    operation?: AiOperation,
    options?: { pendingTurn?: PendingAction; session?: GameSession },
  ): Promise<void> {
    const target = options?.session ?? get().session
    // 只读窗口（存档在另一个窗口打开 / 连不上存档服务）：生成的内容存不下来，干脆不发请求
    if (target.store.readOnlyReason) {
      // 原因已经常驻在顶部的存档提示里，这里只补一句「为什么按了没反应」
      set({ notice: '本窗口只读，不能生成新内容（原因见顶部提示）' })
      return
    }
    // 同一条分支不允许并发两次；不同分支可以同时跑（各自有独立存档与流式缓冲）。
    if (branchHasTask(target.branchId)) {
      // 以前这里静默 return：玩家点了没反应，以为按钮坏了
      set({ notice: target.branchId ? '这条分支还在生成，等它结束后再试' : '开局准备（抽卷宗 / 建案）还在进行，等它结束后再试' })
      return
    }
    const startedAt = Date.now()
    const viewing = viewingTask({ runId: target.runId })
    // 这一局开始了新的操作：它之前的修复卡作废（续跑闭包记着的盘面已经不是现在的盘面）
    repairsByRun.delete(target.runId)
    set((state) => ({
      ...(viewing ? {
        busy: true,
        busyStartedAt: startedAt,
        error: null,
        notice: null,
        lastOperation: operation ?? state.lastOperation,
        // 乐观回显只在行动回合出现；其它操作开始时清掉上一轮的残留。
        pendingTurn: options?.pendingTurn ?? null,
        pendingRepair: null,
        thinkingStream: '',
        streamText: '',
        toolStream: '',
        streamStage: null,
        stageLabel: '准备中…',
        // 旧的失败条目一律不再提供「重试」：只有最近这一次失败、且之后没有别的操作时才可以重试
        process: state.process.map((entry) => dropRetry(entry.status === 'running' ? { ...entry, status: 'failed' as const, endedAt: Date.now() } : entry)),
      } : {}),
      busyBranchIds: target.branchId
        ? [...new Set([...state.busyBranchIds, target.branchId])]
        : state.busyBranchIds,
      ...(target.branchId === null
        ? { lobbyBusy: true, lobbyBusyStartedAt: startedAt, lobbyStage: operation?.stage ?? null, prepError: null }
        : {}),
    }))
    const session = target
    if (options?.pendingTurn) {
      savePendingTurn(session.caseInstanceId, session.branchId, {
        text: options.pendingTurn.text,
        startedAt: options.pendingTurn.startedAt,
        status: 'running',
      })
    } else {
      // 开始别的 AI 操作时，上一轮未提交的取消消息不再保留。
      clearPendingTurn(session.caseInstanceId, session.branchId)
    }
    const abort = new AbortController()
    const branchTitle = branchTitleOf(session)
    const task: RunningTask = {
      runId: session.runId,
      session,
      branchTitle,
      abort,
      startedAt,
      startedInPrep: session.caseInstanceId === null,
      ...(operation ? { operation } : {}),
      ...(session.branchId === null ? { stage: operation?.stage } : {}),
      stream: { streamText: '', thinkingStream: '', toolStream: '', streamStage: null, stageLabel: '准备中…' },
    }
    activeTasks.push(task)
    if (viewing) set({ busyBranchId: task.session.branchId, busyBranchTitle: branchTitle })
    // 只有玩家还停在任务所属分支上时才刷新界面；切走后继续跑，但不把内容串到别的分支。
    const guardedSet = (partial: StoreState | Partial<StoreState> | ((state: StoreState) => StoreState | Partial<StoreState>)) => {
      if (viewingTask(task)) set(partial as never)
    }
    // 这次操作开始时拍下模型配置：同一操作里的后续调用（真相 → 审查 → 开场、行动 → 状态补全 → 格式修复）
    // 和切走后在后台继续跑的这一局都用它；中途在顶部 / API 面板换模型只影响之后新发起的操作
    const llmSnapshot = captureLlmSnapshot()
    // 当前正在流式输出的那次调用。State-Sync 补丁和格式修复调用的输出不是正文：
    // 不写进故事区的 streamText（以前状态补全的 JSON 会拼到正文末尾，修复期间正文会被替换跳变）
    let liveCall: { stage: string; kind: string } | null = null
    const auxiliaryCall = (): boolean => !!liveCall && (liveCall.stage === 'state_sync' || liveCall.kind !== 'primary')
    const callbacks: GameCallbacks = {
      signal: abort.signal,
      llmSnapshot,
      onWarning: (message) => guardedSet({ notice: message }),
      onValidation: (report) => {
        recordJournalEvent(session, 'validation', '程序校验 · ' + report.label, {
          stage: report.stage,
          ok: report.ok,
          errors: report.errors ?? [],
          warnings: report.warnings ?? [],
          detail: report.detail ?? '',
        })
        guardedSet((state) => ({
          process: [...state.process, {
          id: 'validation-' + report.stage + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          stage: 'validate:' + report.stage,
          label: '程序校验 · ' + report.label,
          kind: 'validation' as const,
          status: report.ok ? 'done' as const : 'failed' as const,
          startedAt: Date.now(),
          endedAt: Date.now(),
          note: report.ok ? (report.warnings?.join('；') || '通过') : undefined,
          error: report.ok ? undefined : (report.errors?.join('；') || report.label + '未通过'),
            validation: report,
          }],
        }))
      },
      onText: (delta) => {
        if (auxiliaryCall()) return
        task.stream.streamText += delta
        guardedSet({ streamText: task.stream.streamText })
      },
      onReasoning: (delta) => {
        task.stream.thinkingStream += delta
        guardedSet({ thinkingStream: task.stream.thinkingStream })
      },
      onToolText: (delta) => {
        if (auxiliaryCall()) return
        task.stream.streamText += delta
        guardedSet({ streamText: task.stream.streamText })
      },
      // onToolText 是增量回调；这里再从累计参数提取一次作为兜底，
      // 避免不同 provider 的 tool_call SSE 分片方式导致正文流不出来。
      // 补丁 / 修复调用只更新过程面板的工具参数，故事区停在主调用的正文上（最终落盘的也是它）。
      onToolArgs: (argsText) => {
        // 工具参数累计值也按任务分桶：另一分支的 partial JSON 不能覆盖当前分支的 toolStream / streamText。
        task.stream.toolStream = argsText
        if (auxiliaryCall()) { guardedSet({ toolStream: argsText }); return }
        const body = extractStringField(argsText, 'body')
        if (body !== null) task.stream.streamText = body
        guardedSet(body !== null ? { toolStream: argsText, streamText: body } : { toolStream: argsText })
      },
      onStage: (stage) => {
        if (task.session.caseInstanceId === null) set({ lobbyStage: stage })
        else {
          // 建案后第一次看到案件：开局草稿立即作废，不等 finally——写开场时刷新就到不了 finally，
          // 草稿留着会让下次「新案件」回到这份已经建好的卷宗，再点「进入案件」就重复建案
          if (task.startedInPrep && !task.caseSeen) {
            task.caseSeen = true
            clearPrepDraft()
          }
          if (get().lobbyBusy) syncViewBusy() // 建案后立刻撤掉「大厅生成中」标记，别再拦切换案件
        }
        // state_sync 是行动后的补丁调用，不应把刚流出来的正文清掉；其余阶段切换时清空上一阶段的流式文本。
        const auxiliary = stage === 'state_sync'
        if (!viewingTask(task)) {
          // 后台任务只更新自己的槽，绝不写当前界面的流式字段；切回来时整槽恢复。
          task.stream.stageLabel = stageProgress(stage)
          if (!auxiliary) {
            if (task.stream.streamStage !== stage) { task.stream.streamText = ''; task.stream.thinkingStream = ''; task.stream.toolStream = '' }
            task.stream.streamStage = stage
          }
          return
        }
        guardedSet((state) => {
        const hasRunningSameStage = state.process.some((entry) => entry.status === 'running' && entry.stage === stage)
        // 同阶段重试（上一轮已失败）也要清空，避免新条目录到上一轮的参数。
        const reset = !auxiliary && (state.streamStage !== stage || !hasRunningSameStage)
        const label = stageProgress(stage)
        task.stream.stageLabel = label
        if (!auxiliary) task.stream.streamStage = stage
        if (reset) { task.stream.streamText = ''; task.stream.thinkingStream = ''; task.stream.toolStream = '' }
        return {
          stageLabel: label,
          streamStage: task.stream.streamStage,
          streamText: task.stream.streamText,
          thinkingStream: task.stream.thinkingStream,
          toolStream: task.stream.toolStream,
          process: [...state.process, {
            id: stage + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            stage,
            label: stageProgress(stage),
            status: 'running' as const,
            startedAt: Date.now(),
            ...(operation?.tag ? { tag: operation.tag } : {}),
            ...(operation?.mode ? { tagMode: operation.mode } : {}),
          }],
        }
        })
      },
      onStageResult: (stage, result) => guardedSet((state) => {
        const entries = [...state.process]
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].stage !== stage) continue
          entries[i] = {
            ...entries[i],
            ...(result.status ? { status: result.status } : {}),
            ...(result.error !== undefined ? { error: result.error } : {}),
            ...(result.note !== undefined ? { note: result.note } : {}),
            ...(result.status === 'failed' ? { endedAt: entries[i].endedAt ?? Date.now() } : {}),
          }
          break
        }
        return { process: entries }
      }),
      onStateSync: () => guardedSet({}),
      onCallStart: (call) => {
        liveCall = { stage: call.stage, kind: call.kind ?? 'primary' }
        guardedSet((state) => {
        const entries = [...state.process]
        let index = -1
        const kind = call.kind ?? 'primary'
        for (let i = entries.length - 1; i >= 0; i--) {
          if (entries[i].status !== 'running' || entries[i].stage !== call.stage) continue
          if ((entries[i].call?.kind ?? 'primary') !== kind) continue
          index = i
          break
        }
        if (index >= 0) {
          entries[index] = {
            ...entries[index],
            tools: call.tools,
            call,
          }
        } else {
          entries.push({
            id: 'call-start-' + call.turnId + '-' + call.stage + '-' + kind + '-' + entries.length,
            stage: call.stage,
            label: callLabelOf(call),
            kind: kind === 'primary' ? 'call' : 'repair',
            status: 'running',
            startedAt: Date.parse(call.startedAt) || Date.now(),
            tools: call.tools,
            call,
            ...(operation?.tag ? { tag: operation.tag } : {}),
            ...(operation?.mode ? { tagMode: operation.mode } : {}),
          })
        }
        return { process: entries }
        })
      },
      onCall: (call) => {
        appendJournalCall(session, call)
        guardedSet((state) => {
          const entries = [...state.process]
          const kind = call.kind ?? 'primary'
          let index = -1
          for (let i = entries.length - 1; i >= 0; i--) {
            if (entries[i].status !== 'running' || entries[i].stage !== call.stage) continue
            if ((entries[i].call?.kind ?? 'primary') !== kind) continue
            index = i
            break
          }
          const endedAt = Date.parse(call.startedAt) + (call.durationMs ?? 0)
          const completed: ProcessEntry = {
            ...(index >= 0 ? entries[index] : {}),
            id: index >= 0 ? entries[index].id : 'call-' + call.turnId + '-' + call.stage + '-' + kind + '-' + entries.length,
            stage: call.stage,
            label: callLabelOf(call),
            kind: kind === 'primary' ? 'call' : 'repair',
            status: call.ok ? 'done' : 'failed',
            startedAt: index >= 0 ? entries[index].startedAt : Date.parse(call.startedAt) || Date.now(),
            endedAt: Number.isFinite(endedAt) ? endedAt : Date.now(),
            durationMs: call.durationMs,
            tools: call.tools,
            call,
            ...(index >= 0 ? {} : { ...(operation?.tag ? { tag: operation.tag } : {}), ...(operation?.mode ? { tagMode: operation.mode } : {}) }),
          }
          if (index >= 0) entries[index] = completed
          else entries.push(completed)
          return { process: entries }
        })
      },
    }
    const phaseBefore = session.state.phase
    const transcriptBefore = session.transcript.length
    try {
      await fn(session, callbacks)
      if (task.discarded) {
        // 分支 / 案件在生成途中被删掉了：结果不落盘、不写运行记录（否则留下孤儿 journal）
        set({ notice: taskLabelOf(task) + '已删除，进行中的生成已中断，这次结果不会保存' })
        return
      }
      const journalError = persistJournal(session)
      reportStepSave(session)
      rememberPendingRebound(session)
      const storageError = session.persistError ?? session.store.lastStorageError ?? journalError
      clearPendingTurn(session.caseInstanceId, session.branchId)
      if (viewingTask(task)) {
        set({ ...safeSnapshot(session), error: storageError, ...(task.session.caseInstanceId === null ? { prepError: null } : {}), thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' })
      } else {
        // 别的分支跑完：不抢当前视图，只提示；会话原样留着，切回来时接回（理解卡 / 待写回弹都在它身上）。
        // busy 由 finally 按「当前分支是否还有任务」重算。
        parkSession(session)
        set({
          notice: task.startedInPrep
            ? (session.caseInstanceId ? taskLabelOf(task) + '已建好，在侧栏点开它即可继续' : '开局准备已完成，点「新案件」回到候选页即可继续')
            : taskLabelOf(task) + '已完成，切回该分支即可看到新内容',
        })
      }
      // 一次 AI 操作可能新建分支/案件，通知侧栏重读清单。
      get().bumpCases()
      // 只有「这一局刚打到结局」才自动弹结算；读档/切分支不弹。
      if (phaseBefore !== 'ended' && session.state.phase === 'ended' && session.branchId) {
        set({ justEnded: { branchId: session.branchId, at: Date.now() } })
      }
    } catch (error) {
      if (task.discarded) {
        clearPendingTurn(session.caseInstanceId, session.branchId)
        set({ notice: taskLabelOf(task) + '已删除，进行中的生成已中断，这次结果不会保存' })
        return
      }
      const journalError = persistJournal(session)
      reportStepSave(session)
      rememberPendingRebound(session)
      const storageError = session.persistError ?? session.store.lastStorageError ?? journalError
      const message = error instanceof Error ? error.message : String(error)
      const canceled = message.includes('已取消本次生成')
      const repair = error instanceof FormatRepairNeededError ? error : null
      const contract = repair ? contractOf(repair.stage) : null
      const regenerateOperation = operation?.regenerate ?? operation?.retry
      // 后日谈的「重新生成」必须真的重跑后日谈：外层 act/confirmAccusation 的 retry 已被结局挡回，
      // 复用它会让失败卡按钮静默失效并关闭卡片。
      const regenerateRepair: (() => Promise<void>) | null = repair?.stage === 'epilogue'
        ? async () => {
          repairsByRun.delete(task.runId)
          set({ pendingRepair: null })
          await get().regenerateEpilogue()
        }
        : regenerateOperation
          ? async () => {
            repairsByRun.delete(task.runId)
            set({ pendingRepair: null })
            await regenerateOperation()
          }
          : null
      // 这一步其实已经提交了（例如行动打到 social_fail，之后后日谈才失败）：玩家消息已经进了正文，
      // 不能再挂「生成失败 · 重新生成」气泡——再点就是把同一句行动执行第二遍。
      const committed = session.transcript.length > transcriptBefore
      const pending: PendingFormatRepair | null = repair ? {
        runId: task.runId,
        stage: repair.stage,
        label: repair.label,
        issues: repair.issues,
        attempts: repair.attempts,
        options: repair.failureOptions,
        regenerateLabel: contract?.regenerateLabel ?? '重新生成这一阶段',
        cancelLabel: contract?.cancelLabel ?? '取消 / 返回',
        retry: async () => {
          // 用出错时的那个会话对象续跑：续跑闭包改的就是它，成功后界面也落在它身上。
          // 以前用 get().session——切走再切回后那是另一个对象，修好的回合看不见、下一回合 turnId 重复。
          await run(async (_session, callbacks) => {
            repair.bindCallbacks?.(callbacks)
            if (!repair.resume) throw new Error('该阶段没有可续跑的修复入口，请选择重新生成这一阶段')
            await repair.resume(callbacks)
          }, operation, { session })
        },
        regenerate: regenerateRepair,
        cancel: () => {
          repairsByRun.delete(task.runId)
          set((state) => ({ pendingRepair: null, error: null, process: state.process.map(dropRetry) }))
          // 回弹失败卡：主张已经确认，不丢待写的回弹（那等于零代价撤回），只收起卡片。
          if (repair.stage === 'accusation_rebound') {
            set({ notice: '现场反应还没写完：输入框上方可以随时「补写现场反应」，补写之前不能继续行动或再次指认' })
            return
          }
          // 后日谈的「取消」语义是接受结局摘要，沿用现有出口，不调用模型。
          if (repair.stage === 'epilogue' && session.state.ending) {
            try {
              acceptEndingSummaryController(session)
              persistJournal(session)
              clearPendingTurn(session.caseInstanceId, session.branchId)
              if (viewingTask(task)) set({ ...snapshot(session), error: null })
            } catch (err) {
              set({ error: err instanceof Error ? err.message : String(err) })
            }
          }
        },
      } : null
      if (pending) repairsByRun.set(task.runId, pending)
      // pending 必须落在任务所属分支上：切走之后 get().pendingTurn 已经是另一个分支的消息了。
      const storedPending = loadPendingTurn(session.caseInstanceId, session.branchId)
      const taskPendingText = options?.pendingTurn?.text ?? storedPending?.text
      const taskPendingStartedAt = options?.pendingTurn?.startedAt ?? storedPending?.startedAt
      const currentPending = get().pendingTurn
      if (committed) {
        clearPendingTurn(session.caseInstanceId, session.branchId)
      } else if (taskPendingText) {
        savePendingTurn(session.caseInstanceId, session.branchId, {
          text: taskPendingText,
          startedAt: taskPendingStartedAt ?? Date.now(),
          status: canceled ? 'stopped' : 'failed',
          error: message,
        })
      }
      if (task.session.caseInstanceId === null) {
        // 准备期（抽卷宗 / 建案，还没建案）：把原因留在「生成进度」那一屏就地重试
        set({ prepError: canceled ? null : { stage: task.stage ?? '', message } })
      }
      // 结局已经落地（只是后日谈失败）：照样自动弹一次结局卡，「重新生成后日谈 / 使用结局摘要」都在那里
      if (phaseBefore !== 'ended' && session.state.phase === 'ended' && session.branchId) {
        set({ justEnded: { branchId: session.branchId, at: Date.now() } })
      }
      if (!viewingTask(task)) {
        // 失败发生在别的分支上：不动当前界面（也不清它的流式状态），只留提示；
        // 会话和修复卡都按 run 留着，切回去还能接着修 / 重新生成。
        parkSession(session)
        const who = taskLabelOf(task)
        set({
          notice: repair
            ? who + '的格式修复没通过，切回去可以在修复卡里继续'
            : who + (canceled ? '已停止' : '生成失败：' + message) + '，切回去可以重新生成',
        })
        return
      }
      set((state) => {
        const process = [...state.process]
        // 失败可能发生在「模型调用已成功、程序校验才发现不合法」的阶段。
        // 这时最后一条是 done，也必须标成失败，否则过程面板会把一次失败伪装成完成。
        let index = -1
        for (let i = process.length - 1; i >= 0; i--) {
          if (process[i].startedAt >= startedAt) { index = i; break }
        }
        if (index >= 0) {
          process[index] = {
            ...process[index],
            status: canceled ? 'stopped' as const : 'failed' as const,
            endedAt: process[index].endedAt ?? Date.now(),
            error: message,
            // 已经提交的那一步不能「重试」（会把同一句行动再执行一遍）
            retry: committed ? undefined : (pending?.retry ?? operation?.retry),
          }
        }
        return {
          ...safeSnapshot(session),
          process,
          busy: false,
          pendingRepair: pending,
          // 所有 AI 生成失败的原因都统一回到顶部居中提示（与游戏内一致）；
          // 横幅里不再放「重试」——重试就在出错的那个阶段旁边点。
          error: currentPending && !committed ? null : (canceled ? null : (storageError ? message + '；' + storageError : message)),
          pendingTurn: !committed && state.pendingTurn
            ? {
                ...state.pendingTurn,
                status: canceled ? 'stopped' as const : 'failed' as const,
                error: message,
              }
            : null,
          thinkingStream: '',
          streamText: '',
          toolStream: '',
          streamStage: null,
          stageLabel: '',
        }
      })
    } finally {
      const index = activeTasks.indexOf(task)
      if (index >= 0) activeTasks.splice(index, 1)
      if (task.session.caseInstanceId === null) set({ lobbyStage: null })
      syncViewBusy()
      // 准备期的进度（候选 / 难度 / 生成完成）随手存一份草稿
      if (!task.discarded) savePrepDraft(session)
    }
  }

  /**
   * 重新跑一个行动回合：从它的上一检查点新建分支，用给定输入重发。
   *
   * 「重新生成」= 原输入再跑一次；「改写」= 用改写的输入跑。
   * 两者只有输入、分支名和标签不同，其余（检查点、分支、失败回滚、pending）完全共用。
   */
  async function rerunActionTurn(input: {
    turnId: string
    /** 省略时沿用该回合原始输入（重新生成）；改写时传入新文本。 */
    text?: string
    tag: string
    mode: 'regenerate' | 'rewrite'
    /** 分支名后缀：正文分支 / 改写 */
    branchSuffix: string
    missingMessage: string
  }): Promise<void> {
    const session = get().session
    if (branchHasTask(session.branchId)) {
      set({ notice: '这条分支还在生成，等它结束后再试' })
      return
    }
    if (session.state.ending) {
      set({ notice: input.mode === 'rewrite' ? '本局已经结束，不能再改写行动' : '本局已经结束，不能重新生成' })
      return
    }
    const entry = session.transcript.find((item) => item.turnId === input.turnId && item.stepType === 'action') ?? null
    if (!entry) {
      set({ error: input.missingMessage })
      return
    }
    const nextText = String(input.text ?? entry.playerInput ?? '').trim()
    if (!nextText) {
      set({ error: '改写内容不能为空' })
      return
    }
    const index = session.checkpoints.findIndex((checkpoint) => checkpoint.turnId === input.turnId)
    let before = index > 0 ? session.checkpoints[index - 1] : null
    let round = index >= 0 ? session.checkpoints[index].turnNumber : Math.max(1, entry.turnSeq - 1)
    if (!before) {
      // 早期分支只存了分叉点一个快照。这条回复是从父分支继承来的，本分支没有它前面的快照，
      // 就去整案里找（新分叉已经完整继承家谱，正常不会走到这里）。
      const found = session.caseInstanceId
        ? (() => {
            try { return session.store.findPredecessorOfTurn(session.caseInstanceId!, input.turnId) } catch { return null }
          })()
        : null
      if (found) {
        before = found.predecessor
        round = found.turnNumber
      }
    }
    if (!before) {
      set({ error: '这条回复之前没有可用的存档点，无法重跑；可以改从更早的回复重新生成。' })
      return
    }
    try {
      const branched = branchFromCheckpoint(session, before.turnId, '第 ' + round + ' 轮' + input.branchSuffix)
      parkSession(session)
      persistJournal(branched)
      set({ ...snapshot(branched), process: processFromJournal(branched.journal), error: null, busy: false, pendingTurn: null, pendingRepair: null })
      await get().act(nextText, { tag: input.tag, mode: input.mode })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * 失败卡上的「从上一检查点重跑本回合（新分支）」：这一回合还没提交，
   * 要从当前最后一个检查点分出新分支、重发的是**这次**的输入。
   * 以前复用 regenerateLastTurn，重跑的是上一回合，这次的输入就丢了（审查 A3）。
   */
  async function rerunFromLatestCheckpoint(text: string, meta?: ProcessTagMeta): Promise<void> {
    const session = get().session
    if (branchHasTask(session.branchId)) {
      set({ notice: '这条分支还在生成，等它结束后再试' })
      return
    }
    if (session.state.ending) {
      set({ notice: '本局已经结束，不能再重跑这一回合' })
      return
    }
    const last = session.checkpoints[session.checkpoints.length - 1] ?? null
    if (!last) {
      set({ error: '这一回合之前没有可用的存档点，无法新建分支重跑；可以直接重新发送这句行动' })
      return
    }
    try {
      const round = session.state.turnCount + 1
      const branched = branchFromCheckpoint(session, last.turnId, '第 ' + round + ' 轮正文分支')
      parkSession(session)
      // 这句话改到新分支上重发：原分支上那条「生成失败」气泡不用再挂着
      clearPendingTurn(session.caseInstanceId, session.branchId)
      persistJournal(branched)
      set({ ...snapshot(branched), process: processFromJournal(branched.journal), error: null, busy: false, pendingTurn: null, pendingRepair: null })
      await get().act(text, { tag: meta?.tag ?? TAG_META.regenerate.label, mode: meta?.mode ?? 'regenerate' })
    } catch (error) {
      set({ error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** 当前分支回到「待写开场」后，统一走这条调用；失败重试只重跑开场，不再新建分支。 */
  async function startOpeningRun(): Promise<void> {
    await run((session, callbacks) => startGame(session, callbacks), createAiOperation({
      label: '重写开场',
      stage: 'opening',
      tag: '重写开场',
      mode: 'regenerate',
      retry: () => startOpeningRun(),
    }))
  }

  return {
    session: initialSession,
    view: playerView(initialSession),
    history: [],
    busy: false,
    busyBranchIds: [],
    lobbyBusy: false,
    lobbyBusyStartedAt: null,
    lobbyStage: null,
    prepError: null,
    busyBranchId: null,
    busyBranchTitle: null,
    error: null,
    notice: null,
    thinkingStream: '',
    streamText: '',
    toolStream: '',
    streamStage: null,
    stageLabel: '',
    busyStartedAt: null,
    process: [],
    lastOperation: null,
    pendingRepair: null,
    pendingTurn: null,
    pendingUnderstanding: null,
    reboundPending: null,
    truthView: null,
    checkpoints: [],
    journal: journalOf(initialSession),
    casesRevision: 0,
    justEnded: null,

    bumpCases() {
      set((state) => ({ casesRevision: state.casesRevision + 1 }))
    },

    consumeJustEnded() {
      set({ justEnded: null })
    },

    resumePrepPage() {
      const current = get()
      // 抽卷宗 / 建案还在跑：回到任务自己的会话（同一个 runId），不新建。
      // 以前这里总是 newGameSession() 拿一个新 runId，而 busy 是按 runId 认任务的——
      // 进度一下子消失、按钮又能点，再点「进入案件」就重复建案（审查 A4 / E6：经验 #89 的
      // 「按 activeTasks 重算 busy」被 11-21 的 runId 改动绕过了）。
      const lobbyTask = activeTasks.find((task) => task.session.caseInstanceId === null) ?? null
      if (lobbyTask) {
        if (current.session !== lobbyTask.session) {
          parkSession(current.session)
          set({
            ...snapshot(lobbyTask.session),
            process: liveProcessByRun.get(lobbyTask.runId) ?? [],
            lastOperation: lobbyTask.operation ?? null,
            error: null,
            notice: null,
          })
        }
        syncViewBusy()
        syncPendingRepair()
        return true
      }
      const draft = loadPrepDraft()
      if (!draft) return false
      // 草稿对应的案件早就建好了（写开场时刷新，没来得及清草稿）：作废，别把同一份卷宗再建一次
      if (draftAlreadyBuilt(current.session.store, draft.runId)) {
        clearPrepDraft()
        return false
      }
      // 还停在准备期（没有案件）时切走再切回：这是**同一次开局**，
      // 过程记录和「最近一次操作」都要留着，否则「查看过程」只剩一句空话，
      // 失败后切页面回来也没法就地重试。
      const samePrepRun = !current.session.caseInstanceId
      // 从别的案件切回来：把原来那份准备期会话原样接回来（runId 一样 → 过程记录、
      // 失败卡、「再修复一次」的续跑闭包都还在）。以前这里总是重建新会话，runId 一变，
      // liveProcessByRun 里的记录就取不到了，「查看过程」只剩空话。
      const parkedPrep = !samePrepRun && draft.runId ? takeParkedPrep(draft.runId) : null
      if (parkedPrep) {
        parkSession(current.session)
        set({
          ...snapshot(parkedPrep.session),
          process: processForRun(parkedPrep.session),
          lastOperation: parkedPrep.ui.lastOperation,
          prepError: parkedPrep.ui.prepError,
          pendingRepair: null,
          busy: false,
          busyBranchIds: [],
          error: null,
          notice: null,
          ...(current.lobbyBusy ? {} : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
          busyStartedAt: null,
          pendingTurn: null,
        })
        syncViewBusy()
        syncPendingRepair()
        return true
      }
      parkSession(current.session)
      const session = newGameSession()
      applyPrepDraft(session, draft)
      set({
        ...snapshot(session),
        // 接不回原会话（刷新过 / 被淘汰）：至少把那次开局的过程记录从 liveProcessByRun 里捞回来。
        // 条目上的 retry 闭包属于旧会话，先剥掉，免得点了重试打到已废弃的会话上。
        process: samePrepRun ? current.process : (draft.runId ? (liveProcessByRun.get(draft.runId) ?? []).map(dropRetry) : []),
        lastOperation: samePrepRun ? current.lastOperation : null,
        prepError: samePrepRun ? current.prepError : null,
        pendingRepair: null,
        busy: false,
        busyBranchIds: [],
        error: null,
        notice: null,
        // 任务还在跑时保留流式文本与阶段名：切回来能接着看，不用等下一次回调
        ...(current.lobbyBusy ? {} : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        busyStartedAt: null,
        pendingTurn: null,
      })
      // 后台可能还有分支任务：按真实任务重算 busy 与侧栏转圈
      syncViewBusy()
      syncPendingRepair()
      return true
    },

    clearPrepDraft() {
      clearPrepDraft()
    },

    init() {
      // 离开的这一局原样留着（理解卡 / 待写回弹 / 后台任务都在它身上），切回来时接回
      parkSession(get().session)
      const session = newGameSession()
      set({ ...snapshot(session), process: [], lastOperation: null, pendingRepair: null, error: null, notice: null, thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '', busyStartedAt: null })
      // 后台可能还有分支在跑：busy / 侧栏转圈按真实任务重算，不直接清零（以前写死 busyBranchIds: []，转圈会消失）
      syncViewBusy()
    },

    restoreLatest() {
      const current = get().session
      try {
        // 写开场时刷新：草稿没来得及清，它对应的案件其实已经建好了——作废，免得「新案件」再建一次
        const draft = loadPrepDraft()
        if (draft && draftAlreadyBuilt(current.store, draft.runId)) clearPrepDraft()
        // 优先回到上次在玩的案件（以前总是进入「最新创建」的那个）
        const restored = resumeLatestCase(current, loadLastPlayedCase())
        if (!restored) {
          // 没有可恢复的案件：如果之前停在场景候选/难度，回到那一屏
          if (get().resumePrepPage()) return true
          return false
        }
        restorePendingReboundInto(restored)
        // 恢复正在生成的分支时不能写死 busy:false：要按真实任务恢复流式读数、输入锁与停止按钮。
        const activeStream = activeTasks.find((task) => task.runId === restored.runId)?.stream
        set({
          ...snapshot(restored),
          process: processForRun(restored),
          lastOperation: null,
          pendingRepair: repairsByRun.get(restored.runId) ?? null,
          error: null,
          notice: null,
          pendingTurn: restorePendingTurn(restored),
          ...(activeStream ? { ...activeStream } : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        })
        syncViewBusy()
        syncPendingRepair()
        return true
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
        return false
      }
    },

    loadCase(caseInstanceId, branchId) {
      if (get().lobbyBusy) {
        set({ notice: '正在生成卷宗：点生成进度卡上的「中断」，或等它结束再切换案件' })
        return
      }
      const current = get().session
      // 离开准备期页面（场景候选/难度）时先存一份草稿，切回来还能接着选
      savePrepDraft(current)
      try {
        if (branchId) current.store.switchBranch(caseInstanceId, branchId)
        parkSession(current)
        // 同一局切走再切回（或点一下侧栏里的当前分支）：接回原来的会话对象，不从仓库重建
        const restored = resumeForView(current, caseInstanceId, branchId)
        // 回到正在生成的分支：从该任务自己的槽恢复流式读数，绝不能沿用上一个分支的全局文本。
        const activeStream = activeTasks.find((task) => task.runId === restored.runId)?.stream
        set({
          ...snapshot(restored),
          process: processForRun(restored),
          lastOperation: null,
          error: null,
          notice: null,
          pendingTurn: restorePendingTurn(restored),
          ...(activeStream ? { ...activeStream } : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        })
        syncViewBusy()
        syncPendingRepair()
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
        tag: TAG_META.reroll.label,
        mode: 'reroll',
        retry: () => get().rerollScenes(),
      }))
    },

    chooseScene(index) {
      const session = get().session
      chooseSceneController(session, index)
      // 换了卷宗：上一份的失败卡（以及它记着的旧难度重试）不能跟过来
      set({ ...snapshot(session), prepError: null })
      savePrepDraft(session)
    },

    backToScenes() {
      const session = get().session
      try {
        backToSceneSelectController(session)
        // 难度页的失败卡不带回卷宗页：在卷宗页点它的「重试」只会报「当前阶段不能选择难度」
        set({ ...snapshot(session), error: null, prepError: null })
        savePrepDraft(session)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    backToNewCase() {
      const session = get().session
      // 自定义场景原文留在 session（新案件页会回填输入框），草稿也留着，刷新还能接着改
      session.state = { ...session.state, phase: 'lobby' }
      set({ ...snapshot(session), error: null, prepError: null })
      savePrepDraft(session)
    },

    startCustomCase(premise) {
      const session = get().session
      try {
        startCustomCaseController(session, premise)
        persistJournal(session)
        set({ ...snapshot(session), error: null })
        savePrepDraft(session)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async chooseDifficulty(difficulty) {
      // 真相已锁定、开场失败时（仍停在难度页），重试与重新生成都只重写开场，不重新生成案件。
      // 以前只有 regenerate 有这个判断：过程面板里的「重试」走 retry，整套真相重跑、再建一个案件（审查 A5）。
      const retryOrOpening = (): Promise<void> => {
        const current = get().session
        if (current.blueprint && current.caseInstanceId && current.transcript.length === 0 && current.state.phase === 'difficulty-select') {
          return startOpeningRun()
        }
        return get().chooseDifficulty(difficulty)
      }
      await run((session, callbacks) => chooseDifficultyController(session, difficulty as never, callbacks), createAiOperation({
        label: '生成案件真相并开局',
        stage: 'truth_generate',
        retry: retryOrOpening,
        regenerate: retryOrOpening,
      }))
    },

    async writeOpening() {
      const session = get().session
      if (get().busy) return
      if (!session.blueprint || !session.caseInstanceId) {
        set({ error: '当前没有已锁定的案件，无法补写开场' })
        return
      }
      if (session.transcript.length > 0) {
        set({ error: '这条分支已经有开场了' })
        return
      }
      // 真相已锁定、只差开场：直接在当前案件上写第一幕，不重新生成真相、不新建分支
      await run((target, callbacks) => startGame(target, callbacks), createAiOperation({
        label: '补写开场',
        stage: 'opening',
        tag: '补写开场',
        mode: 'regenerate',
        retry: () => get().writeOpening(),
      }))
    },

    async regenerateOpening() {
      const session = get().session
      if (get().busy) return
      if (!session.blueprint || !session.caseInstanceId || !session.branchId) {
        set({ error: '当前没有可重写开场的案件' })
        return
      }
      if (session.state.ending) {
        set({ error: '本局已经结束，不能重写开场' })
        return
      }
      try {
        const branches = session.store.listBranches(session.caseInstanceId)
        const forkCount = branches.filter((item) => item.parentBranchId === session.branchId && !item.forkFromTurnId).length
        const title = '开场分支' + (forkCount > 0 ? ' ' + (forkCount + 1) : '')
        const branched = branchFromOpening(session, title)
        parkSession(session)
        persistJournal(branched)
        set({
          ...snapshot(branched),
          process: processFromJournal(branched.journal),
          lastOperation: null,
          pendingRepair: null,
          error: null,
          busy: false,
        })
        await startOpeningRun()
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async act(text, meta) {
      if (get().busy) return
      const trimmed = String(text ?? '').trim()
      if (!trimmed) return
      const pending: PendingAction = {
        text: trimmed,
        startedAt: Date.now(),
        status: 'running',
        retry: () => get().act(trimmed, meta),
      }
      await run((session, callbacks) => actController(session, trimmed, callbacks), createAiOperation({
        label: '推演行动回合',
        stage: 'turn',
        ...(meta?.tag ? { tag: meta.tag } : {}),
        ...(meta?.mode ? { mode: meta.mode } : {}),
        retry: () => get().act(trimmed, meta),
        // 失败卡上的「从上一检查点重跑本回合（新分支）」：重发的是这次的输入，不是上一回合
        regenerate: () => rerunFromLatestCheckpoint(trimmed, meta),
      }), { pendingTurn: pending })
    },

    /**
     * 改案件名：只改案件标题（蓝图里的原名不可变）。
     * 存档目录名跟着案件名走：先在服务端整目录改名（运行记录跟着走），成功后才改内存；
     * 失败就保持原名并提示。以前是「先删旧目录、再异步写新目录」，运行记录必丢，写失败整案消失。
     */
    async renameCase(caseInstanceId: string, name: string) {
      const session = get().session
      const before = session.store.getCase(caseInstanceId)
      if (!before) { set({ error: '案件不存在' }); return }
      const trimmed = String(name ?? '').trim()
      if (!trimmed) { set({ error: '案件名不能为空' }); return }
      if (trimmed === before.caseName) return
      const previousName = before.caseName
      try {
        const result = await renameCaseWithFolder(caseInstanceId, trimmed, () => {
          session.store.renameCase(caseInstanceId, trimmed)
        })
        if (!result.ok) {
          set({ error: '改名没有成功，案件名仍是「' + previousName + '」：' + (result.error ?? '未知原因') })
          get().bumpCases()
          return
        }
        const next = session.store.getCase(caseInstanceId)
        const current = get().session
        if (current.caseInstanceId === caseInstanceId) {
          current.selectedCaseName = next?.caseName ?? trimmed
          // 只刷新视图，不碰乐观回显：生成中改名时，刚发出的那条消息不能消失
          set({ ...liveSnapshot(current) })
        }
        get().bumpCases()
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
        get().bumpCases()
      }
    },

    async deleteCase(caseInstanceId: string) {
      const session = get().session
      const target = session.store.getCase(caseInstanceId)
      if (!target) { set({ error: '案件不存在' }); return }
      const item = { caseName: target.caseName, caseInstanceId }
      const folder = resolveCaseFolder(item)
      try {
        session.store.deleteCase(caseInstanceId)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
        return
      }
      // 这个案件上还在跑的生成一起中断：否则请求继续跑、继续计费，跑完还提示「切回即可看到」
      get().abortTasksFor(caseInstanceId)
      void syncCaseDeletionToBrowser(caseInstanceId)
      get().bumpCases()
      if (get().session.caseInstanceId === caseInstanceId) get().init()
      // 目录删除排在写入队列里：不会被还没写完的快照重新建出来
      const removed = await removeCaseFiles(item)
      if (!removed) {
        set({ notice: '案件已从档案里移除，但存档目录「' + folder + '」没能删掉（可能有文件正被占用），可以稍后到 saves/cases 里手动删除。' })
      }
    },

    abortTasksFor(caseInstanceId, branchId) {
      let count = 0
      for (const task of activeTasks) {
        if (task.session.caseInstanceId !== caseInstanceId) continue
        if (branchId && task.session.branchId !== branchId) continue
        task.discarded = true
        if (!task.abort.signal.aborted) task.abort.abort()
        count++
      }
      for (const [runId, parked] of parkedSessions) {
        if (parked.caseInstanceId !== caseInstanceId) continue
        if (branchId && parked.branchId !== branchId) continue
        parkedSessions.delete(runId)
        repairsByRun.delete(runId)
      }
      return count
    },

    retrySave() {
      const session = get().session
      flushUnsavedSteps(session)
      reportStepSave(session)
      session.store.retryPersist()
      const journalError = persistJournal(session)
      if (journalError) set({ error: journalError })
    },

    async regenerateLastTurn() {
      const last = [...get().session.transcript].reverse().find((entry) => entry.stepType === 'action') ?? null
      if (!last) {
        set({ error: '还没有可重新生成的行动回合' })
        return
      }
      await get().regenerateTurn(last.turnId)
    },

    async regenerateTurn(turnId) {
      await rerunActionTurn({
        turnId,
        tag: TAG_META.regenerate.label,
        mode: 'regenerate',
        branchSuffix: '正文分支',
        missingMessage: '找不到要重新生成的行动回合',
      })
    },

    async reviseTurn(turnId, text) {
      await rerunActionTurn({
        turnId,
        text,
        tag: TAG_META.rewrite.label,
        mode: 'rewrite',
        branchSuffix: '改写',
        missingMessage: '找不到要改写的行动回合',
      })
    },

    async regenerateReasoning(turnId) {
      const session = get().session
      if (get().busy) return
      if (session.state.ending) {
        set({ error: '本局已经结束，不能重新生成' })
        return
      }
      const entry = session.transcript.find((item) => item.turnId === turnId && item.stepType === 'reasoning') ?? null
      if (!entry) {
        set({ error: '找不到要重新生成的推理复盘' })
        return
      }
      const index = session.checkpoints.findIndex((checkpoint) => checkpoint.turnId === turnId)
      const before = index > 0 ? session.checkpoints[index - 1] : null
      if (!before) {
        set({ error: '缺少可回溯的检查点，无法重新生成' })
        return
      }
      try {
        const branchCheckpoint = session.checkpoints[index]
        const round = branchCheckpoint?.turnNumber ?? Math.max(1, entry.turnSeq - 2)
        const title = '第 ' + round + ' 轮推理分支'
        const branched = branchFromCheckpoint(session, before.turnId, title)
        parkSession(session)
        persistJournal(branched)
        set({ ...snapshot(branched), process: processFromJournal(branched.journal), pendingRepair: null, error: null, busy: false })
        await get().submitHypothesis(entry.playerInput, { tag: TAG_META.regenerate.label, mode: 'regenerate' })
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

    async submitHypothesis(text, meta) {
      await run((session, callbacks) => submitHypothesisController(session, text, callbacks), createAiOperation({
        label: '推理复盘',
        stage: 'reasoning',
        ...(meta?.tag ? { tag: meta.tag } : {}),
        ...(meta?.mode ? { mode: meta.mode } : {}),
        retry: () => get().submitHypothesis(text, meta),
      }))
    },

    async prepareAccusation(text, attachedIds) {
      if (get().session.state.ending) {
        set({ notice: '本局已经结束，不能再发起终局裁决' })
        return
      }
      await run((session, callbacks) => prepareVerdict(session, text, attachedIds, callbacks), createAiOperation({
        label: '理解终局主张',
        stage: 'accuse',
        retry: () => get().prepareAccusation(text, attachedIds),
      }))
    },

    async confirmAccusation() {
      if (get().session.state.ending) {
        set({ notice: '本局已经结束；后日谈可以在结局卡里重新生成' })
        return
      }
      await run(async (session, callbacks) => {
        const running = confirmVerdict(session, callbacks)
        // 进入回弹时，pendingRebound 在第一次 await 之前就已挂上：立刻记到本地。
        // 回弹写完之前刷新 / 关窗，读档时也会恢复成「待补写现场反应」，不能零代价撤回这次指认（审查 D2）
        rememberPendingRebound(session)
        await running
      }, createAiOperation({
        // 确认后可能是终局结算，也可能是指认回弹；实际阶段由 callStage 的 onStage 覆盖。
        label: '确认主张 · 结算或现场反应',
        stage: 'epilogue',
        retry: () => get().confirmAccusation(),
      }))
    },

    async regenerateEpilogue() {
      await run((session, callbacks) => regenerateEpilogueController(session, callbacks), createAiOperation({
        label: '重新生成后日谈',
        stage: 'epilogue',
        tag: TAG_META.regenerate.label,
        mode: 'regenerate',
        retry: () => get().regenerateEpilogue(),
      }))
    },

    acceptEndingSummary() {
      const session = get().session
      try {
        acceptEndingSummaryController(session)
        persistJournal(session)
        // 打到结局的那一回合早已提交：残留的「生成失败」气泡一起清掉（否则每次打开这条分支都还在）
        clearPendingTurn(session.caseInstanceId, session.branchId)
        set({ ...snapshot(session), error: null, notice: null, lastOperation: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    cancelAccusation() {
      const session = get().session
      discardPendingVerdict(session)
      set({ ...liveSnapshot(session) })
    },

    revealTruth() {
      const session = get().session
      try {
        revealTruthController(session)
        set({ ...liveSnapshot(session) })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    branch(checkpointId, title) {
      const session = get().session
      try {
        const branched = branchFromCheckpoint(session, checkpointId, title)
        parkSession(session)
        persistJournal(branched)
        const branchTitle = session.caseInstanceId
          ? branched.store.listBranches(session.caseInstanceId).find((item) => item.branchId === branched.branchId)?.title
          : ''
        set({
          ...snapshot(branched),
          process: processFromJournal(branched.journal),
          lastOperation: null,
          pendingRepair: null,
          error: null,
          notice: '已创建分支「' + (branchTitle || title || '新分支') + '」，当前已切换过去；原分支保留。',
        })
        // 新分支上没有任务：按真实任务重算 busy。以前沿用旧分支的 busy=true，
        // 趁旧分支生成时在「案件版本」里分出的新分支，输入框和推理 / 指认按钮会一直被锁
        syncViewBusy()
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error), notice: null })
      }
    },

    switchBranch(branchId) {
      const session = get().session
      try {
        if (!session.caseInstanceId) throw new Error('当前没有案件')
        session.store.switchBranch(session.caseInstanceId, branchId)
        parkSession(session)
        // 同一局切走再切回：接回原来的会话对象（理解卡 / 待写回弹 / 修复续跑都在它身上）
        const switched = resumeForView(session, session.caseInstanceId, branchId)
        // 每个运行中的任务有自己的流式槽：进入时恢复的是该 run 的文本；离开/回到空闲分支则清空。
        const activeStream = activeTasks.find((task) => task.runId === switched.runId)?.stream
        set({
          ...snapshot(switched),
          process: processForRun(switched),
          lastOperation: null,
          error: null,
          pendingTurn: restorePendingTurn(switched),
          ...(activeStream ? { ...activeStream } : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        })
        syncViewBusy()
        syncPendingRepair()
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

    async retryFormatRepair() {
      await get().pendingRepair?.retry()
    },

    async regenerateFormatRepair() {
      const pending = get().pendingRepair
      if (!pending?.regenerate) {
        set({ error: '当前失败不支持重新生成；可以再修复一次或取消' })
        return
      }
      await pending.regenerate()
    },

    cancelFormatRepair() {
      get().pendingRepair?.cancel()
    },

    cancelCurrentRequest() {
      const current = get().session
      // 先找「界面正看着的那一局」，再退回准备期任务（还没建案时没有分支身份）
      const task = activeTasks.find((item) => item.runId === current.runId)
        ?? activeTasks.find((item) => item.session.caseInstanceId === null)
      if (!task || task.abort.signal.aborted) return
      task.abort.abort()
    },

    clearError() {
      // 关闭错误提示不丢弃修复入口：修复卡仍在，玩家可以再修或重新生成。
      set({ error: null })
    },

    setNotice(text) {
      set({ notice: text })
    },

    clearNotice() {
      set({ notice: null })
    },
  }
})

/**
 * 过程条目一有变化就按 runId 记一份实时快照；换分支/换案件回来时由 processForRun 取用。
 * 订阅放在 store 创建之后：只观察、不写 store，不会触发额外渲染。
 */
useGameStore.subscribe((state, previous) => {
  if (state.process === previous.process) return
  rememberLiveProcess(state.session.runId, state.process)
})

/** 记住「上次在玩的案件」：刷新后回到它（restoreLatest 读取）。 */
let rememberedCaseId: string | null = null
useGameStore.subscribe((state) => {
  const caseId = state.session.caseInstanceId
  if (!caseId || caseId === rememberedCaseId) return
  rememberedCaseId = caseId
  rememberLastPlayedCase(caseId)
})

/**
 * 有没有任何一局在生成：当前视图、后台分支、开局准备（抽卷宗 / 建案）都算。
 * 以前关窗保护只看 busy（= 当前视图那一局），切到别的分支后关窗不会有任何确认，后台请求直接被杀。
 */
function anyGenerating(state: StoreState): boolean {
  return state.busy || state.lobbyBusy || state.busyBranchIds.length > 0
}

/**
 * 桌面客户端：把「是否正在生成」同步给 Electron 主进程，关窗时才好弹
 * 「正在生成，退出会中断本次请求」的确认。浏览器里没有 window.desktop，这段整体跳过。
 */
const desktopBridge = (globalThis as { desktop?: { setBusy?: (busy: boolean) => void } }).desktop
if (desktopBridge?.setBusy) {
  const setBusy = desktopBridge.setBusy
  let lastBusy: boolean | null = null
  const pushBusy = (busy: boolean): void => {
    if (busy === lastBusy) return
    lastBusy = busy
    setBusy(busy)
  }
  useGameStore.subscribe((state) => pushBusy(anyGenerating(state)))
  pushBusy(anyGenerating(useGameStore.getState()))
}

/**
 * 浏览器端：有生成在跑时刷新 / 关标签页先问一句（浏览器自带的确认框）。
 * 桌面客户端由主进程自己弹确认，这里不再注册——Electron 里 beforeunload 被拦下会静默取消关窗。
 */
const browserWindow = (globalThis as { window?: Window }).window
if (!desktopBridge && browserWindow && typeof browserWindow.addEventListener === 'function') {
  browserWindow.addEventListener('beforeunload', (event: BeforeUnloadEvent) => {
    if (!anyGenerating(useGameStore.getState())) return
    event.preventDefault()
    // 旧版 Chrome / Edge 还要求设置 returnValue 才会弹确认
    event.returnValue = true
  })
}

/** 便捷选择器：只给 UI 的玩家视图。 */
export function selectPlayerView(state: StoreState): PlayerView | null {
  return state.view
}
