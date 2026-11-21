/**
 * 前端状态绑定：唯一连接 UI 与 GameController 的桥。
 *
 * UI 只读 PlayerView；pending verdict 只暴露「理解卡」字段，verdict 在确认前不出现。
 */

import { create } from 'zustand'
import type { PlayerView } from './domain/views'
import { TAG_META, stageProgress } from './domain/stage-meta'
import type { TruthRevealView } from './engine/truth-reveal'
import type { GameSession, PendingVerdict, GameJournal, ValidationReport } from './runtime/game-controller'
import {
  appendJournalCall,
  recordArchiveEvent,
  recordJournalEvent,
  newGameSession,
  playerView,
  requestSceneOptions,
  backToSceneSelect as backToSceneSelectController,
  chooseScene as chooseSceneController,
  startCustomCase as startCustomCaseController,
  chooseDifficulty as chooseDifficultyController,
  startGame,
  act as actController,
  submitHypothesis as submitHypothesisController,
  prepareVerdict,
  confirmVerdict,
  regenerateEpilogue as regenerateEpilogueController,
  acceptEndingSummary as acceptEndingSummaryController,
  discardPendingVerdict,
  revealTruth as revealTruthController,
  truthRevealView,
  branchFromCheckpoint,
  branchFromOpening,
  resumeCase,
  resumeLatestCase,
  switchGameBranch,
} from './runtime/game-controller'
import type { TranscriptEntry } from './domain/transcript'
import type { TurnCheckpoint } from './domain/checkpoint'
import type { GameCallbacks } from './runtime/game-controller'
import type { JournalCall } from './governance/journal'
import { getJournalStorageError, saveGameJournal } from './runtime/journal-store'
import { clearPendingTurn, loadPendingTurn, savePendingTurn } from './runtime/pending-turn-store'
import { resolvePendingRestore } from './runtime/pending-state'
import { extractStringField } from './runtime/stream-extract'
import { createAiOperation, type AiOperation } from './runtime/ai-operation'
import { FormatRepairNeededError, type FailureOption, type FormatIssue } from './engine/format-repair'
import { contractOf } from './engine/format-contracts'
import { caseFolderOf, removeCaseFolder } from './runtime/case-store-file'
import { applyPrepDraft, clearPrepDraft, loadPrepDraft, savePrepDraft } from './runtime/prep-draft'
import { syncCaseDeletionToBrowser } from './runtime/case-store-idb'

export interface ProcessEntry {
  id: string
  stage: string
  label: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  durationMs?: number
  tools?: string[]
  /** 操作标签（如「换一批」「重写开场」「重新生成」）；旧记录缺省。 */
  tag?: string
  /** 标签颜色类别：换一批 / 重新生成。 */
  tagMode?: 'reroll' | 'regenerate' | 'rewrite'
  call?: JournalCall
  /** 程序侧阶段结果备注（例如「审查未通过，进入修正」），不是模型错误。 */
  note?: string
  /** 失败原因；当前进程内失败条目可重试。 */
  error?: string
  /** 重新执行产生该失败的操作；持久化恢复的旧记录没有这个函数。 */
  retry?: () => Promise<void>
  /** 条目类型：模型主调用 / 格式修复调用 / 程序校验 / 分支标记。 */
  kind?: 'call' | 'repair' | 'validation' | 'branch'
  /** 程序校验详情；只有校验条目有。 */
  validation?: ValidationReport
}

