/**
 * 游戏控制器：把「蓝图 -> 四层视图 -> 干净 prompt -> 六工具 -> 状态归约」串起来。
 *
 * 这是 runtime 层，不依赖 React；UI 只通过 PlayerView 与动作 API 使用它。
 * 旧引擎仍保留用于迁移/回放，但新对局只走这里。
 */

import type { CaseBlueprint, Difficulty } from '../domain/blueprint'
import { riskBandText } from '../domain/blueprint'
import { createInitialGameState } from '../domain/state'
import type { GameState, EndingOutcome } from '../domain/state'
import type { RunManifest, TurnCheckpoint } from '../domain/checkpoint'
import { getCaseStore, type CaseStore } from './checkpoints'
import { loadGameJournal } from './journal-store'
import { buildArchiveHistory, listFinishedCases } from './history'
import { loadHistoryLimit } from './history-settings'
import { loadConstraintPackFromContent } from './constraint-pack-store'
import { renderConstraintPlan, sampleSceneConstraints } from '../domain/constraint-pack'
import { runInTransaction } from './transaction'
import type { TranscriptEntry } from '../domain/transcript'
import { toJudgeView, toNarratorStaticView, toNarratorTurnView, toPlayerView } from '../engine/projection'
import { toTruthRevealView } from '../engine/truth-reveal'
import {
  applyAccusationCaseClosed,
  applyFailedAccusation,
  applyMindPalace,
  applyStartGame,
  applyTurnPatch,
  applyVerdict,
  clearTurnFlags,
  isEvidenceUnlockable,
  StateReducerError,
} from '../engine/state-reducer'
import type { NpcDeltaInput, RiskDeltaInput, TurnPatch } from '../engine/state-reducer'
import {
  buildAccusationReboundMessages,
  buildHistoryMessages,
  buildJudgeMessages,
  buildNarratorMessages,
  buildReasoningMessages,
  DEFAULT_JUDGE_PROTOCOL,
  DEFAULT_REASONING_PROTOCOL,
  fillPromptVariables,
  renderNarratorStatic,
} from '../engine/prompt-builder'
import type { PromptMessage } from '../engine/prompt-builder'
import { auditTurnSubmission, buildStateSyncMessages, type StateSyncPatch } from '../engine/state-sync'
import {
  FormatRepairNeededError,
  runWithFormatRepair,
  singleToolArgs,
  stageOutputOf,
  type FormatIssue,
  type FormatRepairRequest,
  type FormatValidation,
  type StageOutput,
} from '../engine/format-repair'
import {
  contractOf,
  normalizeReviewOutput,
  validateBlueprintOutput,
  validateEpilogueOutput,
  validateReasoningOutput,
  validateReboundOutput,
  validateReviewOutput,
  validateSceneOutput,
  validateStartGameOutput,
  validateStateSyncOutput,
  validateSubmitTurnOutput,
  validateVerdictOutput,
  type ReasoningValue,
  type ReboundValue,
  type ReviewOutputValue,
  type SceneOutputValue,
  type StartGameValue,
  type SubmitTurnValue,
  type VerdictValue,
} from '../engine/format-contracts'
import { getPromptText } from '../prompts/overrides'
import { getStageToolDefs, TOOL_DEFS } from '../engine/tool-defs'
import type { GameToolDef } from '../engine/tool-defs'
import { callStage, type CallHooks } from './llm-client'
import type { JournalCall, JournalEvent, JournalEventKind, JournalStepType, JournalTurn } from '../governance/journal'
import { diffJson, inheritJournalForRun, rebaseJournalRunId } from '../governance/journal'
import { flowAppend, turnAppend } from '../../log'
import { planVerdict } from '../engine/verdict'
import type { AccusationFailureContext } from '../domain/views'

/* ------------------------------------------------------------------ */
/* 会话与结果                                                          */
/* ------------------------------------------------------------------ */

export interface PendingVerdict {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
  verdict: 'win' | 'lose'
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  reason: string
  missingEvidenceIds: string[]
}

/** 本 Run 的人话运行记录容器：调用 / 回合 / 非 LLM 事件。 */
export interface GameJournal {
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
}

/** 已确认但还没生成完的指认回弹；只存在于内存，刷新即丢（不做任何状态变更）。 */
export interface PendingRebound {
  pending: PendingVerdict
}

export interface GameSession {
  runId: string
  /** 案件/分支/断点仓库；测试可注入 createCaseStore({storage:null}) */
  store: CaseStore
  caseInstanceId: string | null
  branchId: string | null
  state: GameState
  blueprint: CaseBlueprint | null
  /** 选场景时冻结的案件名；蓝图生成前用于 prompt */
  selectedCaseName: string | null
  /** 选场景时冻结的题材基调；蓝图生成前用于 prompt */
  selectedGenreHint: string | null
  /** 选场景时冻结的玩家入口（SceneOption.playerHook）；蓝图生成前注入 truth_generate */
  selectedPlayerHook: string | null
  /** 玩家自定义的场景原文；存在时 truth_generate 以此为准，跳过 scene_generate。 */
  customPremise: string | null
  transcript: TranscriptEntry[]
  pendingVerdict: PendingVerdict | null
  /** 裁决已确认、等待后果 AI 写回弹的中间态；失败时保留以便重试。 */
  pendingRebound: PendingRebound | null
  turnSeq: number
  /** 第几次发起终局裁决；用于给每次 accuse 调用/记录一个唯一 turnId，避免覆盖。 */
  accusationSeq: number
  checkpoints: TurnCheckpoint[]
  manifest: RunManifest | null
  /** 供生成阶段注入的历史套路（人话短句即可） */
  tropeHistory: string[]
  /** 生成阶段用的历史案件摘要 */
  historyTopics: string
  /** 本次场景生成固定的程序约束（重试复用；换一批时清空） */
  sceneConstraintText?: string
  /** 本次会话已丢弃的场景候选（只用于避重，不进档案） */
  sceneRejects?: string[]
  /**
   * 上一批候选的导语原文。
   * 选中场景后 state.lastText 会被换成场景描述，玩家从难度页退回候选页时用它还原导语。
   */
  sceneIntroText?: string
  /** 人话运行记录：callStage 产出的调用 + 控制器写入的回合/事件 */
  journal: GameJournal
}

export interface StageResult {
  status?: 'done' | 'failed'
  /** 程序侧备注（例如审查未通过、使用正文兜底），不是模型调用错误。 */
  note?: string
  error?: string
}

/** 程序校验结果：不是模型调用，但需要出现在过程面板里。 */
export interface ValidationReport {
  /** 对应生成阶段，例如 scene_generate / truth_generate / turn。 */
  stage: string
  /** 人话标题，例如“场景候选数量”。 */
  label: string
  ok: boolean
  errors?: string[]
  warnings?: string[]
  detail?: string
}

export interface GameCallbacks extends CallHooks {
  /** 当前阶段变化（用于 UI 在长生成时显示进度） */
  onStage?: (stage: string) => void
  /** 阶段在模型调用之后被程序判定为完成/失败；用于实时修正过程面板状态。 */
  onStageResult?: (stage: string, result: StageResult) => void
  /** State-Sync 补全时的额外调用可见性 */
  onStateSync?: (info: { issues: string[]; used: boolean }) => void
  /** 非阻塞降级：操作继续，但需要让玩家知道某一步被兜底了。 */
  onWarning?: (message: string) => void
  /** 程序校验（通过/失败）也进入过程面板，像编译检查一样可见。 */
  onValidation?: (report: ValidationReport) => void
}

function reportStage(callbacks: GameCallbacks, stage: string, result: StageResult): void {
  try {
    callbacks.onStageResult?.(stage, result)
  } catch (error) {
    console.warn('[game] onStageResult 回调失败：', error instanceof Error ? error.message : error)
  }
}

function reportValidation(callbacks: GameCallbacks, report: ValidationReport): void {
  try {
    callbacks.onValidation?.(report)
  } catch (error) {
    console.warn('[game] onValidation 回调失败：', error instanceof Error ? error.message : error)
  }
}


