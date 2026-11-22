/**
 * RunJournal — 人话运行记录（纯逻辑）。
 *
 * 设计约束：
 * - 本文件不依赖尚未完成的领域类型，也不依赖 React / 网络；
 * - 归并键只有 turnId：turnNumber 相同不代表同一步（推理与行动会复用回合号）；
 * - 所有“变化胶囊”从 stateDiff 计算，不读取 AI 正文；
 * - 原始 JSON 只在 formatCallForDisplay 的不可解析分支兜底，markdown 不输出 JSON 墙。
 */

import { OUTCOME_META } from '../domain/outcome-meta'

export type JournalStepType =
  | 'opening'
  | 'turn'
  | 'reasoning'
  | 'failed_accusation'
  | 'verdict'
  | 'epilogue'
  | 'unknown'

export type RunStatus =
  | 'win'
  | 'lose_wrong_target'
  | 'lose_insufficient'
  | 'social_fail'
  | 'playing'
  | 'abandoned'

export type JournalEventKind =
  | 'scene_select'
  | 'difficulty_select'
  | 'confirm_claim'
  | 'branch'
  | 'validation'
  | 'archive'

export interface JournalTokenUsage {
  promptTokens: number
  completionTokens: number
  cachedTokens: number
  totalTokens: number
}

export interface JournalMessage {
  role: string
  content: string | null
  name?: string
}

export interface JournalRequest {
  messages: JournalMessage[]
  params?: Record<string, unknown>
}

export interface JournalToolCall {
  name: string
  args: Record<string, unknown>
}

export interface JournalResponse {
  content?: string | null
  reasoning?: string | null
  toolCalls?: JournalToolCall[]
  /** 调用失败时的可读错误（不进入模型上下文，只给运行记录） */
  error?: string
}

/** 流式阶段的实际区间（第一条增量到最后一条增量），用于过程面板展示各段耗时。 */
export interface JournalStreamTiming {
  /** 思考流式区间；没有思考输出时缺省。 */
  thinkingMs?: number
  /** 正文流式区间（content + 工具参数里的 body）。 */
  textMs?: number
  /** 工具参数流式区间。 */
  toolArgsMs?: number
}

/** 一次 LLM 调用。turnId 是唯一归并键，禁止退回 turnNumber。 */
export interface JournalCall {
  /** 可选：多 Run 输入时用于过滤；缺省视为属于当前 Run */
  runId?: string
  turnId: string
  stage: string
  promptId: string
  model: string
  /** 模型站点显示名（档案 name）；旧记录缺省。 */
  profileName?: string
  startedAt: string
  durationMs: number
  /** 流式分段时间；旧记录没有该字段，UI 需要兼容缺省。 */
  timing?: JournalStreamTiming
  ok: boolean
  tools?: string[]
  /**
   * 本次实际下发的工具 Schema（JSON 文本）。
   * 同名工具在不同阶段有专属契约（submit_turn 的 turn / accusation_rebound），
   * 过程面板必须按这份记录展示，不能按工具名从全局定义反推。
   */
  toolSchema?: string
  tokenUsage?: Partial<JournalTokenUsage>
  /**
   * 调用发生时统计的真实字数（未截断）。
   * 运行记录落盘时单条消息会被截到 6000 字，靠事后重算会偏小，所以这里存一份。
   */
  charStats?: { request: number; tools: number; response: number }
  request?: JournalRequest
  response?: JournalResponse
  /** 1 = 首次调用；>1 = 重试 */
  attempt?: number
  /** 调用类型：主调用 / 格式修复 / 工具补调（开场漏调 start_game）。 */
  kind?: 'primary' | 'format-repair' | 'tool-repair'
  /** 格式修复针对的原调用 turnId；主调用缺省。 */
  repairOfTurnId?: string
  /** 第几次修复（从 1 开始）；只对修复调用有值。 */
  repairAttempt?: number
  /** 触发本次修复的校验错误码。 */
  validationCodes?: string[]
}

export interface JournalStateDiffEntry {
  path: string
  kind: 'added' | 'removed' | 'changed'
  before?: unknown
  after?: unknown
  /** 可选的人类可读主体名（如 NPC 名），用于变化胶囊 */
  label?: string
}

/**
 * 通用 JSON 结构化 diff：只比较可序列化的 JSON 值，不依赖任何旧 GameState 类型。
 * 输出路径形如 risk / npcStates.npc-1.attitude / discoveredEvidence.ev-1，
 * 供人话变化胶囊与状态对比复用。
 */
