/**
 * Trace / Run 的纯逻辑：完整 state diff、Run 聚合、搜索、导出。
 *
 * 约定：
 * - Turn 记录保存完整 stateBefore / stateAfter 快照；
 * - stateDiff 是逐路径差异（数组按下标），能直接展示「哪个字段从什么变成什么」；
 * - Run = 同一 runId 下的全部调用与回合，导出时保持完整原始数据，不做截断。
 */

import type { GameState } from '../engine/types'

export interface TraceToolSchemaVersion {
  name: string
  version: number | null
}

export interface TraceCall {
  ts?: string
  runId?: string | null
  turn?: number | null
  /** 本轮/本操作唯一 id(避免推理与行动同回合号串台) */
  turnId?: string | null
  stage?: string
  promptId?: string | null
  promptVersion?: number | null
  model?: string
  durationMs?: number
  ok?: boolean
  tools?: string[]
  toolSchemaVersions?: TraceToolSchemaVersion[]
  params?: { temperature?: number | null; maxTokens?: number | null }
  request?: { messages?: unknown[] }
  response?: { content?: string | null; reasoning?: string | null; toolCalls?: unknown[] }
}

export interface StateDiffEntry {
  /** 状态根内的路径，如 clues[2].text / mindPalace.mode */
  path: string
  kind: 'added' | 'removed' | 'changed'
  before?: unknown
  after?: unknown
}

export interface TraceTurn {
  ts?: string
  runId?: string
  turn?: number
  /** 本轮/本操作唯一 id */
  turnId?: string
  phase?: string
  action?: string
  options?: string[]
  caseName?: string
  sceneName?: string
  difficulty?: string
  apBefore?: number
  apAfter?: number
  cluesBefore?: number
  cluesAfter?: number
  suspicionsBefore?: number
  suspicionsAfter?: number
  model?: string
  ending?: string | null
  tools?: string[]
  /** Phase 1:JudgmentEngine 终局判定明细(targetMatched/conclusionMatched/missingEvidenceIds) */
  judgment?: import('../engine/types').JudgmentRecord | null
  /** Phase 1:本回合结束时的已发现证据 ID 快照 */
  evidenceDiscovered?: string[]
  stateBefore?: GameState | null
  stateAfter?: GameState | null
  stateDiff?: StateDiffEntry[]
}

export type RunStatus = 'win' | 'lose' | 'social-fail' | 'playing' | 'abandoned'

export interface TraceFlowEvent {
  ts?: string
  runId?: string
  turnId?: string
  turn?: number
  stage: string
  status: string
  caseName?: string
  sceneName?: string
  detail?: Record<string, unknown>
}

export interface RunSummary {
  runId: string
  calls: TraceCall[]
  turns: TraceTurn[]
  events: TraceFlowEvent[]
  startTs: string
  endTs: string
  caseName: string
  sceneName: string
  difficulty: string
  models: string[]
  stages: string[]
  totalDurationMs: number
  /** 对局状态:胜/败/社交失败/进行中/未形成有效对局 */
  status: RunStatus
}

export interface RunExport {
  schemaVersion: 1
  exportedAt: string
  run: RunSummary
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** 深拷贝状态，避免回合结束后引用被后续 mutation 改变 */
export function cloneGameState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState
}

function childPath(path: string, key: string): string {
  return path ? `${path}.${key}` : key
}

function diffValue(before: unknown, after: unknown, path: string, out: StateDiffEntry[]): void {
  if (Object.is(before, after)) return

  if (Array.isArray(before) && Array.isArray(after)) {
    const max = Math.max(before.length, after.length)
    for (let i = 0; i < max; i++) {
      const itemPath = `${path}[${i}]`
      if (i >= before.length) out.push({ path: itemPath, kind: 'added', after: after[i] })
      else if (i >= after.length) out.push({ path: itemPath, kind: 'removed', before: before[i] })
      else diffValue(before[i], after[i], itemPath, out)
    }
    return
  }

  if (isRecord(before) && isRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    for (const key of keys) {
      const hasBefore = Object.prototype.hasOwnProperty.call(before, key)
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key)
      const p = childPath(path, key)
      if (!hasBefore) out.push({ path: p, kind: 'added', after: after[key] })
      else if (!hasAfter) out.push({ path: p, kind: 'removed', before: before[key] })
      else diffValue(before[key], after[key], p, out)
    }
    return
  }

  out.push({ path: path || '$', kind: 'changed', before, after })
}

/** 完整状态 diff：逐字段/逐数组元素，不做「数值摘要」 */
export function diffGameState(before: GameState | null | undefined, after: GameState | null | undefined): StateDiffEntry[] {
  const out: StateDiffEntry[] = []
  if (!before && !after) return out
  if (!before) return [{ path: '$', kind: 'added', after }]
  if (!after) return [{ path: '$', kind: 'removed', before }]
  diffValue(before, after, '', out)
  return out
}