function cloneState(state: GameState): GameState {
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
function inheritJournal(journal: GameJournal, cutoffIso: string, runId: string): GameJournal {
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
function recordJournalTurn(session: GameSession, input: JournalTurnInput): JournalTurn {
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

function logTurn(session: GameSession, before: GameState, after: GameState, action: string, options: string[]): void {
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

function logFlow(session: GameSession, stage: string, status: string, extra: Record<string, unknown> = {}): void {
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

function id(prefix: string): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

function nowIso(): string {
  return new Date().toISOString()
}

function hashText(value: string): string {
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

function skeleton(): string {
  return promptText('engine-skeleton') + '\n\n' + promptText('gm-rules')
}

/** 阶段实际下发的工具（含阶段专属 Schema）；过程面板记录的就是这一份。 */
function stageTools(stage: string): GameToolDef[] {
  return getStageToolDefs(stage)
}


function noteInputs(value: unknown): Array<{ category?: string; text: string }> {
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

function suspicionInputs(value: unknown): Array<{ text: string }> {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    if (typeof item === 'string') return { text: item }
    if (item && typeof item === 'object') return { text: String((item as { text?: unknown }).text ?? '') }
    return { text: '' }
  }).filter((item) => item.text.trim().length > 0)
}


interface StageValidationRun<T> {
  status: 'valid' | 'repaired'
  value: T
  attempts: number
}

interface RunStageInput<T> {
  session: GameSession
  stage: string
  promptId: string
  turnId: string
  messages: PromptMessage[]
  tools: GameToolDef[]
  callbacks: GameCallbacks
  validate: (output: StageOutput) => FormatValidation<T>
  /** 主调用已提前完成时传入，避免重复请求模型。 */
  primary?: () => Promise<StageOutput>
  /** 覆盖契约里的保留字段（可选）。 */
  preserveFields?: string[]
}

/**
 * 阶段格式契约的执行入口：主调用 -> 校验 -> 自动修复 1 次 -> 再校验。
 * 修复调用仍使用原阶段工具与 promptId=format-repair，不新增第七个工具。
 * 自动修复用尽仍非法时抛 FormatRepairNeededError，由阶段接线补 resume（手动再修复）。
 */
async function runStageValidation<T>(input: RunStageInput<T>): Promise<StageValidationRun<T>> {
  const contract = contractOf(input.stage)
  const active: { callbacks: GameCallbacks } = { callbacks: input.callbacks }
  const request: FormatRepairRequest<T> = {
    stage: input.stage,
    label: contract?.validator ?? input.stage + ' 格式校验',
    title: contract?.title ?? input.stage,
    tools: input.tools,
    messages: input.messages,
    systemPrompt: promptText('format-repair'),
    preserveFields: input.preserveFields ?? contract?.preserveFields ?? [],
    autoRepairLimit: contract?.autoRepairLimit ?? 1,
    failureOptions: contract?.failureOptions ?? ['retry_repair', 'regenerate', 'cancel'],
    primary: input.primary ?? (async () => stageOutputOf(await callStage(input.messages, input.tools, {
      stage: input.stage,
      promptId: input.promptId,
      runId: input.session.runId,
      turnId: input.turnId,
      callbacks: active.callbacks,
    }))),
    callRepair: async (messages, tools, attempt, issues) => stageOutputOf(await callStage(messages, tools, {
      stage: input.stage,
      routeStage: 'format_repair',
      promptId: 'format-repair',
      runId: input.session.runId,
      turnId: input.turnId,
      callbacks: active.callbacks,
      kind: 'format-repair',
      repairOfTurnId: input.turnId,
      repairAttempt: attempt,
      validationCodes: issues.map((issue: FormatIssue) => issue.code),
    })),
    validate: input.validate,
    onValidation: (report) => reportValidation(active.callbacks, {
      stage: input.stage,
      label: report.label,
      ok: report.ok,
      errors: report.errors,
      warnings: report.warnings,
      detail: report.detail,
    }),
    signal: input.callbacks.signal,
  }
  try {
    const run = await runWithFormatRepair(request)
    return { status: run.status, value: run.value, attempts: run.repairAttempts }
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      // 手动再修复发生在下一轮 run 里：把过程记录与取消信号切到新的 callbacks。
      error.bindCallbacks = (callbacks) => {
        if (!callbacks) return
        active.callbacks = callbacks as GameCallbacks
        request.signal = active.callbacks.signal
      }
    }
    throw error
  }
}


/**
 * 把「玩家再修复一次」的续跑入口挂到错误上。
 * 手动再修复仍失败时，新错误会继承同一个入口，玩家可以不限次数继续点。
 */
function attachStageResume<T>(
  error: FormatRepairNeededError,
  fallbackCallbacks: GameCallbacks,
  apply: (value: T, callbacks: GameCallbacks) => unknown | Promise<unknown>,
): void {
  const make = (target: FormatRepairNeededError): ((next?: unknown) => Promise<void>) => async (next) => {
    const active = (next as GameCallbacks | undefined) ?? fallbackCallbacks
    target.bindCallbacks?.(active)
    try {
      const value = await target.retry!() as T
      await apply(value, active)
    } catch (retryError) {
      if (retryError instanceof FormatRepairNeededError) {
        retryError.bindCallbacks = target.bindCallbacks
        retryError.resume = make(retryError)
      }
      throw retryError
    }
  }
  error.resume = make(error)
}

/** State-Sync 是 fail-open：修复用尽也不阻塞回合，只把错误交给调用方记警告。 */
async function runStageValidationSafe<T>(input: RunStageInput<T>): Promise<{ ok: true; value: T } | { ok: false; issues: FormatIssue[] }> {
  try {
    const run = await runStageValidation(input)
    return { ok: true, value: run.value }
  } catch (error) {
    if (error instanceof FormatRepairNeededError) return { ok: false, issues: error.issues }
    throw error
  }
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

function appendTranscript(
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

function checkpoint(session: GameSession, stepType: TurnCheckpoint['stepType'], turnNumber: number, actionSummary: string, stepTurnId?: string): TurnCheckpoint {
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
function persistStep(session: GameSession, entry: TranscriptEntry, cp: TurnCheckpoint): void {
  if (!session.caseInstanceId || !session.branchId) return
  try {
    session.store.appendCheckpoint(session.caseInstanceId, session.branchId, cp, entry)
  } catch (error) {
    console.warn('[game] checkpoint 持久化失败：', error instanceof Error ? error.message : error)
  }
}

/* ------------------------------------------------------------------ */
/* 场景生成 / 选择                                                     */
/* ------------------------------------------------------------------ */

/** 从档案库刷新紧凑历史摘要；当前案件不重复计入历史。 */
function refreshArchiveHistory(session: GameSession): void {
  try {
    const cases = session.store.listCases()
      .filter((ref) => ref.caseInstanceId !== session.caseInstanceId)
      .map((ref) => session.store.getCase(ref.caseInstanceId))
      .filter((item): item is NonNullable<typeof item> => !!item)
    // 只统计玩到结局的案件：未结束的局不参与避重，每案一条。
    const summary = buildArchiveHistory(listFinishedCases(cases), loadHistoryLimit())
    session.historyTopics = summary.historyTopics
    session.tropeHistory = summary.tropeHistory
  } catch (error) {
    console.warn('[game] 档案历史读取失败：', error instanceof Error ? error.message : String(error))
    session.historyTopics = ''
    session.tropeHistory = []
  }
}

export async function requestSceneOptions(
  session: GameSession,
  callbacks: GameCallbacks = {},
  requestOptions: { reroll?: boolean } = {},
): Promise<GameState> {
  refreshArchiveHistory(session)
  // 抽卷宗 = 走随机候选路线：清掉可能残留的自定义场景原文，
  // 否则难度页会把它当成「自定义场景 · …」显示。
  session.customPremise = null
  if (requestOptions.reroll) {
    const previous = session.state.sceneOptions.map((item) => item.caseName + '｜' + item.sceneName + '｜' + (item.genreHint || '未标注'))
    session.sceneRejects = [...new Set([...(session.sceneRejects ?? []), ...previous])].slice(-12)
    session.sceneConstraintText = undefined
  }
  if (session.sceneConstraintText === undefined) {
    const pack = await loadConstraintPackFromContent()
    session.sceneConstraintText = pack.enabled
      ? renderConstraintPlan(sampleSceneConstraints(pack, 3), pack.exclusions)
      : ''
  }
  // 场景生成是内容候选阶段，不需要 GM 正文骨架；只发场景协议本身。
  // 约束包与历史案件标签在 user message 里。
  const system = promptText('scene-protocol')
  const userParts: string[] = []
  if (session.historyTopics) userParts.push('历史案件（只用于避重，不要照抄）：\n' + session.historyTopics)
  if (session.sceneConstraintText) userParts.push(session.sceneConstraintText)
  if ((session.sceneRejects ?? []).length > 0) userParts.push('【本次会话已丢弃的候选（只用于避重，不要复用）】\n' + (session.sceneRejects ?? []).join('\n'))
  if (userParts.length === 0) userParts.push('请生成三份完全不同的卷宗候选。')
  const messages = [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: userParts.join('\n\n') },
  ]
  const tools = stageTools('scene_generate')
  const turnId = session.runId + ':scene_generate'
  const applyScenes = (value: SceneOutputValue, active: GameCallbacks): void => {
    reportValidation(active, { stage: 'scene_generate', label: '场景候选数量', ok: true, detail: '3 份' })
    reportValidation(active, {
      stage: 'scene_generate',
      label: '场景候选玩家入口',
      ok: true,
      detail: '3 份',
      ...(value.warnings.length > 0 ? { warnings: value.warnings } : {}),
    })
    reportStage(active, 'scene_generate', { status: 'done', note: '候选 ' + value.scenes.length + ' 份' })
    logFlow(session, 'scene_generate', 'done', { count: value.scenes.length })
    session.state = {
      ...session.state,
      phase: 'scene-select',
      sceneOptions: value.scenes,
      lastText: value.intro,
      lastAction: '',
    }
  }
  try {
    const run = await runStageValidation<SceneOutputValue>({
      session,
      stage: 'scene_generate',
      promptId: 'scene-protocol',
      turnId,
      messages,
      tools,
      callbacks,
      validate: validateSceneOutput,
    })
    applyScenes(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'scene_generate', { status: 'failed', error: error.message })
      attachStageResume<SceneOutputValue>(error, callbacks, applyScenes)
    }
    throw error
  }
  return session.state
}

export function chooseScene(session: GameSession, index: number): GameState {
  const option = session.state.sceneOptions[index]
  if (!option) throw new Error('场景下标越界')
  // 选中后 lastText 会变成场景描述；先存一份导语，难度页「返回候选」时还原
  if (session.state.phase === 'scene-select') session.sceneIntroText = session.state.lastText
  session.selectedCaseName = option.caseName
  session.selectedGenreHint = option.genreHint || null
  session.selectedPlayerHook = option.playerHook || null
  session.customPremise = null
  logFlow(session, 'scene_select', 'done', { caseName: option.caseName, sceneName: option.sceneName })
  session.state = {
    ...session.state,
    phase: 'difficulty-select',
    sceneName: option.sceneName,
    sceneDesc: option.sceneDesc,
    lastText: option.sceneDesc,
    lastAction: '',
  }
  recordJournalEvent(session, 'scene_select', option.caseName, {
    sceneName: option.sceneName,
    genreHint: option.genreHint,
    playerHook: option.playerHook ?? '',
    // 场景候选在进入难度选择后会被初始状态覆盖，这里留一份原文供「案件回顾」展示。
    sceneDesc: option.sceneDesc,
  })
  return session.state
}

/**
 * 从难度页退回场景候选：候选列表、导语、已丢弃记录都还在，选中的场景清空。
 *
 * 只是「换一份卷宗」，不重新调用模型；自定义场景没有候选，不允许退回。
 */
export function backToSceneSelect(session: GameSession): GameState {
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能返回场景候选')
  if (session.state.sceneOptions.length === 0) throw new Error('这一轮没有场景候选（自定义场景），请回大厅重新开始')
  session.selectedCaseName = null
  session.selectedGenreHint = null
  session.selectedPlayerHook = null
  session.customPremise = null
  session.state = {
    ...session.state,
    phase: 'scene-select',
    difficulty: null,
    sceneName: '',
    sceneDesc: '',
    lastText: session.sceneIntroText ?? '',
    lastAction: '',
  }
  return session.state
}

/**
 * 玩家自定义场景：跳过 scene_generate，直接进难度选择。
 * 案件名 / 场景名 / 玩家身份都留给 truth_generate 设计；这里只把一段原文记进事件与 session。
 */
export function startCustomCase(session: GameSession, premise: string): GameState {
  const text = String(premise ?? '').trim()
  if (!text) throw new Error('场景描述不能为空')
  session.customPremise = text
  session.selectedCaseName = ''
  session.selectedGenreHint = null
  session.selectedPlayerHook = null
  session.state = {
    ...session.state,
    phase: 'difficulty-select',
    sceneName: '',
    sceneDesc: '',
    lastText: '',
    lastAction: '',
  }
  recordJournalEvent(session, 'scene_select', '自定义场景', {
    sceneName: '',
    genreHint: '',
    playerHook: '',
    sceneDesc: text,
  })
  return session.state
}

/* ------------------------------------------------------------------ */
/* 真相生成 / 审查 / 修正                                              */
/* ------------------------------------------------------------------ */

function buildGenerationMessages(session: GameSession, difficulty: Difficulty, extraError = ''): { role: 'system' | 'user'; content: string }[] {
  refreshArchiveHistory(session)
  const protocol = fillPromptVariables(promptText('truth-protocol'), {
    '{{difficulty}}': difficulty,
    '{{riskBand}}': riskBandText(difficulty),
    '{{tropeHistory}}': session.tropeHistory.join('\n') || '（无历史案件）',
  })
  const hardReminder = '【硬提醒】玩家可见字段零剧透；NPC 数量由剧本需要决定，不得为套模板硬加人，0 NPC 也合法；每条证据必须有可达 accessPath；minEvidenceFloor 不得高于最短合法路径。'
  const errorBlock = extraError ? '\n【上次提交的错误】\n' + extraError : ''
  // 自定义案件：玩家只给一段场景，案件名/人物/手法全部由真相阶段设计，不再走选场景。
  const user = session.customPremise
    ? [
        '【玩家给定的场景（硬约束，必须遵守）】',
        session.customPremise,
        '',
        '【要求】',
        '- 案件名、场景名、玩家身份：玩家没有指定，由你命名与设计。',
        '- 视角必须落在这段场景里，不得改成别的时代、地点或世界观。',
        '- 手法、真相、人物、证据、反转，全部由你设计。',
        '难度：' + difficulty,
        '',
        hardReminder,
        errorBlock,
      ].join('\n')
    : [
        '【玩家选择】',
        '案件名：' + (session.selectedCaseName ?? session.blueprint?.caseName ?? ''),
        '场景：' + session.state.sceneName,
        '场景描述：' + session.state.sceneDesc,
        '题材基调：' + (session.selectedGenreHint || '（未标注）'),
        '玩家入口（playerHook）：' + (session.selectedPlayerHook || '（未记录，按场景与描述自行设计调查入口）'),
        '难度：' + difficulty,
        '',
        hardReminder,
        errorBlock,
      ].join('\n')
  return [
    // 让写蓝图和演蓝图遵循同一套现实逻辑/人物尺度，避免 truth_generate 单独漂移。
    { role: 'system', content: promptText('gm-rules') + '\n\n' + protocol },
    { role: 'user', content: user },
  ]
}

async function generateBlueprintOnce(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
  extraError = '',
): Promise<CaseBlueprint> {
  const messages = buildGenerationMessages(session, difficulty, extraError)
  const run = await runStageValidation<CaseBlueprint>({
    session,
    stage: 'truth_generate',
    promptId: 'truth-protocol',
    turnId: session.runId + ':truth_generate',
    messages,
    tools: stageTools('truth_generate'),
    callbacks,
    validate: (output) => validateBlueprintOutput(output, difficulty, 'truth_generate'),
  })
  return run.value
}

async function reviewBlueprint(
  session: GameSession,
  blueprint: CaseBlueprint,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
): Promise<ReviewOutputValue> {
  const protocol = fillPromptVariables(promptText('truth-review'), {
    '{{blueprintJson}}': JSON.stringify(blueprint, null, 2),
    '{{playerHook}}': session.selectedPlayerHook || '（未记录）',
    '{{tropeHistory}}': session.tropeHistory.join('\n') || '（无历史案件）',
    '{{riskBand}}': riskBandText(difficulty),
  })
  const messages = [
    { role: 'system' as const, content: protocol },
    { role: 'user' as const, content: '请按八条契约审查这份蓝图。' },
  ]
  // 修复只能重排格式，不能把 PASS 改成 FAIL（或反过来）；用第一次能解析出的结论做基线。
  let baseline: boolean | null = null
  const validateReview = (output: StageOutput): FormatValidation<ReviewOutputValue> => {
    if (baseline === null) {
      const match = normalizeReviewOutput(output.content).match(/审查结论\s*:\s*(PASS|FAIL)/i)
      if (match) baseline = match[1].toUpperCase() === 'PASS'
    }
    const result = validateReviewOutput(output)
    if (!result.ok || !result.value) return result
    if (result.value.pass !== baseline) {
      return {
        ok: false,
        issues: [{
          code: 'truth_review.verdict_changed',
          message: '修复后的审查结论与原文不一致：原文 ' + (baseline ? 'PASS' : 'FAIL') + '，修复后 ' + (result.value.pass ? 'PASS' : 'FAIL') + '；修复只能重排格式，不能重新判案',
          hint: '保持原审查结论，只补齐两行格式与修改意见',
        }],
      }
    }
    return result
  }
  const run = await runStageValidation<ReviewOutputValue>({
    session,
    stage: 'truth_review',
    promptId: 'truth-review',
    turnId: session.runId + ':truth_review',
    messages,
    tools: [],
    callbacks,
    validate: validateReview,
  })
  return run.value
}

async function reviseBlueprint(
  session: GameSession,
  blueprint: CaseBlueprint,
  advice: string,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
): Promise<CaseBlueprint> {
  const protocol = fillPromptVariables(promptText('truth-revise'), {
    '{{blueprintJson}}': JSON.stringify(blueprint, null, 2),
    '{{playerHook}}': session.selectedPlayerHook || '（未记录）',
    '{{reviewAdvice}}': advice,
    '{{riskBand}}': riskBandText(difficulty),
  })
  const messages = [
    { role: 'system' as const, content: protocol },
    { role: 'user' as const, content: '请提交完整修正版蓝图。' },
  ]
  const run = await runStageValidation<CaseBlueprint>({
    session,
    stage: 'truth_revise',
    promptId: 'truth-revise',
    turnId: session.runId + ':truth_revise',
    messages,
    tools: stageTools('truth_revise'),
    callbacks,
    validate: (output) => validateBlueprintOutput(output, difficulty, 'truth_revise'),
  })
  return run.value
}

/** 把审查通过的蓝图锁定成案件实例；只在真相锁定前调用。 */
function lockTruthBlueprint(session: GameSession, blueprint: CaseBlueprint, difficulty: Difficulty): CaseBlueprint {
  session.blueprint = blueprint
  const caseInstanceId = id('case')
  const branchId = id('branch')
  const manifest: RunManifest = {
    runId: session.runId,
    caseInstanceId,
    engineVersion: 'game',
    provider: 'configured',
    model: 'configured',
    routingSnapshot: {},
    promptHashes: { blueprint: hashText(JSON.stringify(blueprint)) },
    schemaHashes: { tools: hashText(JSON.stringify(TOOL_DEFS)) },
    topologyHash: hashText('default'),
    blueprintHash: hashText(JSON.stringify(blueprint)),
    createdAt: nowIso(),
  }
  const instance = session.store.createCaseInstance(blueprint, {
    manifest,
    runId: session.runId,
    caseInstanceId,
    branchId,
  })
  session.caseInstanceId = instance.caseInstanceId
  session.branchId = instance.activeBranchId
  session.manifest = manifest
  session.state = createInitialGameState(blueprint, difficulty)
  session.state.phase = 'difficulty-select'
  logFlow(session, 'truth_locked', 'done', { caseId: caseInstanceId, blueprintHash: hashText(JSON.stringify(blueprint)) })
  return blueprint
}

/**
 * 审查 -> 修正 -> 再审 的闭环；蓝图锁定前共用。
 * pendingReview 用于「审查输出格式修复后」从原结论继续，不重复调用审查模型。
 */
async function continueTruthPipeline(
  session: GameSession,
  blueprint: CaseBlueprint,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
  pendingReview: ReviewOutputValue | null = null,
): Promise<CaseBlueprint> {
  let current = blueprint
  let review = pendingReview
  for (let revise = 0; revise < 3; revise++) {
    if (!review) {
      try {
        review = await reviewBlueprint(session, current, difficulty, callbacks)
      } catch (error) {
        if (error instanceof FormatRepairNeededError) {
          attachStageResume<ReviewOutputValue>(error, callbacks, (value, active) => continueTruthPipeline(session, current, difficulty, active, value))
        }
        throw error
      }
    }
    reportStage(callbacks, 'truth_review', {
      status: 'done',
      note: review.pass ? '审查通过' : '审查未通过，进入修正',
    })
    if (review.pass) return lockTruthBlueprint(session, current, difficulty)
    if (revise === 2) throw new Error('真相审查连续未通过：' + review.advice.slice(0, 500))
    try {
      current = await reviseBlueprint(session, current, review.advice, difficulty, callbacks)
      reportStage(callbacks, 'truth_revise', { status: 'done', note: '第 ' + (revise + 1) + ' 次修正完成' })
    } catch (error) {
      if (error instanceof FormatRepairNeededError) {
        // 修完蓝图必须重新走审查，不能直接锁定。
        attachStageResume<CaseBlueprint>(error, callbacks, (value, active) => continueTruthPipeline(session, value, difficulty, active))
      }
      throw error
    }
    review = null
  }
  return lockTruthBlueprint(session, current, difficulty)
}

/** 生成并审查一份完整蓝图；最多 3 次生成调用重试、2 次定向修正。 */
export async function generateBlueprint(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks = {},
): Promise<CaseBlueprint> {
  let errors = ''
  let blueprint: CaseBlueprint | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      blueprint = await generateBlueprintOnce(session, difficulty, callbacks, errors)
      reportStage(callbacks, 'truth_generate', { status: 'done', note: '第 ' + (attempt + 1) + ' 次提交通过结构校验' })
      break
    } catch (error) {
      // 格式修复失败必须交给玩家选择，不能被「重试 3 次」静默吞掉。
      if (error instanceof FormatRepairNeededError) {
        attachStageResume<CaseBlueprint>(error, callbacks, (value, active) => continueTruthPipeline(session, value, difficulty, active))
        reportStage(callbacks, 'truth_generate', { status: 'failed', error: error.message })
        throw error
      }
      // 玩家主动取消不能被“重试 3 次”吞掉；否则点了取消还会继续烧三次生成。
      if (callbacks.signal?.aborted) throw error
      errors = error instanceof Error ? error.message : String(error)
      reportStage(callbacks, 'truth_generate', { status: 'failed', error: errors })
    }
  }
  if (!blueprint) throw new Error('真相生成连续失败：' + errors)
  return continueTruthPipeline(session, blueprint, difficulty, callbacks)
}

/* ------------------------------------------------------------------ */
/* 开场                                                                */
/* ------------------------------------------------------------------ */

export async function startGame(
  session: GameSession,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能开局')
  const staticView = toNarratorStaticView(session.blueprint)
  const prompt = fillPromptVariables(promptText('start-game-prompt'), {
    '{{caseName}}': session.blueprint.caseName,
    '{{sceneDesc}}': session.blueprint.premise.sceneDesc,
    '{{difficulty}}': session.state.difficulty ?? '标准',
  })
  const messages = [
    { role: 'system' as const, content: skeleton() + '\n\n' + renderNarratorStatic(staticView) },
    { role: 'user' as const, content: prompt },
  ]
  const openingTurnId = session.runId + ':opening:1'
  const tools = stageTools('opening')
  let output = stageOutputOf(await callStage(messages, tools, {
    stage: 'opening',
    promptId: 'start-game-prompt',
    runId: session.runId,
    turnId: openingTurnId,
    callbacks,
  }))
  if (!singleToolArgs(output, 'start_game')) {
    reportValidation(callbacks, { stage: 'opening', label: '开场工具调用', ok: false, errors: ['第一次开场没有调用 start_game，已请求补调'] })
    // 正文已写但漏调工具：不丢正文，补一次只要求调用工具的回合；补调仍失败再进共享格式修复。
    const fallbackBody = String(output.content ?? '').trim()
    output = stageOutputOf(await callStage([
      ...messages,
      { role: 'assistant' as const, content: fallbackBody },
      { role: 'user' as const, content: '你还没有调用 start_game。请立即调用 start_game，把刚才的完整正文放进 body，并补全 options/首批证据/笔记/疑点。' },
    ], tools, {
      stage: 'opening',
      promptId: 'start-game-prompt',
      runId: session.runId,
      turnId: openingTurnId,
      callbacks,
      kind: 'tool-repair',
      repairOfTurnId: openingTurnId,
      repairAttempt: 1,
      validationCodes: ['opening.missing_tool'],
    }))
    if (!singleToolArgs(output, 'start_game')) {
      reportValidation(callbacks, { stage: 'opening', label: '开场工具补调', ok: false, errors: ['补调后仍没有调用 start_game；转入格式修复'] })
    }
  }
  // 修复不允许改写已经写好的开场正文：只要原输出里有正文，就强制沿用。
  const originalBody = (() => {
    const args = singleToolArgs(output, 'start_game')
    return String(args?.body ?? output.content ?? '').trim()
  })()
  const applyOpening = async (value: StartGameValue, active: GameCallbacks): Promise<void> => {
    const body = originalBody || value.body
    const options = [...value.options]
    const beforeOpening = cloneState(session.state)
    const openingTurnSeq = session.turnSeq + 1
    const draft = {
      state: session.state,
      transcript: session.transcript,
      checkpoint: null,
      turnId: openingTurnId,
      callCount: 0,
    }
    const committedOpening = await runInTransaction(draft, openingTurnId, () => {
      draft.state = applyStartGame(draft.state, session.blueprint!, {
        body,
        options,
        unlockedEvidenceIds: (Array.isArray(value.args.unlockedEvidenceIds) ? value.args.unlockedEvidenceIds.map(String) : []).filter((id) => session.blueprint!.keyEvidence.some((item) => item.id === id)),
        notes: noteInputs(value.args.notes),
        suspicions: suspicionInputs(value.args.suspicions),
        sceneLocationId: value.args.sceneLocationId && session.blueprint!.locations.some((item) => item.id === String(value.args.sceneLocationId)) ? String(value.args.sceneLocationId) : undefined,
        sceneImage: value.args.sceneImage ? String(value.args.sceneImage) : undefined,
      })
      draft.state = { ...draft.state, lastAction: '' }
      draft.transcript = [...draft.transcript, {
        turnId: openingTurnId,
        stepType: 'opening',
        turnSeq: openingTurnSeq,
        playerInput: '',
        narratorBody: body,
        timestamp: nowIso(),
      }]
      return { state: draft.state, transcript: draft.transcript }
    })
    session.state = committedOpening.state
    session.transcript = committedOpening.transcript
    session.turnSeq = openingTurnSeq
    const openingEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, openingEntry, checkpoint(session, 'opening', 0, '开场', openingTurnId))
    logTurn(session, beforeOpening, session.state, '开场', session.state.options)
    logFlow(session, 'opening', 'done')
    recordJournalTurn(session, {
      turnId: openingTurnId,
      turnNumber: 0,
      stepType: 'opening',
      action: '开场',
      body,
      options: session.state.options,
      stateBefore: beforeOpening,
      stateAfter: session.state,
    })
    reportStage(active, 'opening', { status: 'done' })
  }
  try {
    const run = await runStageValidation<StartGameValue>({
      session,
      stage: 'opening',
      promptId: 'start-game-prompt',
      turnId: openingTurnId,
      messages,
      tools,
      callbacks,
      validate: validateStartGameOutput,
      primary: async () => output,
    })
    await applyOpening(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'opening', { status: 'failed', error: error.message })
      attachStageResume<StartGameValue>(error, callbacks, applyOpening)
    }
    throw error
  }
  return session.state
}

/** 完整开局面:生成蓝图 + 原子开场。UI 的「选择难度」直接调它。 */
export async function chooseDifficulty(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能选择难度')
  session.state = { ...session.state, difficulty }
  recordJournalEvent(session, 'difficulty_select', difficulty, { difficulty })
  await generateBlueprint(session, difficulty, callbacks)
  session.state = { ...session.state, difficulty }
  return startGame(session, callbacks)
}

/* ------------------------------------------------------------------ */
/* 普通行动                                                            */
/* ------------------------------------------------------------------ */

function evidenceCandidates(session: GameSession) {
  if (!session.blueprint) return []
  const discovered = new Set(Object.keys(session.state.discoveredEvidence))
  return session.blueprint.keyEvidence
    .filter((item) => !discovered.has(item.id))
    .map((item) => ({ id: item.id, title: item.title, evidence: item.evidence, accessPaths: item.accessPaths }))
}

function normalizeNpcDeltas(value: unknown): NpcDeltaInput[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => item && typeof item === 'object' ? item as NpcDeltaInput : null)
    .filter((item): item is NpcDeltaInput => !!item && typeof item.npcId === 'string')
}