export function diffJson(
  before: unknown,
  after: unknown,
  options: { maxEntries?: number } = {},
): JournalStateDiffEntry[] {
  const entries: JournalStateDiffEntry[] = []
  const maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? 400))
  walkJson('', before, after, entries, maxEntries, 0)
  return entries
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function walkJson(
  path: string,
  before: unknown,
  after: unknown,
  entries: JournalStateDiffEntry[],
  maxEntries: number,
  depth: number,
): void {
  if (entries.length >= maxEntries) return
  if (Object.is(before, after)) return
  const pathValue = path || '$'
  if (before === undefined) {
    entries.push({ path: pathValue, kind: 'added', after })
    return
  }
  if (after === undefined) {
    entries.push({ path: pathValue, kind: 'removed', before })
    return
  }
  const beforeRecord = asPlainRecord(before)
  const afterRecord = asPlainRecord(after)
  if (beforeRecord && afterRecord) {
    if (depth > 8) {
      entries.push({ path: pathValue, kind: 'changed', before, after })
      return
    }
    const keys = new Set([...Object.keys(beforeRecord), ...Object.keys(afterRecord)])
    for (const key of keys) {
      if (entries.length >= maxEntries) return
      walkJson(path ? path + '.' + key : key, beforeRecord[key], afterRecord[key], entries, maxEntries, depth + 1)
    }
    return
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    if (depth > 8) {
      entries.push({ path: pathValue, kind: 'changed', before, after })
      return
    }
    const length = Math.max(before.length, after.length)
    for (let index = 0; index < length; index++) {
      if (entries.length >= maxEntries) return
      walkJson(path + '[' + index + ']', before[index], after[index], entries, maxEntries, depth + 1)
    }
    return
  }
  entries.push({ path: pathValue, kind: 'changed', before, after })
}

/** 一个可复盘步骤（回合/推理/裁决等），turnId 唯一。 */
export interface JournalTurn {
  runId?: string
  turnId: string
  turnNumber: number
  stepType: JournalStepType
  action: string
  body: string
  options: string[]
  stateBefore: Record<string, unknown> | null
  stateAfter: Record<string, unknown> | null
  stateDiff: JournalStateDiffEntry[]
  ending?: string | null
  ts?: string
}

/** 非 LLM 事件（选场景/选难度/确认主张/分叉/归档）。 */
export interface JournalEvent {
  runId?: string
  turnId?: string
  ts: string
  kind: JournalEventKind
  label?: string
  detail?: Record<string, unknown>
}

/** Run 冻结指纹；全部字符串，避免依赖未完成的 domain 类型。 */
export interface RunManifest {
  runId: string
  caseInstanceId: string
  branchId: string
  provider: string
  model: string
  promptHash: string
  schemaHash: string
  topologyHash: string
  rulesetVersion: string
  engineVersion: string
  truthHash: string
  createdAt: string
}

export interface BuildRunJournalInput {
  runId: string
  manifest?: RunManifest | null
  calls?: JournalCall[]
  turns?: JournalTurn[]
  events?: JournalEvent[]
}

export interface JournalStep {
  turnId: string
  turnNumber: number | null
  stepType: JournalStepType
  turn: JournalTurn | null
  calls: JournalCall[]
  events: JournalEvent[]
  startedAt: string
  durationMs: number
}

/** 分支继承所需的最小运行记录形状。 */
export interface JournalBundleLike {
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
}

/**
 * 分支继承：把父分支在分叉点之前的调用/回合/事件复制给新分支。
 *
 * 关键点：复制后必须把 runId 改成新分支的 runId。
 * 复盘（RunLogModal）按 runId 过滤记录，如果继续沿用父分支 runId，
 * 继承来的回合会被当成「别的 run」全部过滤掉——表现就是新分支复盘里一条历史都没有。
 */
/** 把一束运行记录的 runId 统一改写成指定 runId（分支继承 / 旧数据修正共用）。 */
export function rebaseJournalRunId<T extends JournalBundleLike>(journal: T, runId: string): T {
  return {
    ...journal,
    calls: journal.calls.map((call) => ({ ...call, runId })),
    turns: journal.turns.map((turn) => ({ ...turn, runId })),
    events: journal.events.map((event) => ({ ...event, runId })),
  }
}