/** 格式修复失败后等待玩家选择的状态；只存在于内存，不进存档。 */
export interface PendingFormatRepair {
  stage: string
  /** 人话校验名，例如「修正蓝图结构校验」。 */
  label: string
  issues: FormatIssue[]
  /** 已经用掉的自动修复次数。 */
  attempts: number
  options: FailureOption[]
  regenerateLabel: string
  cancelLabel: string
  /** 再修复一次：会再调用一次模型，仍失败会更新本卡片。 */
  retry: () => Promise<void>
  regenerate: (() => Promise<void>) | null
  cancel: () => void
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

/**
 * 同一毫秒内的过程排序：主调用 → 主校验 → 格式修复 → 修复后校验。
 * journal 的 calls/events 是分开存的，时间戳相同（或被时钟抹平）时不能靠拼接顺序。
 */
export function processOrderRank(entry: Pick<ProcessEntry, 'validation' | 'kind' | 'label'>): number {
  if (entry.validation) return entry.label.includes('（修复后）') ? 3 : 1
  if (entry.kind === 'repair') return 2
  return 0
}

/** 玩家刚发出、尚未写入 transcript 的行动；用于立即回显 + 取消后的就地重试。 */
/** 过程标签元信息：换一批 / 重新生成，普通调用不传。 */
export interface ProcessTagMeta {
  tag?: string
  mode?: 'reroll' | 'regenerate' | 'rewrite'
}

export interface PendingAction {
  text: string
  startedAt: number
  status: 'running' | 'stopped' | 'failed'
  /** 取消/失败原因，只用于 inline title，不弹大横幅。 */
  error?: string
  /** 重发同一句输入（取消/失败后点「重新生成」）。 */
  retry: () => Promise<void>
}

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
  /** 格式修复失败卡：再修复 / 重新生成 / 取消。 */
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


/** 过程面板标题：修复调用必须一眼看出不是主调用。 */
function callLabelOf(call: Pick<JournalCall, 'stage' | 'kind'>): string {
  const title = contractOf(call.stage)?.title ?? call.stage
  if (call.kind === 'format-repair') return '格式修复 · ' + title
  if (call.kind === 'tool-repair') return '工具补调 · ' + title
  return stageProgress(call.stage)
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
  const calls: ProcessEntry[] = journal.calls.map((call, index) => {
    const startedAt = Date.parse(call.startedAt)
    const started = Number.isFinite(startedAt) ? startedAt : Date.now() + index
    const error = call.ok ? undefined : call.response?.error
    return {
      id: 'journal-' + call.turnId + '-' + call.stage + '-' + index,
      stage: call.stage,
      label: callLabelOf(call),
      kind: call.kind === 'format-repair' || call.kind === 'tool-repair' ? 'repair' as const : 'call' as const,
      status: call.ok ? 'done' : (error?.includes('已取消') ? 'stopped' : 'failed'),
      startedAt: started,
      endedAt: started + (call.durationMs ?? 0),
      durationMs: call.durationMs,
      tools: call.tools,
      call,
      error,
    }
  })
  const validations: ProcessEntry[] = journal.events
    .filter((event) => event.kind === 'validation')
    .map((event, index) => {
      const raw = (event.detail ?? {}) as Record<string, unknown>
      const stage = String(raw.stage ?? '')
      const ok = raw.ok !== false
      const errors = Array.isArray(raw.errors) ? raw.errors.map(String) : []
      const warnings = Array.isArray(raw.warnings) ? raw.warnings.map(String) : []
      const detail = String(raw.detail ?? '')
      const label = event.label || '程序校验'
      return {
        id: 'journal-validation-' + event.ts + '-' + index,
        stage: 'validate:' + stage,
        label,
        kind: 'validation' as const,
        status: ok ? 'done' as const : 'failed' as const,
        startedAt: Date.parse(event.ts) || Date.now() + index,
        endedAt: Date.parse(event.ts) || Date.now() + index,
        note: ok ? (warnings.join('；') || '通过') : undefined,
        error: ok ? undefined : (errors.join('；') || label + '未通过'),
        validation: { stage, label: label.replace(/^程序校验 · /, ''), ok, errors, warnings, detail },
      }
    })
  return [...calls, ...validations].sort((a, b) =>
    a.startedAt - b.startedAt || processOrderRank(a) - processOrderRank(b),
  )
}

/**
 * 每个 run 最近一次的「实时过程条目」。
 *
 * 抽屉里的过程既包含已完成调用（journal 里有），也包含**正在进行**的那一条
 * （journal 要等调用结束才记）。换分支 / 换案件再回来时，如果只按 journal 重建，
 * 正在进行的那段就凭空消失了；这里按 runId 留一份内存快照，回来时接着显示。
 * 只在同一个页面会话里有效（刷新后由 journal 重建），条目数按 run 做上限。
 */
const liveProcessByRun = new Map<string, ProcessEntry[]>()
const MAX_LIVE_PROCESS_RUNS = 12

function rememberLiveProcess(runId: string, entries: ProcessEntry[]): void {
  if (!runId) return
  liveProcessByRun.delete(runId)
  liveProcessByRun.set(runId, entries)
  while (liveProcessByRun.size > MAX_LIVE_PROCESS_RUNS) {
    const oldest = liveProcessByRun.keys().next().value
    if (!oldest) break
    liveProcessByRun.delete(oldest)
  }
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
      pendingTurn: null,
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
    // 乐观回显只存在于内存；任何一次快照（加载/成功/切分支）都由 transcript 接替。
    pendingTurn: null,
  }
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
  }

  /**
   * 进行中的 AI 请求（可同时有多条：同一案件的不同分支可以并行生成）。
   * 每条任务带分支身份：切走分支不会中止，只有界面停在该分支时才把流式/过程状态写进 store。
   */
  const activeTasks: RunningTask[] = []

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

  /** 统一异步包装：busy/错误/流式状态，失败保留 controller 已回滚的状态。 */
  async function run(
    fn: (session: GameSession, callbacks: GameCallbacks) => Promise<unknown>,
    operation?: AiOperation,
    options?: { pendingTurn?: PendingAction; session?: GameSession },
  ): Promise<void> {
    const target = options?.session ?? get().session
    // 同一条分支不允许并发两次；不同分支可以同时跑（各自有独立存档与流式缓冲）。
    if (branchHasTask(target.branchId)) return
    const startedAt = Date.now()
    const viewing = viewingTask({ runId: target.runId })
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
        process: state.process.map((entry) => entry.status === 'running' ? { ...entry, status: 'failed' as const, endedAt: Date.now() } : entry),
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
      ...(session.branchId === null ? { stage: operation?.stage } : {}),
    }
    activeTasks.push(task)
    if (viewing) set({ busyBranchId: task.session.branchId, busyBranchTitle: branchTitle })
    // 只有玩家还停在任务所属分支上时才刷新界面；切走后继续跑，但不把内容串到别的分支。
    const guardedSet = (partial: StoreState | Partial<StoreState> | ((state: StoreState) => StoreState | Partial<StoreState>)) => {
      if (viewingTask(task)) set(partial as never)
    }
    const callbacks: GameCallbacks = {
      signal: abort.signal,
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
      onText: (delta) => guardedSet((state) => ({ streamText: state.streamText + delta })),
      onReasoning: (delta) => guardedSet((state) => ({ thinkingStream: state.thinkingStream + delta })),
      onToolText: (delta) => guardedSet((state) => ({ streamText: state.streamText + delta })),
      // onToolText 是增量回调；这里再从累计参数提取一次作为兜底，
      // 避免不同 provider 的 tool_call SSE 分片方式导致正文流不出来。
      onToolArgs: (argsText) => guardedSet(() => {
        const body = extractStringField(argsText, 'body')
        return {
          toolStream: argsText,
          ...(body !== null ? { streamText: body } : {}),
        }
      }),
      onStage: (stage) => {
        if (task.session.caseInstanceId === null) set({ lobbyStage: stage })
    else if (get().lobbyBusy) syncViewBusy() // 建案后立刻撤掉「大厅生成中」标记，别再拦切换案件
        return guardedSet((state) => {
        // state_sync 是行动后的补丁调用，不应把刚流出来的正文清掉；
        // 其余阶段切换时清空上一阶段的流式文本，避免过程面板把上一阶段的
        // 工具参数/正文错挂到当前阶段。
        const auxiliary = stage === 'state_sync'
        const hasRunningSameStage = state.process.some((entry) => entry.status === 'running' && entry.stage === stage)
        // 同阶段重试（上一轮已失败）也要清空，避免新条目录到上一轮的参数。
        const reset = !auxiliary && (state.streamStage !== stage || !hasRunningSameStage)
        return {
          stageLabel: stageProgress(stage),
          ...(auxiliary ? {} : { streamStage: stage }),
          ...(reset ? { streamText: '', thinkingStream: '', toolStream: '' } : {}),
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
      onCallStart: (call) => guardedSet((state) => {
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
      }),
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
    try {
      const phaseBefore = session.state.phase
      await fn(session, callbacks)
      const journalError = persistJournal(session)
      const storageError = session.store.lastStorageError ?? journalError
      clearPendingTurn(session.caseInstanceId, session.branchId)
      if (viewingTask(task)) {
        set({ ...safeSnapshot(session), error: storageError, ...(task.session.caseInstanceId === null ? { prepError: null } : {}), thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' })
      } else {
        // 别的分支跑完：不抢当前视图，只提示；busy 由 finally 按「当前分支是否还有任务」重算。
        set({ notice: '分支「' + (branchTitle || '其他分支') + '」已完成，切回该分支即可看到新回合' })
      }
      // 一次 AI 操作可能新建分支/案件，通知侧栏重读清单。
      get().bumpCases()
      // 只有「这一局刚打到结局」才自动弹结算；读档/切分支不弹。
      if (phaseBefore !== 'ended' && session.state.phase === 'ended' && session.branchId) {
        set({ justEnded: { branchId: session.branchId, at: Date.now() } })
      }
    } catch (error) {
      const journalError = persistJournal(session)
      const storageError = session.store.lastStorageError ?? journalError
      const message = error instanceof Error ? error.message : String(error)
      const canceled = message.includes('已取消本次生成')
      const repair = error instanceof FormatRepairNeededError ? error : null
      const contract = repair ? contractOf(repair.stage) : null
      const regenerateOperation = operation?.regenerate ?? operation?.retry
      const pending: PendingFormatRepair | null = repair ? {
        stage: repair.stage,
        label: repair.label,
        issues: repair.issues,
        attempts: repair.attempts,
        options: repair.failureOptions,
        regenerateLabel: contract?.regenerateLabel ?? '重新生成这一阶段',
        cancelLabel: contract?.cancelLabel ?? '取消 / 返回',
        retry: async () => {
          if (get().busy) return
          await run(async (_session, callbacks) => {
            repair.bindCallbacks?.(callbacks)
            if (!repair.resume) throw new Error('该阶段没有可续跑的修复入口，请选择重新生成这一阶段')
            await repair.resume(callbacks)
          }, operation)
        },
        regenerate: regenerateOperation ? async () => {
          set({ pendingRepair: null })
          await regenerateOperation()
        } : null,
        cancel: () => {
          const current = get()
          set({ pendingRepair: null, error: null })
          // 回弹失败卡取消：不做任何状态变更，只丢掉待生成的回弹，回到主张修改。
          if (repair.stage === 'accusation_rebound') {
            current.session.pendingRebound = null
            set({ ...snapshot(current.session), error: null })
            return
          }
          // 后日谈的「取消」语义是接受结局摘要，沿用现有出口，不调用模型。
          if (repair.stage === 'epilogue' && current.session.state.ending) {
            try {
              acceptEndingSummaryController(current.session)
              persistJournal(current.session)
              set({ ...snapshot(current.session), error: null })
            } catch (err) {
              set({ error: err instanceof Error ? err.message : String(err) })
            }
          }
        },
      } : null
      // pending 必须落在任务所属分支上：切走之后 get().pendingTurn 已经是另一个分支的消息了。
      const storedPending = loadPendingTurn(session.caseInstanceId, session.branchId)
      const taskPendingText = options?.pendingTurn?.text ?? storedPending?.text
      const taskPendingStartedAt = options?.pendingTurn?.startedAt ?? storedPending?.startedAt
      const currentPending = get().pendingTurn
      if (taskPendingText) {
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
      if (!viewingTask(task)) {
        // 失败发生在别的分支上：不动当前界面（也不清它的流式状态），只留提示。
        set({ notice: '分支「' + (branchTitle || '其他分支') + '」' + (canceled ? '已停止' : '生成失败：' + message) + '，切回该分支可重新生成' })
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
            retry: pending?.retry ?? operation?.retry,
          }
        }
        return {
          ...safeSnapshot(session),
          process,
          busy: false,
          pendingRepair: pending,
          // 所有 AI 生成失败的原因都统一回到顶部居中提示（与游戏内一致）；
          // 横幅里不再放「重试」——重试就在出错的那个阶段旁边点。
          error: currentPending ? null : (canceled ? null : (storageError ? message + '；' + storageError : message)),
          pendingTurn: state.pendingTurn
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
      savePrepDraft(session)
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
      persistJournal(branched)
      set({ ...snapshot(branched), process: processFromJournal(branched.journal), error: null, busy: false, pendingTurn: null })
      await get().act(nextText, { tag: input.tag, mode: input.mode })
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
      const draft = loadPrepDraft()
      if (!draft) return false
      const current = get()
      // 还停在准备期（没有案件）时切走再切回：这是**同一次开局**，
      // 过程记录和「最近一次操作」都要留着，否则「查看过程」只剩一句空话，
      // 失败后切页面回来也没法就地重试。
      const samePrepRun = !current.session.caseInstanceId
      const session = newGameSession()
      applyPrepDraft(session, draft)
      set({
        ...snapshot(session),
        process: samePrepRun ? current.process : [],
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
      // 准备期的任务可能还在跑（换一批 / 建案）：按真实任务重算 busy，
      // 别把「正在重新抽取」的进度条变成旧的候选列表。
      syncViewBusy()
      return true
    },

    clearPrepDraft() {
      clearPrepDraft()
    },

    init() {
      const session = newGameSession()
      set({ ...snapshot(session), process: [], lastOperation: null, pendingRepair: null, busy: false, busyBranchIds: [], error: null, notice: null, thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '', busyStartedAt: null })
    },

    restoreLatest() {
      const current = get().session
      try {
        const restored = resumeLatestCase(current)
        if (!restored) {
          // 没有可恢复的案件：如果之前停在场景候选/难度，回到那一屏
          if (get().resumePrepPage()) return true
          return false
        }
        set({ ...snapshot(restored), process: processForRun(restored), lastOperation: null, busy: false, error: null, notice: null, pendingTurn: restorePendingTurn(restored) })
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
        const restored = resumeCase(current, caseInstanceId, branchId)
        const enteringTask = branchHasTask(restored.branchId)
        set({
          ...snapshot(restored),
          process: processForRun(restored),
          lastOperation: null,
          error: null,
          notice: null,
          pendingTurn: restorePendingTurn(restored),
          ...(enteringTask ? {} : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        })
        syncViewBusy()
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
      set({ ...snapshot(session) })
      savePrepDraft(session)
    },

    backToScenes() {
      const session = get().session
      try {
        backToSceneSelectController(session)
        set({ ...snapshot(session), error: null })
        savePrepDraft(session)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    backToNewCase() {
      const session = get().session
      // 自定义场景原文留在 session（新案件页会回填输入框），草稿也留着，刷新还能接着改
      session.state = { ...session.state, phase: 'lobby' }
      set({ ...snapshot(session), error: null })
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
      await run((session, callbacks) => chooseDifficultyController(session, difficulty as never, callbacks), createAiOperation({
        label: '生成案件真相并开局',
        stage: 'truth_generate',
        retry: () => get().chooseDifficulty(difficulty),
        // 真相已锁定、开场失败时，只重写开场，不重新生成案件。
        regenerate: () => {
          const current = get().session
          if (current.blueprint && current.caseInstanceId && current.transcript.length === 0 && current.state.phase === 'difficulty-select') {
            return startOpeningRun()
          }
          return get().chooseDifficulty(difficulty)
        },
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
        persistJournal(branched)
        set({
          ...snapshot(branched),
          process: processFromJournal(branched.journal),
          lastOperation: null,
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
        regenerate: () => get().regenerateLastTurn(),
      }), { pendingTurn: pending })
    },

    /**
     * 改案件名：只改案件标题（蓝图里的原名不可变）。
     * 存档目录名跟着案件名走，所以重命名后会把旧目录删掉，避免留下两个文件夹。
     */
    async renameCase(caseInstanceId: string, name: string) {
      const session = get().session
      const before = session.store.getCase(caseInstanceId)
      if (!before) { set({ error: '案件不存在' }); return }
      const oldFolder = caseFolderOf({ caseName: before.caseName, caseInstanceId })
      try {
        session.store.renameCase(caseInstanceId, name)
        const next = session.store.getCase(caseInstanceId)
        const newFolder = next ? caseFolderOf({ caseName: next.caseName, caseInstanceId }) : oldFolder
        if (session.caseInstanceId === caseInstanceId) {
          session.selectedCaseName = next?.caseName ?? name
          set({ ...snapshot(session) })
        }
        get().bumpCases()
        if (oldFolder !== newFolder) void removeCaseFolder(oldFolder)
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
    },

    async deleteCase(caseInstanceId: string) {
      const session = get().session
      const target = session.store.getCase(caseInstanceId)
      if (!target) { set({ error: '案件不存在' }); return }
      const folder = caseFolderOf({ caseName: target.caseName, caseInstanceId })
      try {
        session.store.deleteCase(caseInstanceId)
        void removeCaseFolder(folder)
        void syncCaseDeletionToBrowser(caseInstanceId)
        get().bumpCases()
        if (session.caseInstanceId === caseInstanceId) get().init()
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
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
        persistJournal(branched)
        set({ ...snapshot(branched), process: processFromJournal(branched.journal), error: null, busy: false })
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
      await run((session, callbacks) => confirmVerdict(session, callbacks), createAiOperation({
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
        set({ ...snapshot(session), error: null, notice: null, lastOperation: null })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) })
      }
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
        persistJournal(branched)
        const branchTitle = session.caseInstanceId
          ? branched.store.listBranches(session.caseInstanceId).find((item) => item.branchId === branched.branchId)?.title
          : ''
        set({
          ...snapshot(branched),
          process: processFromJournal(branched.journal),
          lastOperation: null,
          error: null,
          notice: '已创建分支「' + (branchTitle || title || '新分支') + '」，当前已切换过去；原分支保留。',
        })
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error), notice: null })
      }
    },

    switchBranch(branchId) {
      const session = get().session
      try {
        const switched = switchGameBranch(session, branchId)
        const enteringTask = branchHasTask(switched.branchId)
        set({
          ...snapshot(switched),
          process: processForRun(switched),
          lastOperation: null,
          error: null,
          pendingTurn: restorePendingTurn(switched),
          // 离开正在生成的分支时清掉流式残留；回到正在生成的分支则保留，接着显示这一段。
          ...(enteringTask ? {} : { thinkingStream: '', streamText: '', toolStream: '', streamStage: null, stageLabel: '' }),
        })
        syncViewBusy()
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
  useGameStore.subscribe((state) => pushBusy(state.busy))
  pushBusy(useGameStore.getState().busy)
}

/** 便捷选择器：只给 UI 的玩家视图。 */
export function selectPlayerView(state: StoreState): PlayerView | null {
  return state.view
}