function normalizeRiskDelta(value: unknown): RiskDeltaInput | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return { delta: value }
  if (value && typeof value === 'object') {
    const raw = value as { delta?: unknown; reason?: unknown }
    const delta = Number(raw.delta)
    if (Number.isFinite(delta)) return { delta, reason: raw.reason === undefined ? undefined : String(raw.reason) }
  }
  return undefined
}

function mergeSyncPatch(
  args: Record<string, unknown>,
  patch: StateSyncPatch,
  hasSubmitTurn: boolean,
): Record<string, unknown> {
  const next = { ...args }
  if (patch) {
    const existingEvidence = Array.isArray(next.unlockedEvidenceIds) ? next.unlockedEvidenceIds.map(String) : []
    // 证据 ID 做并集：主模型可能填了 ev-1 却漏了正文里的 ev-2；补丁的 ev-2 不能因为
    // 已有任意 ID 就被丢掉。合并后仍会走 isEvidenceUnlockable 的 accessPath gate。
    if (patch.unlockedEvidenceIds.length) {
      next.unlockedEvidenceIds = [...new Set([...existingEvidence, ...patch.unlockedEvidenceIds])]
    }
    if (patch.options.length && (!Array.isArray(next.options) || next.options.length === 0)) next.options = patch.options
    if (patch.npcDeltas.length) {
      const existing = normalizeNpcDeltas(next.npcDeltas)
      if (!hasSubmitTurn || existing.length === 0) {
        const byId = new Map(existing.map((item) => [item.npcId, item]))
        for (const item of patch.npcDeltas) byId.set(item.npcId, { ...(byId.get(item.npcId) ?? { npcId: item.npcId }), ...item })
        next.npcDeltas = [...byId.values()]
      }
    }
    if (patch.riskDelta && next.riskDelta === undefined) next.riskDelta = patch.riskDelta
    if (patch.sceneLocationId && !next.sceneLocationId) next.sceneLocationId = patch.sceneLocationId
  }
  return next
}