export function inheritJournalForRun<T extends JournalBundleLike>(journal: T, cutoffIso: string, runId: string): T {
  const cutoff = Date.parse(cutoffIso)
  const before = (value: string | undefined): boolean => {
    if (!value) return true
    const ts = Date.parse(value)
    return !Number.isFinite(ts) || !Number.isFinite(cutoff) || ts <= cutoff
  }
  return rebaseJournalRunId({
    ...journal,
    calls: journal.calls.filter((call) => before(call.startedAt)),
    turns: journal.turns.filter((turn) => before(turn.ts)),
    events: journal.events.filter((event) => before(event.ts)),
  }, runId)
}

export interface RunJournal {
  runId: string
  manifest: RunManifest | null
  status: RunStatus
  steps: JournalStep[]
  /** 没有对应 JournalTurn 的调用（未知/空 turnId），不丢弃 */
  unattributedCalls: JournalCall[]
  /** 没有对应 JournalTurn 的非 LLM 事件 */
  globalEvents: JournalEvent[]
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
  startTs: string
  endTs: string
  totalDurationMs: number
}

export interface TimelineRow {
  turnId: string
  stepType: JournalStepType
  icon: string
  label: string
  action: string
  bodySummary: string
  changes: string[]
  callCount: number
  durationMs: number
  line: string
}

export interface RunKpi {
  status: RunStatus
  badge: { icon: string; label: string; tone: string }
  totalDurationMs: number
  peakStep: { turnId: string; label: string; durationMs: number } | null
  callCount: number
  failedCallCount: number
  retryCount: number
  tokenUsage: {
    promptTokens: number
    completionTokens: number
    cachedTokens: number
    totalTokens: number
    cacheHitRate: number
    /**
     * 有没有任何一次调用带回了真实用量。没有时（服务商不返回 / 旧记录写死的 0）导出写「未统计」，不写 0。
     * 可选：旧调用方构造 RunKpi 时缺省按「已统计」处理。
     */
    recorded?: boolean
  }
  model: string
  provider: string
  promptHash: string
  schemaHash: string
  topologyHash: string
  turnCount: number
  stepCount: number
}

const STEP_META: Record<JournalStepType, { icon: string; label: string }> = {
  opening: { icon: '🎬', label: '开场' },
  turn: { icon: '🔍', label: '探索' },
  reasoning: { icon: '💭', label: '推理' },
  failed_accusation: { icon: '🗯️', label: '指认失败' },
  verdict: { icon: '⚖️', label: '终局裁决' },
  epilogue: { icon: '📖', label: '后日谈' },
  unknown: { icon: '❓', label: '未知步骤' },
}

const STEP_ORDER: Record<JournalStepType, number> = {
  opening: 0,
  turn: 1,
  reasoning: 2,
  failed_accusation: 3,
  verdict: 4,
  epilogue: 5,
  unknown: 6,
}

const RUN_STATUSES = ['win', 'lose_wrong_target', 'lose_insufficient', 'social_fail', 'playing', 'abandoned'] as const

/** 复盘徽章：文案与图标来自 outcome-meta，和分支状态共用同一套说法。 */
export const STATUS_BADGES: Record<RunStatus, { icon: string; label: string; tone: string }> = Object.fromEntries(
  RUN_STATUSES.map((status) => [status, { icon: OUTCOME_META[status].icon, label: OUTCOME_META[status].label, tone: OUTCOME_META[status].tone }]),
) as Record<RunStatus, { icon: string; label: string; tone: string }>

const STATUS_ALIASES: Record<string, RunStatus> = {
  win: 'win',
  lose: 'lose_wrong_target',
  lose_wrong_target: 'lose_wrong_target',
  lose_insufficient: 'lose_insufficient',
  'social-fail': 'social_fail',
  social_fail: 'social_fail',
  playing: 'playing',
  abandoned: 'abandoned',
}

function asText(value: unknown): string {
  return String(value ?? '').trim()
}