function runKey(call: TraceCall | TraceTurn): string {
  return String(call.runId ?? '').trim() || '未标记 Run'
}

function timeOf(value: { ts?: string }): number {
  const t = Date.parse(String(value.ts ?? ''))
  return Number.isFinite(t) ? t : 0
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))]
}

/** 把调用记录与回合记录按 runId 聚合成 Run；两个来源各自独立，允许某边缺失 */
export function buildRuns(calls: TraceCall[], turns: TraceTurn[], flow: TraceFlowEvent[] = []): RunSummary[] {
  const map = new Map<string, { calls: TraceCall[]; turns: TraceTurn[]; events: TraceFlowEvent[] }>()
  for (const call of calls) {
    const key = runKey(call)
    const bucket = map.get(key) ?? { calls: [], turns: [], events: [] }
    bucket.calls.push(call)
    map.set(key, bucket)
  }
  for (const turn of turns) {
    const key = runKey(turn)
    const bucket = map.get(key) ?? { calls: [], turns: [], events: [] }
    bucket.turns.push(turn)
    map.set(key, bucket)
  }
  for (const event of flow) {
    const key = runKey(event as TraceCall)
    const bucket = map.get(key) ?? { calls: [], turns: [], events: [] }
    bucket.events.push(event)
    map.set(key, bucket)
  }
  const runs: RunSummary[] = []
  for (const [runId, bucket] of map) {
    bucket.calls.sort((a, b) => timeOf(a) - timeOf(b))
    bucket.turns.sort((a, b) => timeOf(a) - timeOf(b))
    bucket.events.sort((a, b) => timeOf(a) - timeOf(b))
    const all = [...bucket.calls, ...bucket.turns, ...bucket.events]
    const tsList = all.map((x) => String(x.ts ?? '')).filter(Boolean).sort()
    const lastTurn = bucket.turns[bucket.turns.length - 1]
    const result = lastTurn?.ending
    const status: RunStatus =
      result === 'win' || result === 'lose' || result === 'social-fail'
        ? result
        : bucket.turns.length > 1
          ? 'playing'
          : 'abandoned'
    runs.push({
      runId,
      calls: bucket.calls,
      turns: bucket.turns,
      events: bucket.events,
      startTs: tsList[0] ?? '',
      endTs: tsList[tsList.length - 1] ?? '',
      caseName: lastTurn?.caseName ?? bucket.events.find((event) => event.caseName)?.caseName ?? '',
      sceneName: lastTurn?.sceneName ?? bucket.events.find((event) => event.sceneName)?.sceneName ?? '',
      difficulty: lastTurn?.difficulty ?? '',
      models: unique(bucket.calls.map((c) => String(c.model ?? ''))),
      stages: unique([...bucket.calls.map((c) => String(c.stage ?? '')), ...bucket.events.map((event) => event.stage)].filter(Boolean)),
      totalDurationMs: bucket.calls.reduce((sum, c) => sum + (Number.isFinite(c.durationMs) ? Number(c.durationMs) : 0), 0),
      status,
    })
  }
  runs.sort((a, b) => (a.endTs < b.endTs ? 1 : -1))
  return runs
}

/** Run 搜索：覆盖 runId、案件、阶段、模型、行动以及完整 state diff 的 JSON */
export function searchRuns(runs: RunSummary[], query: string): RunSummary[] {
  const q = query.trim().toLowerCase()
  if (!q) return runs
  return runs.filter((run) => {
    const haystack = [
      run.runId,
      run.caseName,
      run.sceneName,
      run.difficulty,
      ...run.models,
      ...run.stages,
      ...run.turns.map((t) => `${t.action ?? ''} ${t.phase ?? ''} ${JSON.stringify(t.stateDiff ?? [])}`),
      ...run.calls.map((c) => `${c.promptId ?? ''} ${c.stage ?? ''} ${c.model ?? ''} ${c.response?.content ?? ''}`),
    ]
      .join('\n')
      .toLowerCase()
    return haystack.includes(q)
  })
}

/** 生成可下载的完整 Run 数据（含每个 Turn 的 stateBefore/stateAfter/stateDiff） */
export function createRunExport(run: RunSummary, exportedAt = new Date().toISOString()): RunExport {
  return {
    schemaVersion: 1,
    exportedAt,
    run: {
      ...run,
      calls: run.calls.map((c) => ({ ...c })),
      turns: run.turns.map((t) => ({ ...t })),
    },
  }
}

/** 导出文件名：安全、带日期，避免浏览器下载覆盖 */
export function runExportFilename(run: RunSummary): string {
  const base = (run.caseName || run.runId || 'run').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'run'
  return `mystery-run-${base}-${run.runId.replace(/[^a-z0-9-]/gi, '').slice(0, 16) || 'unknown'}.json`
}