async function syncTurnPatch(
  session: GameSession,
  args: Record<string, unknown>,
  body: string,
  playerInput: string,
  hasSubmitTurn: boolean,
  callbacks: GameCallbacks,
): Promise<Record<string, unknown>> {
  if (!session.blueprint) return args
  const available = evidenceCandidates(session)
  const locations = session.blueprint.locations.map((location) => ({
    id: location.id,
    name: location.name,
    connectedIds: [...location.connectedIds],
  }))
  const npcCandidates = session.blueprint.npcs.map((npc) => {
    const runtime = session.state.npcStates?.[npc.id]
    return {
      id: npc.id,
      name: npc.name,
      attitude: runtime?.attitude ?? npc.initialAttitude,
      locationId: runtime?.locationId ?? npc.initialLocationId,
      fled: runtime?.attitude === 'fled',
    }
  })
  const issues = auditTurnSubmission({
    body,
    playerInput,
    protectedActions: session.blueprint.riskRules.protectedActions,
    hasSubmitTurn,
    submitTurn: hasSubmitTurn ? { body } : null,
    unlockedEvidenceIds: Array.isArray(args.unlockedEvidenceIds) ? args.unlockedEvidenceIds.map(String) : [],
    npcDeltas: normalizeNpcDeltas(args.npcDeltas),
    riskDelta: normalizeRiskDelta(args.riskDelta) as never,
    availableEvidence: available,
    npcs: npcCandidates,
    riskRules: session.blueprint.riskRules.triggers.map((text) => ({ text })),
    discoveredEvidenceIds: Object.keys(session.state.discoveredEvidence),
    currentLocationId: session.state.currentLocationId,
    locations,
  })
  if (issues.length === 0) {
    reportValidation(callbacks, { stage: 'turn', label: '行动字段完整性', ok: true, detail: '无需状态补全' })
    return args
  }
  reportValidation(callbacks, {
    stage: 'turn',
    label: '行动字段完整性',
    ok: false,
    errors: issues.map((item) => item.code + '：' + item.message),
    detail: '触发状态补全',
  })
  callbacks.onStateSync?.({ issues: issues.map((item) => item.code + ':' + item.message), used: true })
  const messages = buildStateSyncMessages({
    body,
    systemPrompt: promptText('state-sync'),
    playerInput,
    protectedActions: session.blueprint.riskRules.protectedActions,
    hasSubmitTurn,
    unlockedEvidenceIds: Array.isArray(args.unlockedEvidenceIds) ? args.unlockedEvidenceIds.map(String) : [],
    npcDeltas: normalizeNpcDeltas(args.npcDeltas),
    riskDelta: normalizeRiskDelta(args.riskDelta) as never,
    availableEvidence: available,
    npcs: npcCandidates,
    riskRules: session.blueprint.riskRules.triggers.map((text) => ({ text })),
    discoveredEvidenceIds: Object.keys(session.state.discoveredEvidence),
    currentLocationId: session.state.currentLocationId,
    locations,
  })
  try {
    // State-Sync 保留为独立的语义字段补全契约；这里只对「补丁 JSON 本身不合法」做结构修复。
    const allowed = {
      evidenceIds: session.blueprint.keyEvidence.map((item) => item.id),
      npcIds: session.blueprint.npcs.map((item) => item.id),
      locationIds: session.blueprint.locations.map((item) => item.id),
    }
    const outcome = await runStageValidationSafe<StateSyncPatch>({
      session,
      stage: 'state_sync',
      promptId: 'state-sync',
      turnId: session.runId + ':state_sync',
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      tools: [],
      callbacks,
      validate: (output) => validateStateSyncOutput(output, allowed),
    })
    if (outcome.ok) {
      return mergeSyncPatch(args, outcome.value, hasSubmitTurn)
    }
    callbacks.onWarning?.('状态补全失败，本回合已使用中性兜底选项；正文与已发现证据不受影响。')
  } catch (error) {
    // 用户取消时不得退化成“State-Sync 失败但照样提交”；那会让取消按钮看起来无效。
    if (callbacks.signal?.aborted) throw error
    // State-Sync 失败不阻塞，但必须让玩家知道这一回合的结构化字段用了兜底。
    const message = error instanceof Error ? error.message : String(error)
    reportValidation(callbacks, { stage: 'state_sync', label: '补丁调用', ok: false, errors: [message] })
    callbacks.onWarning?.('状态补全失败，本回合已使用中性兜底选项；正文与已发现证据不受影响。')
  }
  // 兜底只补「不带事实判断」的行动建议；证据解锁必须来自模型/补丁 + accessPaths 校验。
  // 也不复用上一回合 options：正文-only 时玩家可能已经移动/调查过，旧选项会把人钉在原地。
  const next = { ...args }
  if (!Array.isArray(next.options) || next.options.length === 0) {
    next.options = ['继续观察四周', '与在场人物交谈', '整理已有线索']
  }
  return next
}