function timeOf(value: string | undefined): number {
  const parsed = Date.parse(String(value ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function safeDuration(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function normalizeStatus(value: string | null | undefined): RunStatus | null {
  const key = asText(value)
  return key ? STATUS_ALIASES[key] ?? null : null
}

export function getStatusBadge(status: RunStatus): { icon: string; label: string; tone: string } {
  return STATUS_BADGES[status] ?? STATUS_BADGES.abandoned
}

export function formatDuration(ms: number): string {
  const value = safeDuration(ms)
  if (value < 1000) return Math.round(value) + 'ms'
  if (value < 60_000) return (value / 1000).toFixed(value < 10_000 ? 1 : 0) + 's'
  return Math.floor(value / 60_000) + 'm' + Math.round((value % 60_000) / 1000) + 's'
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '∅'
  if (typeof value === 'string') return value.trim() || '空'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '[' + value.length + ']'
  return JSON.stringify(value)
}

function arrayDelta(before: unknown, after: unknown): number {
  const beforeLength = Array.isArray(before) ? before.length : 0
  const afterLength = Array.isArray(after) ? after.length : 0
  return afterLength - beforeLength
}

/**
 * 从原始 stateDiff 生成人话变化胶囊。
 * 只认确定性路径，不依赖 AI 正文；无法识别的路径不硬翻译。
 */
export function buildChangeCapsules(diff: readonly JournalStateDiffEntry[] | null | undefined): string[] {
  const capsules: string[] = []
  const push = (value: string) => {
    if (value && !capsules.includes(value)) capsules.push(value)
  }

  for (const entry of diff ?? []) {
    const path = String(entry.path ?? '')
    const before = entry.before
    const after = entry.after

    if (/^risk(\.|$)/.test(path)) {
      push('警戒 ' + formatValue(before) + '→' + formatValue(after))
      continue
    }

    if (/^evidenceDiscovered(\[|\.|$)/.test(path)) {
      const delta = entry.kind === 'added' && !Array.isArray(before) && !Array.isArray(after)
        ? 1
        : entry.kind === 'removed' && !Array.isArray(before) && !Array.isArray(after)
          ? -1
          : arrayDelta(before, after)
      if (delta !== 0) push('证据 ' + (delta > 0 ? '+' : '') + delta)
      continue
    }

    if (/^evidence\.[^.]+\.discovered$/.test(path) && entry.kind === 'changed') {
      if (after === true && before !== true) push('证据 +1')
      if (after === false && before === true) push('证据 -1')
      continue
    }

    if (/^clues(\[|\.|$)/.test(path)) {
      if (entry.kind !== 'changed') {
        const delta = entry.kind === 'added' ? 1 : -1
        push('线索 ' + (delta > 0 ? '+' : '') + delta)
      }
      continue
    }

    const npcMatch = /^(?:npcStates|npcs)\.([^.[\]]+)\.attitude$/.exec(path)
    if (npcMatch || /^npcs\[\d+\]\.attitude$/.test(path)) {
      const name = asText(entry.label) || npcMatch?.[1] || 'NPC'
      push(name + '→' + formatValue(after))
      continue
    }

    if (/^ending(\.|$)/.test(path)) {
      const result = path === 'ending' && isRecord(after) ? after.result : after
      push('结局 ' + formatValue(result))
      continue
    }

    if (/^(currentLocationName|currentLocationId|sceneName|location)(\.|$)/.test(path)) {
      push('地点 ' + formatValue(before) + '→' + formatValue(after))
      continue
    }

    if (/^notes(\[|\.|$)/.test(path) && entry.kind !== 'changed') {
      const delta = entry.kind === 'added' ? 1 : -1
      push('笔记 ' + (delta > 0 ? '+' : '') + delta)
      continue
    }

    if (/^suspicions(\[|\.|$)/.test(path) && entry.kind !== 'changed') {
      const delta = entry.kind === 'added' ? 1 : -1
      push('疑点 ' + (delta > 0 ? '+' : '') + delta)
    }
  }

  return capsules
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function inferStepType(turn: JournalTurn | null, calls: readonly JournalCall[]): JournalStepType {
  if (turn && STEP_META[turn.stepType]) return turn.stepType
  const stages = calls.map((call) => asText(call.stage).toLowerCase())
  // 回弹阶段在 id 里含 accusation，必须先于 verdict/accuse 的判断。
  if (stages.some((stage) => /rebound/.test(stage))) return 'failed_accusation'
  if (stages.some((stage) => /verdict|judge|accuse/.test(stage))) return 'verdict'
  if (stages.some((stage) => /reason|mind/.test(stage))) return 'reasoning'
  if (stages.some((stage) => /opening|start_game/.test(stage))) return 'opening'
  if (stages.some((stage) => /epilogue|archive/.test(stage))) return 'epilogue'
  return 'turn'
}

function stepLabel(stepType: JournalStepType, turnNumber: number | null): string {
  const meta = STEP_META[stepType] ?? STEP_META.unknown
  if ((stepType === 'turn' || stepType === 'reasoning') && turnNumber !== null && turnNumber > 0) {
    return meta.label + ' #' + turnNumber
  }
  return meta.label
}

function summarizeBody(body: string): string {
  const text = String(body ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return '—'
  return text.length > 80 ? text.slice(0, 80) + '…' : text
}

function stepDuration(calls: readonly JournalCall[]): number {
  return calls.reduce((sum, call) => sum + safeDuration(call.durationMs), 0)
}

function compareSteps(a: JournalStep, b: JournalStep): number {
  const an = a.turnNumber ?? Number.MAX_SAFE_INTEGER
  const bn = b.turnNumber ?? Number.MAX_SAFE_INTEGER
  if (an !== bn) return an - bn
  const ao = STEP_ORDER[a.stepType] ?? STEP_ORDER.unknown
  const bo = STEP_ORDER[b.stepType] ?? STEP_ORDER.unknown
  if (ao !== bo) return ao - bo
  return timeOf(a.startedAt) - timeOf(b.startedAt)
}

function resolveRunStatus(turns: readonly JournalTurn[]): RunStatus {
  const ordered = [...turns].sort((a, b) => {
    if (a.turnNumber !== b.turnNumber) return a.turnNumber - b.turnNumber
    return timeOf(a.ts) - timeOf(b.ts)
  })
  for (let i = ordered.length - 1; i >= 0; i--) {
    const status = normalizeStatus(ordered[i].ending)
    if (status) return status
  }
  if (ordered.length === 0) return 'abandoned'
  return ordered.length >= 2 ? 'playing' : 'abandoned'
}

/** 按 runId 过滤 + 按 turnId 归并 calls / turn / events。 */
export function buildRunJournal(input: BuildRunJournalInput): RunJournal {
  const runId = asText(input.runId)
  const belongs = (record: { runId?: string }) => !record.runId || record.runId === runId

  const turns = (input.turns ?? []).filter(belongs)
  const calls = (input.calls ?? []).filter(belongs)
  const events = (input.events ?? []).filter(belongs)

  const turnMap = new Map<string, JournalTurn>()
  for (const turn of [...turns].sort((a, b) => timeOf(a.ts) - timeOf(b.ts))) {
    const id = asText(turn.turnId)
    if (id) turnMap.set(id, turn)
  }

  const stepMap = new Map<string, JournalStep>()
  for (const turn of turnMap.values()) {
    stepMap.set(turn.turnId, {
      turnId: turn.turnId,
      turnNumber: Number.isFinite(turn.turnNumber) ? turn.turnNumber : null,
      stepType: turn.stepType,
      turn,
      calls: [],
      events: [],
      startedAt: turn.ts ?? '',
      durationMs: 0,
    })
  }

  const unattributedCalls: JournalCall[] = []
  for (const call of calls) {
    const turnId = asText(call.turnId)
    const step = turnId ? stepMap.get(turnId) : undefined
    if (!step) {
      unattributedCalls.push(call)
      continue
    }
    step.calls.push(call)
  }

  const globalEvents: JournalEvent[] = []
  for (const event of events) {
    const turnId = asText(event.turnId)
    const step = turnId ? stepMap.get(turnId) : undefined
    if (!step) {
      globalEvents.push(event)
      continue
    }
    step.events.push(event)
  }

  for (const step of stepMap.values()) {
    step.calls.sort((a, b) => timeOf(a.startedAt) - timeOf(b.startedAt))
    step.events.sort((a, b) => timeOf(a.ts) - timeOf(b.ts))
    step.stepType = inferStepType(step.turn, step.calls)
    step.durationMs = stepDuration(step.calls)
    step.startedAt = asText(step.turn?.ts) || asText(step.calls[0]?.startedAt) || asText(step.events[0]?.ts)
  }

  const steps = [...stepMap.values()].sort(compareSteps)
  const orderedTurns = [...turnMap.values()].sort((a, b) => {
    if (a.turnNumber !== b.turnNumber) return a.turnNumber - b.turnNumber
    return timeOf(a.ts) - timeOf(b.ts)
  })
  const orderedCalls = [...calls].sort((a, b) => timeOf(a.startedAt) - timeOf(b.startedAt))
  const orderedEvents = [...events].sort((a, b) => timeOf(a.ts) - timeOf(b.ts))
  const timestamps = [
    ...orderedCalls.map((call) => asText(call.startedAt)),
    ...orderedTurns.map((turn) => asText(turn.ts)),
    ...orderedEvents.map((event) => asText(event.ts)),
  ].filter(Boolean).sort()

  return {
    runId,
    manifest: input.manifest && (!input.manifest.runId || input.manifest.runId === runId) ? input.manifest : null,
    status: resolveRunStatus(orderedTurns),
    steps,
    unattributedCalls,
    globalEvents,
    calls: orderedCalls,
    turns: orderedTurns,
    events: orderedEvents,
    startTs: timestamps[0] ?? '',
    endTs: timestamps[timestamps.length - 1] ?? '',
    totalDurationMs: orderedCalls.reduce((sum, call) => sum + safeDuration(call.durationMs), 0),
  }
}

/** 因果时间线：每一步一行，turnId 唯一；变化全部来自 stateDiff。 */
export function toHumanTimeline(run: RunJournal): TimelineRow[] {
  return run.steps.map((step) => {
    const meta = STEP_META[step.stepType] ?? STEP_META.unknown
    const action = asText(step.turn?.action) || '—'
    const bodySummary = summarizeBody(step.turn?.body ?? '')
    const changes = buildChangeCapsules(step.turn?.stateDiff ?? [])
    const eventLabels = step.events.map((event) => asText(event.label) || event.kind).filter(Boolean)
    const label = stepLabel(step.stepType, step.turnNumber)
    const parts = [
      meta.icon + ' ' + label,
      'turnId=' + step.turnId,
      '行动:' + action,
      '正文:' + bodySummary,
    ]
    if (changes.length) parts.push('变化:' + changes.join('、'))
    if (eventLabels.length) parts.push('事件:' + eventLabels.join('、'))
    parts.push('调用 ' + step.calls.length + ' 次 / ' + formatDuration(step.durationMs))
    return {
      turnId: step.turnId,
      stepType: step.stepType,
      icon: meta.icon,
      label,
      action,
      bodySummary,
      changes,
      callCount: step.calls.length,
      durationMs: step.durationMs,
      line: parts.join(' · '),
    }
  })
}

/** KPI：总耗时、峰值步骤、调用数、token/缓存、重试数、环境指纹。 */
export function summarizeRun(run: RunJournal): RunKpi {
  let promptTokens = 0
  let completionTokens = 0
  let cachedTokens = 0
  let totalTokens = 0
  let failedCallCount = 0
  let retryCount = 0
  let tokenRecorded = false
  // 同一回合（turnId）同一阶段的主调用出现第二次及以后 = 重试（失败后重试 / 重新生成）
  const primarySeen = new Set<string>()

  for (const call of run.calls) {
    const usage = call.tokenUsage
    const prompt = safeDuration(Number(usage?.promptTokens ?? 0))
    const completion = safeDuration(Number(usage?.completionTokens ?? 0))
    const cached = safeDuration(Number(usage?.cachedTokens ?? 0))
    promptTokens += prompt
    completionTokens += completion
    cachedTokens += cached
    totalTokens += safeDuration(Number(usage?.totalTokens ?? prompt + completion))
    if (prompt + completion > 0) tokenRecorded = true
    if (call.ok === false) failedCallCount++
    // 以前只看 attempt>1，而调用层永远写 attempt=1，重试数恒为 0。现在三种情况都算一次重试：
    // attempt>1（旧记录 / 外部导入）、格式修复 / 工具补调、同一回合同一阶段的主调用再次出现
    const kind = call.kind ?? 'primary'
    const key = call.turnId + '|' + call.stage
    const repeatedPrimary = kind === 'primary' && primarySeen.has(key)
    if (kind === 'primary') primarySeen.add(key)
    if ((call.attempt ?? 1) > 1 || kind !== 'primary' || repeatedPrimary) retryCount++
  }

  let peakStep: RunKpi['peakStep'] = null
  for (const step of run.steps) {
    if (!peakStep || step.durationMs > peakStep.durationMs) {
      peakStep = {
        turnId: step.turnId,
        label: stepLabel(step.stepType, step.turnNumber),
        durationMs: step.durationMs,
      }
    }
  }

  const firstCall = run.calls[0]
  const model = asText(run.manifest?.model) || asText(firstCall?.model)
  return {
    status: run.status,
    badge: getStatusBadge(run.status),
    totalDurationMs: run.totalDurationMs,
    peakStep,
    callCount: run.calls.length,
    failedCallCount,
    retryCount,
    tokenUsage: {
      promptTokens,
      completionTokens,
      cachedTokens,
      totalTokens,
      cacheHitRate: promptTokens > 0 ? cachedTokens / promptTokens : 0,
      recorded: tokenRecorded,
    },
    model,
    provider: asText(run.manifest?.provider),
    promptHash: asText(run.manifest?.promptHash),
    schemaHash: asText(run.manifest?.schemaHash),
    topologyHash: asText(run.manifest?.topologyHash),
    turnCount: run.turns.length,
    stepCount: run.steps.length,
  }
}

function normalizeMultiline(text: string): string {
  return String(text ?? '')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
}

function roleLabel(role: string): string {
  const key = asText(role).toLowerCase()
  if (key === 'system') return 'System'
  if (key === 'user') return 'User'
  if (key === 'assistant') return 'Assistant'
  if (key === 'tool') return 'Tool'
  return asText(role) || 'Message'
}

function indentBlock(text: string): string {
  return normalizeMultiline(text)
    .split('\n')
    .map((line) => (line ? '  ' + line : ''))
    .join('\n')
}

function formatToolValue(value: unknown): string {
  if (typeof value === 'string') return normalizeMultiline(value).replace(/\n/g, ' ⏎ ')
  if (value === null || value === undefined) return '∅'
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

/** 调用元信息：模型 / prompt / 参数。这些不是发给模型的正文消息，UI 不应放进「发送内容」。 */
export function formatCallMetadataForDisplay(call: JournalCall): string {
  const lines = ['【调用】' + (asText(call.stage) || 'unknown') + ' · ' + (asText(call.promptId) || '—') + ' · ' + (asText(call.model) || '—')]
  const params = call.request?.params
  if (params && Object.keys(params).length > 0) lines.push('【参数】' + JSON.stringify(params))
  return lines.join('\n')
}

/** 只渲染真正发给模型的消息；不含调用模型/参数/工具 Schema。 */
export function formatRequestForDisplay(call: JournalCall): string {
  const lines: string[] = []
  const messages = call.request?.messages ?? []
  if (messages.length === 0) return '【请求】(无消息)'
  for (const message of messages) {
    lines.push('')
    lines.push('【' + roleLabel(message.role) + (message.name ? ' · ' + message.name : '') + '】')
    const content = message.content
    if (typeof content === 'string') {
      lines.push(indentBlock(content))
    } else if (content === null) {
      lines.push('  (空)')
    } else {
      // 非字符串消息只在这里做原始 JSON fallback，不污染正常正文气泡
      lines.push(indentBlock(JSON.stringify(content, null, 2)))
    }
  }
  return lines.join('\n').trimStart()
}

/** 只取模型思考；UI 放在回复正文之前。 */
export function formatReasoningForDisplay(call: JournalCall): string {
  const reasoning = call.response?.reasoning
  return typeof reasoning === 'string' ? reasoning : ''
}

/** 只取模型回复正文。 */
export function formatOutputForDisplay(call: JournalCall): string {
  const content = call.response?.content
  return typeof content === 'string' ? content : ''
}

/** 只取工具调用；与回复正文分开成独立条目。 */
export function formatToolCallsForDisplay(call: JournalCall): string {
  const toolCalls = call.response?.toolCalls ?? []
  if (toolCalls.length === 0) return ''
  const lines: string[] = []
  for (const tool of toolCalls) {
    lines.push('▸ ' + (asText(tool.name) || 'unknown'))
    for (const [key, value] of Object.entries(tool.args ?? {})) {
      lines.push('  ' + key + ': ' + formatToolValue(value))
    }
  }
  return lines.join('\n')
}

/** 模型回复结果：失败原因、思考、正文、工具调用；思考在正文之前。 */
export function formatResponseForDisplay(call: JournalCall): string {
  const lines: string[] = ['【结果】' + (call.ok ? '成功' : '失败') + ' · ' + formatDuration(call.durationMs)]
  if (!call.ok) {
    lines.push('')
    lines.push('【失败原因】')
    lines.push(indentBlock(asText(call.response?.error) || '未记录错误详情'))
  }
  const reasoning = formatReasoningForDisplay(call)
  if (reasoning.trim()) {
    lines.push('')
    lines.push('【思考】')
    lines.push(indentBlock(reasoning))
  }
  const responseText = formatOutputForDisplay(call)
  if (responseText.trim()) {
    lines.push('')
    lines.push('【回复正文】')
    lines.push(indentBlock(responseText))
  }
  const toolCalls = formatToolCallsForDisplay(call)
  if (toolCalls.trim()) {
    lines.push('')
    lines.push('【工具调用】')
    lines.push(indentBlock(toolCalls))
  }
  return lines.join('\n')
}

/** 兼容导出/旧调用：调用元信息 + 请求 + 回复合在一起。 */
export function formatCallForDisplay(call: JournalCall): string {
  return [formatCallMetadataForDisplay(call), '', formatRequestForDisplay(call), '', formatResponseForDisplay(call)].join('\n')
}

function markdownCell(value: unknown): string {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
}

/** 导出：JSON 保留完整 RunJournal；markdown 是人话复盘，不出现 JSON 墙。 */
export function exportRunJournal(run: RunJournal, format: 'json' | 'markdown' = 'json'): string {
  if (format === 'json') return JSON.stringify(run, null, 2)

  const kpi = summarizeRun(run)
  const lines: string[] = []
  lines.push('# Run 复盘 · ' + (run.runId || '未标记 Run'))
  lines.push('')
  lines.push('- 状态：' + kpi.badge.icon + ' ' + kpi.badge.label)
  lines.push('- 案件：' + markdownCell(run.manifest?.caseInstanceId || '未记录'))
  lines.push('- 分支：' + markdownCell(run.manifest?.branchId || '未记录'))
  lines.push('- 模型：' + markdownCell(kpi.model || '未记录'))
  lines.push('')
  lines.push('## KPI')
  lines.push('')
  lines.push('| 指标 | 值 |')
  lines.push('| --- | --- |')
  lines.push('| 总耗时 | ' + formatDuration(kpi.totalDurationMs) + ' |')
  lines.push('| 峰值步骤 | ' + (kpi.peakStep ? kpi.peakStep.label + ' / ' + formatDuration(kpi.peakStep.durationMs) : '—') + ' |')
  lines.push('| 调用数 | ' + kpi.callCount + '（失败 ' + kpi.failedCallCount + '，重试 ' + kpi.retryCount + '） |')
  lines.push(kpi.tokenUsage.recorded === false
    ? '| Token | 未统计（服务商没有返回用量，或是旧版本的记录） |'
    : '| Token | 输入 ' + kpi.tokenUsage.promptTokens + ' / 输出 ' + kpi.tokenUsage.completionTokens + ' / 缓存 ' + kpi.tokenUsage.cachedTokens + '（命中率 ' + (kpi.tokenUsage.cacheHitRate * 100).toFixed(1) + '%） |')
  lines.push('| 环境指纹 | 模型 ' + markdownCell(kpi.model || '—') + ' · prompt ' + markdownCell(kpi.promptHash || '—') + ' · schema ' + markdownCell(kpi.schemaHash || '—') + ' · 拓扑 ' + markdownCell(kpi.topologyHash || '—') + ' |')
  lines.push('')
  lines.push('## 因果时间线')
  lines.push('')
  for (const row of toHumanTimeline(run)) lines.push('- ' + row.line)
  lines.push('')
  lines.push('## 状态变化')
  lines.push('')
  const diffRows: string[] = []
  for (const step of run.steps) {
    const capsules = buildChangeCapsules(step.turn?.stateDiff ?? [])
    if (capsules.length) diffRows.push('- ' + step.turnId + '：' + capsules.join('、'))
  }
  lines.push(diffRows.length ? diffRows.join('\n') : '- 无结构化变化')
  lines.push('')
  lines.push('## 调用明细')
  lines.push('')
  for (const step of run.steps) {
    if (step.calls.length === 0) continue
    lines.push('### ' + stepLabel(step.stepType, step.turnNumber) + ' · ' + step.turnId)
    lines.push('')
    for (const call of step.calls) {
      lines.push('~~~text')
      lines.push(formatCallForDisplay(call))
      lines.push('~~~')
      lines.push('')
    }
  }
  if (run.unattributedCalls.length > 0) {
    lines.push('### 未归因调用')
    lines.push('')
    for (const call of run.unattributedCalls) {
      lines.push('~~~text')
      lines.push(formatCallForDisplay(call))
      lines.push('~~~')
      lines.push('')
    }
  }
  if (run.globalEvents.length > 0) {
    lines.push('## 非 LLM 事件')
    lines.push('')
    for (const event of run.globalEvents) lines.push('- ' + event.kind + (event.label ? '：' + event.label : ''))
  }

  return lines.join('\n')
}

/** 0 回合废局与 1 回合未入局试跑默认隐藏；已完成的一回合结局保留。 */
export function isPlayableRun(run: RunJournal): boolean {
  if (run.turns.length === 0) return false
  if (run.turns.length >= 2) return true
  // 1 回合只有在真正产生结局时才保留；1 回合仍 playing 属于试跑
  return run.status === 'win'
    || run.status === 'lose_wrong_target'
    || run.status === 'lose_insufficient'
    || run.status === 'social_fail'
}

export function filterPlayableRuns(runs: readonly RunJournal[]): RunJournal[] {
  return runs.filter(isPlayableRun)
}
