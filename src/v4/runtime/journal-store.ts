/**
 * V4 运行记录持久化：按 caseInstanceId + runId 保存 JournalCall/Turn/Event。
 *
 * 为什么独立于 CaseStore：
 * - journal 含 system prompt/正文，体积远大于 checkpoint；
 * - 只用于「复盘」，丢了可以回退 transcript，不应阻塞案件存档；
 * - 单独 key 可限制体积，写失败不影响游戏。
 */

import type { JournalCall, JournalEvent, JournalTurn } from '../governance/journal'

export const V4_JOURNAL_STORAGE_KEY = 'mystery-v4-journals-v1'
export const V4_JOURNAL_MAX_RUNS = 8
const MAX_CALLS = 160
const MAX_TURNS = 100
const MAX_EVENTS = 100
const MAX_TEXT = 6000

export interface JournalBundle {
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
}

export interface StoredRunJournal {
  version: 1
  caseInstanceId: string
  runId: string
  savedAt: string
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
}

export type V4JournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

interface JournalDatabase {
  version: 1
  runs: Record<string, StoredRunJournal>
}

function defaultStorage(): V4JournalStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function journalKey(caseInstanceId: string, runId: string): string {
  return caseInstanceId + ':' + runId
}

function text(value: unknown, limit = MAX_TEXT): string {
  const raw = typeof value === 'string' ? value : String(value ?? '')
  return raw.length > limit ? raw.slice(0, limit) + '…[truncated]' : raw
}

function trimCall(call: JournalCall): JournalCall {
  return {
    ...call,
    request: call.request
      ? {
          messages: call.request.messages.map((message) => ({ ...message, content: text(message.content) })),
          params: call.request.params ? { ...call.request.params } : undefined,
        }
      : undefined,
    response: call.response
      ? {
          content: call.response.content == null ? null : text(call.response.content),
          reasoning: call.response.reasoning == null ? null : text(call.response.reasoning),
          toolCalls: call.response.toolCalls?.map((tool) => ({ ...tool, args: tool.args ?? {} })),
          error: call.response.error == null ? undefined : text(call.response.error),
        }
      : undefined,
  }
}

function trimTurn(turn: JournalTurn): JournalTurn {
  return {
    ...turn,
    body: text(turn.body),
    // stateBefore/After 含整份蓝图，run log 只用 stateDiff；持久化时剥掉，避免体积翻倍。
    stateBefore: null,
    stateAfter: null,
    stateDiff: (turn.stateDiff ?? []).slice(0, 200),
  }
}

export function trimJournal(bundle: JournalBundle): JournalBundle {
  return {
    calls: (bundle.calls ?? []).slice(-MAX_CALLS).map(trimCall),
    turns: (bundle.turns ?? []).slice(-MAX_TURNS).map(trimTurn),
    events: (bundle.events ?? []).slice(-MAX_EVENTS).map((event) => ({
      ...event,
      label: event.label == null ? undefined : text(event.label, 500),
      detail: event.detail ? JSON.parse(JSON.stringify(event.detail)) : undefined,
    })),
  }
}

function readDb(storage: V4JournalStorage): JournalDatabase {
  try {
    const raw = storage.getItem(V4_JOURNAL_STORAGE_KEY)
    if (!raw) return { version: 1, runs: {} }
    const parsed = JSON.parse(raw) as Partial<JournalDatabase>
    if (!parsed || parsed.version !== 1 || !parsed.runs || typeof parsed.runs !== 'object') return { version: 1, runs: {} }
    const runs: Record<string, StoredRunJournal> = {}
    for (const [key, value] of Object.entries(parsed.runs)) {
      if (!value || typeof value !== 'object') continue
      const item = value as StoredRunJournal
      if (typeof item.caseInstanceId !== 'string' || typeof item.runId !== 'string' || !Array.isArray(item.calls) || !Array.isArray(item.turns) || !Array.isArray(item.events)) continue
      runs[key] = item
    }
    return { version: 1, runs }
  } catch {
    return { version: 1, runs: {} }
  }
}

export function saveV4Journal(
  bundle: JournalBundle,
  caseInstanceId: string,
  runId: string,
  options: { storage?: V4JournalStorage | null; now?: () => Date } = {},
): boolean {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  if (!storage || !caseInstanceId || !runId) return false
  const key = journalKey(caseInstanceId, runId)
  const db = readDb(storage)
  const trimmed = trimJournal(bundle)
  db.runs[key] = {
    version: 1,
    caseInstanceId,
    runId,
    savedAt: (options.now ?? (() => new Date()))().toISOString(),
    ...trimmed,
  }
  // 只保留最近 N 个 run。按对象插入顺序淘汰（同一毫秒保存多个 run 时 savedAt 会打平）。
  const keys = Object.keys(db.runs)
  while (keys.length > V4_JOURNAL_MAX_RUNS) {
    const oldest = keys.shift()
    if (oldest) delete db.runs[oldest]
  }
  try {
    storage.setItem(V4_JOURNAL_STORAGE_KEY, JSON.stringify(db))
    return true
  } catch {
    // 体积超限：降级为不含 request/response 的调用摘要再试一次
    try {
      db.runs[key] = {
        ...db.runs[key],
        calls: db.runs[key].calls.map((call) => ({ ...call, request: undefined, response: { content: text(call.response?.content, 1000) } })),
      }
      storage.setItem(V4_JOURNAL_STORAGE_KEY, JSON.stringify(db))
      return true
    } catch {
      return false
    }
  }
}

export function loadV4Journal(
  caseInstanceId: string,
  runId: string,
  options: { storage?: V4JournalStorage | null } = {},
): JournalBundle | null {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  if (!storage || !caseInstanceId || !runId) return null
  const db = readDb(storage)
  const item = db.runs[journalKey(caseInstanceId, runId)]
  if (!item) return null
  return { calls: item.calls, turns: item.turns, events: item.events }
}

export function clearV4Journal(
  caseInstanceId: string,
  runId: string,
  options: { storage?: V4JournalStorage | null } = {},
): void {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  if (!storage) return
  const db = readDb(storage)
  delete db.runs[journalKey(caseInstanceId, runId)]
  try {
    storage.setItem(V4_JOURNAL_STORAGE_KEY, JSON.stringify(db))
  } catch {
    // ignore
  }
}