export async function act(session: GameSession, playerInput: string, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能行动')
  session.pendingVerdict = null
  const clean = String(playerInput ?? '').trim()
  if (!clean) throw new Error('玩家行动不能为空')
  const beforeTurn = cloneState(session.state)
  const turnNumber = session.state.turnCount + 1
  const turnSeq = session.turnSeq + 1
  const turnId = session.runId + ':turn:' + turnSeq
  const staticView = toNarratorStaticView(session.blueprint)
  const turnView = toNarratorTurnView({ blueprint: session.blueprint, state: session.state })
  const messages = buildNarratorMessages({
    skeleton: skeleton(),
    staticView,
    systemSuffix: promptText('action-protocol'),
    turnView,
    transcript: session.transcript,
    playerInput: clean,
  })
  const tools = stageTools('turn')
  const output = stageOutputOf(await callStage(messages, tools, {
    stage: 'turn', promptId: 'action-protocol', runId: session.runId,
    turn: turnNumber, turnId, callbacks,
  }))
  // 格式修复只能把已有正文搬进 submit_turn.body，绝不能新写正文。
  const primaryArgs = singleToolArgs(output, 'submit_turn')
  const originalBody = String(primaryArgs?.body ?? output.content ?? '').trim()
  const commitTurn = async (value: SubmitTurnValue, active: GameCallbacks): Promise<void> => {
    const body = originalBody || value.body
    if (!body) throw new Error('本回合没有正文，无法提交')
    const synced = await syncTurnPatch(session, { ...value.args, body }, body, clean, value.usedTool, active)
    const options = Array.isArray(synced.options) ? synced.options.map(String).map((item) => item.trim()).filter(Boolean) : []
    if (options.length === 0) options.push('继续观察四周', '与在场人物交谈', '整理已有线索')
    const requestedEvidenceIds = (Array.isArray(synced.unlockedEvidenceIds) ? synced.unlockedEvidenceIds.map(String) : []).filter((id) => session.blueprint!.keyEvidence.some((item) => item.id === id))
    const gateLocationId = synced.sceneLocationId ? String(synced.sceneLocationId) : session.state.currentLocationId
    const unlockedEvidenceIds = requestedEvidenceIds.filter((id) => isEvidenceUnlockable(session.state, session.blueprint!, id, gateLocationId))
    if (unlockedEvidenceIds.length !== requestedEvidenceIds.length) {
      console.warn('[game] 丢弃 ' + (requestedEvidenceIds.length - unlockedEvidenceIds.length) + ' 个当前 gate 不满足的 evidence ID')
    }
    // links 是风味补充：模型偶尔会链到 NPC/地点等非证据 ID，直接在 controller 丢弃，
    // 不因此毁掉整回合正文。真正的 schema 校验仍在 reducer。
    const visibleLinkIds = visibleLinkIdsOf(session.state, unlockedEvidenceIds)
    const links = (Array.isArray(synced.links) ? synced.links as Array<Record<string, unknown> | null> : [])
      .filter((link): link is Record<string, unknown> => !!link && typeof link === 'object')
      .filter((link) => visibleLinkIds.has(String(link.fromId)) && visibleLinkIds.has(String(link.toId)))
    if (Array.isArray(synced.links) && links.length !== synced.links.length) {
      console.warn('[game] 丢弃 ' + (synced.links.length - links.length) + ' 条指向非证据/非笔记的 links')
    }
    const visibleSuspicionKeys = new Set<string>([
      ...session.state.suspicions.flatMap((item) => [item.id, normalizeSuspicionKey(item.text)]),
      ...(suspicionInputs(synced.suspicions) as Array<{ text: string }>).map((item) => normalizeSuspicionKey(item.text)),
    ])
    const resolvedSuspicions = (Array.isArray(synced.resolvedSuspicions) ? synced.resolvedSuspicions as Array<Record<string, unknown> | null> : [])
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .filter((item) => visibleSuspicionKeys.has(normalizeSuspicionKey(item.idOrText)))
    if (Array.isArray(synced.resolvedSuspicions) && resolvedSuspicions.length !== synced.resolvedSuspicions.length) {
      console.warn('[game] 丢弃 ' + (synced.resolvedSuspicions.length - resolvedSuspicions.length) + ' 条找不到目标的 resolvedSuspicions')
    }
    const patch: TurnPatch = {
      body,
      options,
      unlockedEvidenceIds,
      notes: noteInputs(synced.notes) as TurnPatch['notes'],
      suspicions: suspicionInputs(synced.suspicions) as TurnPatch['suspicions'],
      resolvedSuspicions: resolvedSuspicions as unknown as TurnPatch['resolvedSuspicions'],
      links: links as unknown as TurnPatch['links'],
      npcDeltas: normalizeNpcDeltas(synced.npcDeltas).filter((item) => session.blueprint!.npcs.some((npc) => npc.id === item.npcId)),
      riskDelta: normalizeRiskDelta(synced.riskDelta),
      sceneLocationId: synced.sceneLocationId ? String(synced.sceneLocationId) : undefined,
      sceneImage: synced.sceneImage ? String(synced.sceneImage) : undefined,
    }
    // 提交段事务：LLM 已返回，apply + transcript 在草稿上完成；失败不碰真实 session。
    // 不把 LLM 调用包进事务，避免几分钟持锁。
    const draft = {
      state: cloneState(session.state),
      transcript: [...session.transcript],
      checkpoint: null,
      turnId,
      callCount: 0,
    }
    let committed: { state: GameState; transcript: TranscriptEntry[] }
    try {
      committed = await runInTransaction(draft, turnId, () => {
        draft.state = applyTurnPatch(clearTurnFlags(draft.state), session.blueprint!, patch, {
          turnId, turnNumber, playerAction: clean,
        })
        draft.transcript = [...draft.transcript, {
          turnId,
          stepType: 'action',
          turnSeq,
          playerInput: clean,
          narratorBody: body,
          timestamp: nowIso(),
        }]
        return { state: draft.state, transcript: draft.transcript }
      })
    } catch (error) {
      if (error instanceof StateReducerError) throw new Error('状态归约失败：' + error.message)
      throw error
    }
    session.state = committed.state
    session.transcript = committed.transcript
    session.turnSeq = turnSeq
    const actionEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, actionEntry, checkpoint(session, 'action', turnNumber, clean, turnId))
    logTurn(session, beforeTurn, session.state, clean, session.state.options)
    logFlow(session, 'turn', session.state.phase === 'ended' ? 'ended' : 'done')
    recordJournalTurn(session, {
      turnId,
      turnNumber,
      stepType: 'turn',
      action: clean,
      body,
      options,
      stateBefore: beforeTurn,
      stateAfter: session.state,
    })
    if (session.state.phase === 'ended' && session.state.ending?.outcome === 'social_fail') {
      await writeEpilogue(session, active)
      if (session.caseInstanceId && session.branchId) {
        session.store.setBranchStatus(session.caseInstanceId, session.branchId, 'social_fail')
      }
    }
  }
  try {
    const run = await runStageValidation<SubmitTurnValue>({
      session,
      stage: 'turn',
      promptId: 'action-protocol',
      turnId,
      messages,
      tools,
      callbacks,
      validate: validateSubmitTurnOutput,
      primary: async () => output,
    })
    await commitTurn(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'turn', { status: 'failed', error: error.message })
      attachStageResume<SubmitTurnValue>(error, callbacks, commitTurn)
    }
    throw error
  }
  return session.state
}

/* ------------------------------------------------------------------ */
/* 思维殿堂                                                            */
/* ------------------------------------------------------------------ */

export async function submitHypothesis(
  session: GameSession,
  hypothesis: string,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能推理')
  session.pendingVerdict = null
  const clean = String(hypothesis ?? '').trim()
  if (!clean) throw new Error('推理内容不能为空')
  const beforeReasoning = cloneState(session.state)
  const view = toPlayerView({ blueprint: session.blueprint, state: session.state })
  // 玩家推理只通过 renderReasoningUser 的 <player_hypothesis> 转义围栏进入 user；
  // 提示词文件不再二次插值原文，避免重复和未转义。
  const messages = buildReasoningMessages({
    view,
    hypothesis: clean,
    system: promptText('reasoning-prompt'),
    protocol: DEFAULT_REASONING_PROTOCOL,
  })
  const reasoningTurnId = session.runId + ':reasoning:' + (session.turnSeq + 1)
  const tools = stageTools('reasoning')
  const applyReasoning = (value: ReasoningValue, active: GameCallbacks): void => {
    session.state = applyMindPalace(session.state, { mode: value.mode, feedback: value.feedback, turnId: reasoningTurnId, hypothesis: clean })
    const reasoningEntry = appendTranscript(session, 'reasoning', clean, value.feedback, reasoningTurnId)
    persistStep(session, reasoningEntry, checkpoint(session, 'reasoning', session.state.turnCount, '推理复盘', reasoningTurnId))
    logTurn(session, beforeReasoning, session.state, '推理复盘', [])
    recordJournalTurn(session, {
      turnId: reasoningTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'reasoning',
      action: clean,
      body: value.feedback,
      options: [],
      stateBefore: beforeReasoning,
      stateAfter: session.state,
    })
    reportStage(active, 'reasoning', { status: 'done' })
  }
  try {
    const run = await runStageValidation<ReasoningValue>({
      session,
      stage: 'reasoning',
      promptId: 'reasoning-prompt',
      turnId: reasoningTurnId,
      messages,
      tools,
      callbacks,
      validate: validateReasoningOutput,
    })
    applyReasoning(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'reasoning', { status: 'failed', error: error.message })
      attachStageResume<ReasoningValue>(error, callbacks, applyReasoning)
    }
    throw error
  }
  return session.state
}

/* ------------------------------------------------------------------ */
/* 终局裁决                                                            */
/* ------------------------------------------------------------------ */

function normalizeCited(value: unknown, allowed: Set<string>): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(String).map((item) => item.trim()).filter((item) => allowed.has(item)))]
}

/** 疑点去重键：压缩空白后比较，避免同一句话因空格不同被当成两条。 */
function normalizeSuspicionKey(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** links 只能引用玩家看得见的东西：已发现证据、笔记，外加本轮刚解锁的证据。 */
function visibleLinkIdsOf(state: GameState, extra: readonly string[] = []): Set<string> {
  return new Set<string>([
    ...Object.keys(state.discoveredEvidence),
    ...state.notes.map((note) => note.id),
    ...extra,
  ])
}

export async function prepareVerdict(
  session: GameSession,
  rawClaim: string,
  attachedEvidenceIds: string[] = [],
  callbacks: GameCallbacks = {},
): Promise<PendingVerdict> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能发起终局裁决')
  const rawText = String(rawClaim ?? '').trim()
  if (!rawText) throw new Error('终局主张不能为空')
  const discovered = Object.keys(session.state.discoveredEvidence)
  const allowed = new Set(discovered)
  const attached = normalizeCited(attachedEvidenceIds, allowed)
  const view = toJudgeView({
    blueprint: session.blueprint,
    state: session.state,
    claim: {
      // 原文只进 user 的转义围栏；targetText/conclusionText 留给裁判输出，不再预填整段原文。
      rawText,
      targetText: '',
      conclusionText: '',
      citedEvidenceIds: attached,
      unmappedQuotes: [],
    },
  })
  const messages = buildJudgeMessages({
    view,
    system: promptText('verdict-judge-prompt'),
    protocol: DEFAULT_JUDGE_PROTOCOL,
  })
  // 每次发起指认都拿一个新序号：prepare → cancel → prepare 必须是两条独立记录。
  // 不能再用 turnSeq：取消不会推进 turnSeq，后一条会把前一条覆盖掉（buildRunJournal 按 turnId 归并）。
  session.pendingRebound = null
  const accusationSeq = session.accusationSeq + 1
  session.accusationSeq = accusationSeq
  const accuseTurnId = session.runId + ':accuse:' + accusationSeq
  const tools = stageTools('accuse')
  const applyVerdict = (value: VerdictValue, active: GameCallbacks): PendingVerdict => {
    const cited = normalizeCited([
      ...attached,
      ...(Array.isArray(value.args.citedEvidenceIds) ? value.args.citedEvidenceIds : []),
    ], allowed)
    const pending: PendingVerdict = {
      rawText,
      targetText: value.targetText,
      conclusionText: value.conclusionText,
      citedEvidenceIds: cited,
      unmappedQuotes: Array.isArray(value.args.unmappedQuotes) ? value.args.unmappedQuotes.map(String).filter(Boolean) : [],
      verdict: value.verdict,
      ...(value.loseReasonType ? { loseReasonType: value.loseReasonType } : {}),
      reason: value.reason,
      missingEvidenceIds: Array.isArray(value.args.missingEvidenceIds) ? value.args.missingEvidenceIds.map(String) : [],
    }
    session.pendingVerdict = pending
    recordJournalTurn(session, {
      turnId: accuseTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'verdict',
      action: rawText,
      body: [pending.targetText, pending.conclusionText].filter(Boolean).join('｜') || pending.reason,
      options: [],
      stateBefore: cloneState(session.state),
      stateAfter: cloneState(session.state),
    })
    reportStage(active, 'accuse', { status: 'done' })
    return pending
  }
  try {
    const run = await runStageValidation<VerdictValue>({
      session,
      stage: 'accuse',
      promptId: 'verdict-judge-prompt',
      turnId: accuseTurnId,
      messages,
      tools,
      callbacks,
      validate: validateVerdictOutput,
    })
    return applyVerdict(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'accuse', { status: 'failed', error: error.message })
      attachStageResume<VerdictValue>(error, callbacks, applyVerdict)
    }
    throw error
  }
}

function branchStatusOfOutcome(outcome: EndingOutcome): 'win' | 'lose' | 'social_fail' {
  if (outcome === 'win') return 'win'
  if (outcome === 'social_fail') return 'social_fail'
  return 'lose'
}

function npcAttitudeLabel(attitude: string): string {
  if (attitude === 'cooperative') return '配合'
  if (attitude === 'guarded') return '戒备'
  if (attitude === 'hostile') return '敌对'
  if (attitude === 'fled') return '已离开'
  return attitude
}

function buildEpilogueRuntimeSummary(
  session: GameSession,
  ending: { outcome: string; summary: string },
  verdict: PendingVerdict | null,
): string {
  const discovered = Object.values(session.state.discoveredEvidence ?? []).map((item) => item.title)
  const metNpcs: string[] = []
  for (const npc of session.blueprint?.npcs ?? []) {
    const runtime = session.state.npcStates?.[npc.id]
    if (!runtime?.met) continue
    metNpcs.push(npc.name + '（' + npcAttitudeLabel(runtime.attitude) + '）')
  }
  return [
    '【本局运行时事实】',
    '结局：' + ending.outcome,
    '结局摘要：' + ending.summary,
    '玩家指认对象：' + (verdict?.targetText || verdict?.conclusionText || '（无）'),
    '已发现证据标题：' + (discovered.length > 0 ? discovered.join('；') : '（无）'),
    '已出场 NPC 与最终态度：' + (metNpcs.length > 0 ? metNpcs.join('；') : '（无）'),
    '只可使用以上已发生事实与静态蓝图；不得新增未出场人物，不得改写真相。',
  ].join('\n')
}

async function writeEpilogue(
  session: GameSession,
  callbacks: GameCallbacks = {},
  verdict: PendingVerdict | null = null,
): Promise<void> {
  if (!session.blueprint || !session.state.ending) return
  const ending = session.state.ending
  if (ending.epilogueText.trim()) return
  const beforeEpilogue = cloneState(session.state)
  const epilogueTurnId = session.runId + ':epilogue:' + (session.turnSeq + 1)
  const staticView = toNarratorStaticView(session.blueprint)
  const prompt = fillPromptVariables(promptText('epilogue-prompt'), {
    '{{outcome}}': ending.outcome,
    '{{endingSummary}}': ending.summary,
  })
  const runtimeSummary = buildEpilogueRuntimeSummary(session, ending, verdict)
  // 后日谈要回收细节，必须拿到完整正文：玩家原文 -> AI 正文，和叙事回合同一份干净历史，不裁剪。
  const history = buildHistoryMessages(session.transcript)
  const messages = [
    // 后日谈不需要回合规则；用世界观规则 + 人类可读静态蓝图 + 完整历史 + 运行时事实收尾。
    { role: 'system' as const, content: promptText('gm-rules') + '\n\n' + renderNarratorStatic(staticView) },
    ...history,
    { role: 'user' as const, content: prompt + '\n\n' + runtimeSummary },
  ]
  const commit = (text: string, active: GameCallbacks): void => {
    reportValidation(active, { stage: 'epilogue', label: '后日谈正文', ok: true, detail: '非空纯正文' })
    commitEpilogue(session, text, epilogueTurnId, beforeEpilogue)
  }
  try {
    const run = await runStageValidation<string>({
      session,
      stage: 'epilogue',
      promptId: 'epilogue-prompt',
      turnId: epilogueTurnId,
      messages,
      tools: [],
      callbacks,
      validate: validateEpilogueOutput,
    })
    commit(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'epilogue', { status: 'failed', note: '后日谈格式未通过，等待玩家选择重试、重新生成或使用摘要' })
      callbacks.onWarning?.('后日谈格式未通过：可以再修复一次、重新生成后日谈，或使用结局摘要结束。')
      attachStageResume<string>(error, callbacks, commit)
      throw error
    }
    reportValidation(callbacks, { stage: 'epilogue', label: '后日谈生成', ok: false, errors: [error instanceof Error ? error.message : String(error)] })
    reportStage(callbacks, 'epilogue', { status: 'failed', note: '后日谈生成失败，等待玩家选择重试或使用摘要' })
    callbacks.onWarning?.('后日谈生成失败：可以重新生成后日谈，或使用结局摘要结束。')
    throw error
  }
}

/** 把后日谈正文写进结局、transcript、checkpoint 与运行记录；成功/玩家接受摘要共用。 */
function commitEpilogue(
  session: GameSession,
  text: string,
  epilogueTurnId: string,
  beforeEpilogue: GameState,
): void {
  session.state = {
    ...session.state,
    ending: {
      ...session.state.ending!,
      epilogueText: text,
    },
  }
  const epilogueEntry = appendTranscript(session, 'epilogue', '', text, epilogueTurnId)
  persistStep(session, epilogueEntry, checkpoint(session, 'accuse', session.state.turnCount, '结局后日谈', epilogueTurnId))
  recordJournalTurn(session, {
    turnId: epilogueTurnId,
    turnNumber: session.state.turnCount,
    stepType: 'epilogue',
    action: '结局后日谈',
    body: text,
    options: [],
    stateBefore: beforeEpilogue,
    stateAfter: session.state,
    ending: session.state.ending?.outcome ?? null,
  })
}

/** 后日谈失败后只重试后日谈；不重开裁决，也不要求 pending 仍存在（刷新后也能用）。 */
export async function regenerateEpilogue(session: GameSession, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint || !session.state.ending) throw new Error('本局还没有结局')
  await writeEpilogue(session, callbacks, session.pendingVerdict)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
  }
  logFlow(session, 'accuse', 'done', { outcome: session.state.ending.outcome })
  return session.state
}

/** 玩家选择“使用结局摘要”时，不调用模型，直接把摘要落成后日谈。 */
export function acceptEndingSummary(session: GameSession): GameState {
  const ending = session.state.ending
  if (!ending) throw new Error('本局还没有结局')
  if (ending.epilogueText.trim()) return session.state
  const before = cloneState(session.state)
  const epilogueTurnId = session.runId + ':epilogue:' + (session.turnSeq + 1)
  commitEpilogue(session, ending.summary, epilogueTurnId, before)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(ending.outcome))
  }
  logFlow(session, 'accuse', 'done', { outcome: ending.outcome })
  return session.state
}

/** 回弹缺 options 时的确定性兜底：不为了补字段再调一次模型。 */
const REBOUND_FALLBACK_OPTIONS = ['收住话头，先看对方反应', '换个方向核实', '先离开这里']

/**
 * 回弹 transcript 的 playerInput：干净人话摘要。
 * 不拼 consequenceType / riskDelta / JSON 字段名，避免下一回合拼 history 时触发上下文自审。
 */
function reboundPlayerInput(pending: PendingVerdict): string {
  const target = pending.targetText.trim() || '（未明确对象）'
  const conclusion = pending.conclusionText.trim()
  return '（当场指认未成立）对象：' + target + (conclusion ? '；主张：' + conclusion : '')
}

/**
 * 后果 AI：写被驳回后的现场反应，并给出 riskDelta / consequenceType。
 *
 * 状态只在事务里落一次：
 * 1. applyFailedAccusation 只加失败次数；
 * 2. applyTurnPatch 应用正文 / options / riskDelta，turnCount 只在这里 +1；
 * 3. consequenceType === case_closed 时再落 lose_wrong_target。
 * 模型失败/取消时不做任何状态变更，pendingRebound 保留，玩家可以重试或返回修改主张。
 */
async function runAccusationRebound(session: GameSession, callbacks: GameCallbacks = {}): Promise<void> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  const pendingRebound = session.pendingRebound
  if (!pendingRebound) throw new Error('没有待生成的回弹')
  const pending = pendingRebound.pending
  const beforeTurn = cloneState(session.state)
  const turnNumber = session.state.turnCount + 1
  const turnSeq = session.turnSeq + 1
  const turnId = session.runId + ':rebound:' + turnSeq
  const staticView = toNarratorStaticView(session.blueprint)
  const turnView = toNarratorTurnView({ blueprint: session.blueprint, state: session.state })
  const previousFailures = Number.isFinite(session.state.failedAccusationCount)
    ? Math.max(0, Math.trunc(session.state.failedAccusationCount))
    : 0
  const failure: AccusationFailureContext = {
    ...(pending.loseReasonType ? { loseReasonType: pending.loseReasonType } : {}),
    targetText: pending.targetText,
    conclusionText: pending.conclusionText,
    judgeReason: pending.reason,
    failedAccusationCount: previousFailures + 1,
    difficulty: session.state.difficulty,
  }
  const messages = buildAccusationReboundMessages({
    skeleton: skeleton(),
    staticView,
    systemSuffix: promptText('accusation-rebound-prompt'),
    turnView,
    transcript: session.transcript,
    failure,
  })
  const tools = stageTools('accusation_rebound')
  const output = stageOutputOf(await callStage(messages, tools, {
    stage: 'accusation_rebound',
    promptId: 'accusation-rebound-prompt',
    runId: session.runId,
    turn: turnNumber,
    turnId,
    callbacks,
  }))

  const commitRebound = async (value: ReboundValue, active: GameCallbacks): Promise<void> => {
    const body = value.body.trim()
    if (!body) throw new Error('回弹没有正文，无法提交')
    const options = value.options.length > 0 ? value.options : [...REBOUND_FALLBACK_OPTIONS]
    // 只允许「当前地点在场 NPC」的态度变化；fled / 移动一律丢弃（validator 已拦，这里是最后一道门）。
    const presentNpcIds = new Set(
      Object.entries(session.state.npcStates ?? {})
        .filter(([, runtime]) => runtime.locationId === session.state.currentLocationId)
        .map(([npcId]) => npcId),
    )
    const npcDeltas = normalizeNpcDeltas(value.args.npcDeltas)
      .filter((item) => presentNpcIds.has(item.npcId) && item.attitude !== 'fled')
      .map((item) => ({ npcId: item.npcId, attitude: item.attitude, reason: item.reason }))
    const visibleLinkIds = visibleLinkIdsOf(session.state)
    const links = (Array.isArray(value.args.links) ? value.args.links as Array<Record<string, unknown> | null> : [])
      .filter((link): link is Record<string, unknown> => !!link && typeof link === 'object')
      .filter((link) => visibleLinkIds.has(String(link.fromId)) && visibleLinkIds.has(String(link.toId)))
    const visibleSuspicionKeys = new Set<string>([
      ...session.state.suspicions.flatMap((item) => [item.id, normalizeSuspicionKey(item.text)]),
      ...suspicionInputs(value.args.suspicions).map((item) => normalizeSuspicionKey(item.text)),
    ])
    const resolvedSuspicions = (Array.isArray(value.args.resolvedSuspicions) ? value.args.resolvedSuspicions as Array<Record<string, unknown> | null> : [])
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .filter((item) => visibleSuspicionKeys.has(normalizeSuspicionKey(item.idOrText)))
    const patch: TurnPatch = {
      body,
      options,
      notes: noteInputs(value.args.notes) as TurnPatch['notes'],
      suspicions: suspicionInputs(value.args.suspicions) as TurnPatch['suspicions'],
      resolvedSuspicions: resolvedSuspicions as unknown as TurnPatch['resolvedSuspicions'],
      links: links as unknown as TurnPatch['links'],
      npcDeltas,
      riskDelta: { delta: value.riskDelta, reason: value.riskReason },
      sceneImage: value.args.sceneImage ? String(value.args.sceneImage) : undefined,
      // 故意不传 unlockedEvidenceIds / sceneLocationId：回弹阶段没有这两个字段。
    }
    const draft = {
      state: cloneState(session.state),
      transcript: [...session.transcript],
      checkpoint: null,
      turnId,
      callCount: 0,
    }
    const playerInput = reboundPlayerInput(pending)
    let committed: { state: GameState; transcript: TranscriptEntry[] }
    try {
      committed = await runInTransaction(draft, turnId, () => {
        let next = applyFailedAccusation(clearTurnFlags(draft.state))
        next = applyTurnPatch(next, session.blueprint!, patch, {
          turnId,
          turnNumber,
          playerAction: playerInput,
          // 回弹是本局唯一允许一次加多点的回合；上限仍是 maxRisk，客户端不写死语义。
          maxRiskDelta: session.state.maxRisk,
        })
        if (value.consequenceType === 'case_closed' && next.phase === 'playing') {
          next = applyAccusationCaseClosed(next, session.blueprint!)
        }
        draft.state = next
        draft.transcript = [...draft.transcript, {
          turnId,
          stepType: 'failed_accusation',
          turnSeq,
          playerInput,
          narratorBody: body,
          timestamp: nowIso(),
        }]
        return { state: draft.state, transcript: draft.transcript }
      })
    } catch (error) {
      if (error instanceof StateReducerError) throw new Error('状态归约失败：' + error.message)
      throw error
    }
    session.state = committed.state
    session.transcript = committed.transcript
    session.turnSeq = turnSeq
    session.pendingRebound = null
    const reboundEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, reboundEntry, checkpoint(session, 'failed_accusation', turnNumber, '指认失败 · ' + (pending.targetText || '现场反应'), turnId))
    logTurn(session, beforeTurn, session.state, '指认失败', session.state.options)
    logFlow(session, 'accusation_rebound', session.state.phase === 'ended' ? 'ended' : 'done', {
      consequenceType: value.consequenceType,
      riskDelta: value.riskDelta,
      riskReason: value.riskReason,
      failedAccusationCount: session.state.failedAccusationCount,
    })
    recordJournalTurn(session, {
      turnId,
      turnNumber,
      stepType: 'failed_accusation',
      action: '指认失败 · ' + (pending.targetText || '现场反应'),
      body,
      options,
      stateBefore: beforeTurn,
      stateAfter: session.state,
    })
    // 程序门控与 Risk 落地也必须是过程面板里的一条独立记录，不混进模型调用。
    reportValidation(active, {
      stage: 'accusation_rebound',
      label: '回弹门控与 Risk 落地',
      ok: true,
      detail: 'consequenceType=' + value.consequenceType +
        '；riskDelta=' + value.riskDelta +
        '；risk ' + beforeTurn.risk + '→' + session.state.risk + ' / ' + session.state.maxRisk +
        '；failedAccusationCount=' + session.state.failedAccusationCount,
      warnings: value.warnings.length > 0 ? [...value.warnings] : undefined,
    })
    if (session.state.phase === 'ended') {
      await writeEpilogue(session, active, pending)
      if (session.caseInstanceId && session.branchId && session.state.ending) {
        session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
      }
    }
  }

  try {
    const run = await runStageValidation<ReboundValue>({
      session,
      stage: 'accusation_rebound',
      promptId: 'accusation-rebound-prompt',
      turnId,
      messages,
      tools,
      callbacks,
      validate: (stageOutput) => validateReboundOutput(stageOutput, {
        risk: session.state.risk,
        maxRisk: session.state.maxRisk,
      }),
      primary: async () => output,
    })
    await commitRebound(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'accusation_rebound', { status: 'failed', error: error.message })
      attachStageResume<ReboundValue>(error, callbacks, commitRebound)
    }
    throw error
  }
}

/**
 * 玩家在确认卡点击「确认主张」后才真正分叉：
 * - win / lose_insufficient → 原终局路径（applyVerdict + 后日谈）；
 * - 其余（证据面成立但语义不成立）→ accusation_rebound，由后果 AI 写现场反应并判 Risk。
 *
 * 门控是纯函数，先算完再决定；不在 prepareVerdict 之前做任何免费预检。
 */
export async function confirmVerdict(session: GameSession, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')

  // 结局已经落地（后日谈可能失败过）：这里只补后日谈，绝不把同一份裁决再结算一次。
  if (session.state.ending && session.pendingVerdict) {
    await writeEpilogue(session, callbacks, session.pendingVerdict)
    session.pendingVerdict = null
    if (session.caseInstanceId && session.branchId) {
      session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
    }
    return session.state
  }

  // 回弹生成失败后的「重试 / 重新生成」：裁决已确认过，只重跑回弹，不重新裁决。
  if (!session.pendingVerdict && session.pendingRebound) {
    await runAccusationRebound(session, callbacks)
    return session.state
  }

  const pending = session.pendingVerdict
  if (!pending) {
    // 回弹已经落地、但后日谈失败：只补后日谈，不重开裁决。
    if (session.state.ending && !session.state.ending.epilogueText.trim()) {
      await writeEpilogue(session, callbacks, null)
      if (session.caseInstanceId && session.branchId && session.state.ending) {
        session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
      }
      return session.state
    }
    throw new Error('没有待确认的终局裁决')
  }

  const plan = planVerdict({
    state: session.state,
    blueprint: session.blueprint,
    verdict: pending.verdict,
    ...(pending.loseReasonType ? { loseReasonType: pending.loseReasonType } : {}),
    citedEvidenceIds: pending.citedEvidenceIds,
  })
  const confirmTurnId = session.runId + ':verdict:confirm:' + (session.turnSeq + 1)

  if (plan.kind === 'rebound') {
    session.pendingVerdict = null
    session.pendingRebound = { pending }
    recordJournalEvent(session, 'confirm_claim', pending.targetText || '终局裁决', {
      plan: plan.kind,
      gateReason: plan.reason,
      evidenceOk: plan.gate.evidenceOk,
      floor: plan.gate.floor,
      coreCited: [...plan.gate.coreCited],
      discoveredCoreCount: plan.gate.discoveredCoreCount,
      proofCovered: plan.gate.proofCovered,
      citedEvidenceIds: [...pending.citedEvidenceIds],
      missingEvidenceIds: [...pending.missingEvidenceIds],
    }, confirmTurnId)
    logFlow(session, 'accuse', 'rebound', { gate: plan.reason })
    await runAccusationRebound(session, callbacks)
    return session.state
  }

  const alreadyApplied = Boolean(session.state.ending)
  const beforeVerdict = cloneState(session.state)

  if (!alreadyApplied) {
    const outcome = plan.outcome ?? 'lose_insufficient'
    const draft = {
      state: session.state,
      transcript: session.transcript,
      checkpoint: null,
      turnId: confirmTurnId,
      callCount: 0,
    }
    const committedVerdict = await runInTransaction(draft, confirmTurnId, () => {
      draft.state = applyVerdict(draft.state, session.blueprint!, {
        outcome,
        summary: pending.reason,
        missingEvidenceIds: pending.missingEvidenceIds,
        citedEvidenceIds: pending.citedEvidenceIds,
      })
      return draft.state
    })
    session.state = committedVerdict
    // 先把“裁决已生效”落成检查点：即使后日谈失败/刷新，结局也不会丢。
    if (session.caseInstanceId && session.branchId) {
      const verdictCheckpoint = checkpoint(session, 'accuse', session.state.turnCount, '终局裁决', confirmTurnId)
      try {
        session.store.appendCheckpoint(session.caseInstanceId, session.branchId, verdictCheckpoint)
      } catch (error) {
        console.warn('[game] 终局检查点写入失败：', error instanceof Error ? error.message : error)
      }
    }
    const verdictState = cloneState(session.state)
    recordJournalTurn(session, {
      turnId: confirmTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'verdict',
      action: '确认终局裁决',
      body: pending.reason,
      options: [],
      stateBefore: beforeVerdict,
      stateAfter: verdictState,
    })
    recordJournalEvent(session, 'confirm_claim', pending.targetText || '终局裁决', {
      plan: plan.kind,
      gateReason: plan.reason,
      outcome: verdictState.ending?.outcome ?? outcome,
      citedEvidenceIds: [...pending.citedEvidenceIds],
      missingEvidenceIds: [...pending.missingEvidenceIds],
    }, confirmTurnId)
  }

  // 后日谈失败时不自动用摘要定稿：保留 pending，玩家可以重新生成后日谈或选择摘要。
  await writeEpilogue(session, callbacks, pending)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId && session.state.ending) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
  }
  if (!alreadyApplied) {
    logTurn(session, beforeVerdict, session.state, '终局裁决', [])
    logFlow(session, 'accuse', 'done', { outcome: session.state.ending?.outcome })
  }
  return session.state
}

/** 放弃当前终局裁决，保留 pending 但不结算；UI 返回修改时调用。 */
export function discardPendingVerdict(session: GameSession): void {
  session.pendingVerdict = null
}

/* ------------------------------------------------------------------ */
/* 失败后揭晓真相 / 分支                                               */
/* ------------------------------------------------------------------ */

export function revealTruth(session: GameSession): GameState {
  if (!session.state.ending) throw new Error('本局还没有结局')
  session.state = {
    ...session.state,
    ending: { ...session.state.ending, truthRevealedToPlayer: true },
  }
  return session.state
}

export function availableCheckpoints(session: GameSession): TurnCheckpoint[] {
  return [...session.checkpoints]
}

/** 从「开场前」开新分支：共享蓝图，清空 transcript/checkpoint，回到难度已选、待写开场的状态。 */
export function branchFromOpening(session: GameSession, title = '开场重写'): GameSession {
  if (!session.caseInstanceId || !session.branchId || !session.blueprint) {
    throw new Error('还没有可重写开场的案件')
  }
  const runId = id('run')
  const branch = session.store.forkRootBranch(session.caseInstanceId, runId, title)
  session.store.switchBranch(session.caseInstanceId, branch.branchId)
  const difficulty = (session.state.difficulty ?? '标准') as Difficulty
  const state = createInitialGameState(session.blueprint, difficulty)
  state.phase = 'difficulty-select'
  const branched: GameSession = {
    ...session,
    runId: branch.runId,
    branchId: branch.branchId,
    state,
    transcript: [],
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: 0,
    accusationSeq: 0,
    checkpoints: [],
    manifest: { ...branch.manifest },
    // 重写开场是干净的新分支：只保留该分支自己的新调用，不继承父分支的回合过程。
    journal: { calls: [], turns: [], events: [] },
  }
  recordJournalEvent(branched, 'branch', title, {
    fromOpening: true,
    parentBranchId: session.branchId,
  })
  return branched
}

/** 当前分支里找不到快照时，回整案里找；没有仓库或查询失败都当作找不到。 */
function lookupCheckpointInCase(session: GameSession, turnId: string): { branchId: string; checkpoint: TurnCheckpoint } | null {
  if (!session.caseInstanceId) return null
  try {
    const found = session.store.findCheckpointByTurn(session.caseInstanceId, turnId)
    return found ? { branchId: found.branchId, checkpoint: found.checkpoint } : null
  } catch {
    return null
  }
}

export function branchFromCheckpoint(session: GameSession, checkpointId: string, title = '分支'): GameSession {
  // 新分支只保存「分叉点及之后」的快照；在继承来的回复上再分叉时，快照在父分支里。
  const local = session.checkpoints.find((item) => item.turnId === checkpointId) ?? null
  const external = local ? null : lookupCheckpointInCase(session, checkpointId)
  const source = local ?? external?.checkpoint ?? null
  if (!source || !session.blueprint) throw new Error('找不到可分支的快照')
  const runId = id('run')
  if (session.caseInstanceId && session.branchId) {
    try {
      const branch = session.store.forkBranch(session.caseInstanceId, checkpointId, runId, title)
      session.store.switchBranch(session.caseInstanceId, branch.branchId)
      const last = branch.checkpoints[branch.checkpoints.length - 1]
      const branched: GameSession = {
        ...session,
        runId: branch.runId,
        branchId: branch.branchId,
        state: JSON.parse(JSON.stringify(last.gameState)) as GameState,
        transcript: [...branch.transcript],
        pendingVerdict: null,
        pendingRebound: null,
        turnSeq: branch.transcript.length,
        accusationSeq: 0,
        checkpoints: [...branch.checkpoints],
        manifest: { ...branch.manifest },
        journal: inheritJournal(session.journal, source.createdAt, branch.runId),
      }
      recordJournalEvent(branched, 'branch', title, {
        fromCheckpointId: checkpointId,
        parentBranchId: external ? external.branchId : source.parentTurnId ? session.branchId : null,
      })
      return branched
    } catch (error) {
      console.warn('[game] 仓库分支失败，回退到本地快照：', error instanceof Error ? error.message : error)
    }
  }
  const branchId = id('branch')
  const next: GameSession = {
    ...session,
    runId,
    branchId,
    state: JSON.parse(JSON.stringify(source.gameState)) as GameState,
    transcript: session.transcript.slice(0, source.transcriptLength),
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: source.transcriptLength,
    accusationSeq: 0,
    checkpoints: [{
      ...source,
      turnId: runId + ':checkpoint:1',
      parentTurnId: null,
      actionSummary: title + '：从 ' + source.actionSummary,
      createdAt: nowIso(),
    }],
    manifest: session.manifest ? { ...session.manifest, runId } : null,
    journal: inheritJournal(session.journal, source.createdAt, runId),
  }
  recordJournalEvent(next, 'branch', title, {
    fromCheckpointId: checkpointId,
    parentBranchId: session.branchId,
  })
  return next
}

/** 失败后点击「揭晓完整真相」时才可拿到的视图；普通 PlayerView 永不包含。 */
export function truthRevealView(session: GameSession) {
  if (!session.blueprint || !session.state.ending?.truthRevealedToPlayer) return null
  return toTruthRevealView(session.blueprint, true)
}

/** 从 案件仓库恢复一个案件（刷新/档案继续）。优先 activeBranchId。 */
export function resumeCase(session: GameSession, caseInstanceId: string, branchId?: string): GameSession {
  const instance = session.store.getCase(caseInstanceId)
  if (!instance) throw new Error('案件不存在：' + caseInstanceId)
  const targetBranchId = branchId || instance.activeBranchId
  const branch = instance.branches[targetBranchId]
  if (!branch) throw new Error('分支不存在：' + targetBranchId)
  const last = branch.checkpoints[branch.checkpoints.length - 1]
  const state = last
    ? JSON.parse(JSON.stringify(last.gameState)) as GameState
    : createInitialGameState(instance.blueprint, null)
  if (!last) state.phase = 'difficulty-select'
  return {
    ...session,
    runId: branch.runId,
    caseInstanceId: instance.caseInstanceId,
    branchId: branch.branchId,
    state,
    blueprint: instance.blueprint,
    selectedCaseName: instance.blueprint.caseName,
    transcript: [...branch.transcript],
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: branch.transcript.length,
    accusationSeq: 0,
    checkpoints: [...branch.checkpoints],
    manifest: { ...branch.manifest },
    historyTopics: '',
    // 旧分支的继承记录可能还留着父分支 runId：读入时统一改成本分支，复盘才能看到历史。
    journal: (() => {
      const loaded = loadGameJournal(instance.caseInstanceId, branch.runId)
      return loaded ? rebaseJournalRunId(loaded, branch.runId) : { calls: [], turns: [], events: [] }
    })(),
  }
}

/** 恢复最近一局；没有存档返回 null。 */
export function resumeLatestCase(session: GameSession): GameSession | null {
  const cases = session.store.listCases()
  if (!cases.length) return null
  const latest = [...cases].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]
  return resumeCase(session, latest.caseInstanceId)
}

/** 切换分支并从最后断点恢复。 */
export function switchGameBranch(session: GameSession, branchId: string): GameSession {
  if (!session.caseInstanceId) throw new Error('当前没有案件')
  session.store.switchBranch(session.caseInstanceId, branchId)
  return resumeCase(session, session.caseInstanceId, branchId)
}
