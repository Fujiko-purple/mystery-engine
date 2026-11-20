/**
 * 运行记录持久化：按 caseInstanceId + runId 保存 JournalCall/Turn/Event。
 *
 * 存储分层：
 * - 测试/显式 storage：仍走注入的同步 storage（localStorage fake）；
 * - 浏览器默认：内存 cache + IndexedDB（mystery-journals-v2）；
 * - IndexedDB 不可用：回退 localStorage（mystery-journals-v1）。
 *
 * loadGameJournal 保持同步：app 启动时先 await initializeJournalStore()，
 * 把 IndexedDB 中的 run 读进内存 cache；controller 恢复存档时直接读 cache。
 */

import type { JournalCall, JournalEvent, JournalTurn } from '../governance/journal'
import { getBrowserStorage, type BrowserStorage } from './browser-storage'

/** localStorage 键：仅作 IndexedDB 不可用时的回退。 */
export const JOURNAL_STORAGE_KEY = 'mystery-journals-v1'
export const JOURNAL_DB_NAME = 'mystery-journals-v2'
export const JOURNAL_DB_VERSION = 1
const JOURNAL_DB_STORE = 'runs'

export const JOURNAL_MAX_RUNS = 8
const MAX_CALLS = 160
const MAX_TURNS = 100
const MAX_EVENTS = 100
/**
 * 单条消息的落盘上限：只用来挡住异常超长内容，正常请求要完整保存。
 *
 * 早期这里是 6000——正好把每个调用里 1.2 万字的 system 提示词截掉一半，
 * 而 system 恰恰是复盘时最想看的东西。实测一局完整记录约 0.6–1.8 MB（8 局上限约 10–14 MB），
 * IndexedDB 完全放得下，没有为了省空间牺牲完整性的必要。
 */
export const JOURNAL_MAX_TEXT = 40000
const MAX_TEXT = JOURNAL_MAX_TEXT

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

export type JournalStorage = BrowserStorage

interface StoredRunRecord extends StoredRunJournal {
  key: string
}

interface JournalDatabase {
  version: 1
  runs: Record<string, StoredRunJournal>
}

let cache: JournalDatabase | null = null
let writeChain: Promise<void> = Promise.resolve()
let storageError: string | null = null

/** 文件后端：caseInstanceId → saves/cases 下的目录名（由 case-store 启动时注册）。 */
const caseFolders = new Map<string, string>()
let fileMirror: ((record: StoredRunJournal, folder: string) => void) | null = null

/** 注册「案件 → 目录」映射，运行记录才知道该镜像到哪个文件夹。 */
export function setJournalCaseFolders(folders: Map<string, string>): void {
  caseFolders.clear()
  for (const [caseId, folder] of folders) caseFolders.set(caseId, folder)
}

/** 注册文件镜像（写 saves/cases/<案件>/journals/<runId>.json）；传 null 关闭。 */
export function setJournalFileMirror(mirror: ((record: StoredRunJournal, folder: string) => void) | null): void {
  fileMirror = mirror
}

/** 文件后端生效时，运行记录只写文件，不重复写浏览器存储。 */
function fileBackendActive(): boolean {
  return fileMirror !== null
}

/** 导出当前内存里的全部运行记录（首次启用文件后端时搬家用）。 */
export function exportJournalRecords(): StoredRunJournal[] {
  return Object.values(cache?.runs ?? {})
}

/** 用文件里的运行记录替换内存 cache（启动时在 case-store 初始化之后调用）。 */
export function hydrateJournalRecords(records: readonly StoredRunJournal[]): number {
  const db: JournalDatabase = { version: 1, runs: {} }
  for (const record of records) {
    if (!record || typeof record.caseInstanceId !== 'string' || typeof record.runId !== 'string') continue
    if (!Array.isArray(record.calls) || !Array.isArray(record.turns) || !Array.isArray(record.events)) continue
    db.runs[journalKey(record.caseInstanceId, record.runId)] = record
  }
  const count = Object.keys(db.runs).length
  if (count > 0) {
    cache = db
    storageError = null
  }
  return count
}

function defaultStorage(): JournalStorage | null {
  return getBrowserStorage()
}

function defaultIndexedDb(): IDBFactory | null {
  try {
    return typeof indexedDB !== 'undefined' ? indexedDB : null
  } catch {
    return null
  }
}

export function journalKey(caseInstanceId: string, runId: string): string {
  return caseInstanceId + ':' + runId
}

export function getJournalStorageError(): string | null {
  return storageError
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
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

function readDb(storage: JournalStorage | null): JournalDatabase {
  if (!storage) return { version: 1, runs: {} }
  try {
    const raw = storage.getItem(JOURNAL_STORAGE_KEY)
    if (!raw) return { version: 1, runs: {} }
    const parsed = JSON.parse(raw) as Partial<JournalDatabase>
    if (!parsed || parsed.version !== 1 || !parsed.runs || typeof parsed.runs !== 'object') {
      return { version: 1, runs: {} }
    }
    const runs: Record<string, StoredRunJournal> = {}
    for (const [key, value] of Object.entries(parsed.runs)) {
      if (!value || typeof value !== 'object') continue
      const item = value as StoredRunJournal
      if (
        typeof item.caseInstanceId !== 'string' ||
        typeof item.runId !== 'string' ||
        !Array.isArray(item.calls) ||
        !Array.isArray(item.turns) ||
        !Array.isArray(item.events)
      ) continue
      runs[key] = item
    }
    return { version: 1, runs }
  } catch {
    return { version: 1, runs: {} }
  }
}

function pruneRuns(db: JournalDatabase): string[] {
  const keys = Object.keys(db.runs)
  const removed: string[] = []
  while (keys.length > JOURNAL_MAX_RUNS) {
    const oldest = keys.shift()
    if (!oldest) break
    delete db.runs[oldest]
    removed.push(oldest)
  }
  return removed
}

function persistLocalDb(storage: JournalStorage, db: JournalDatabase, key: string): boolean {
  const payload = JSON.stringify(db)
  try {
    storage.setItem(JOURNAL_STORAGE_KEY, payload)
    return true
  } catch {
    // 体积超限：降级为不含 request/response 的调用摘要再试一次
    const run = db.runs[key]
    if (!run) return false
    db.runs[key] = {
      ...run,
      calls: run.calls.map((call) => ({
        ...call,
        request: undefined,
        response: { content: text(call.response?.content, 1000) },
      })),
    }
    try {
      storage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(db))
      return true
    } catch {
      return false
    }
  }
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(JOURNAL_DB_NAME, JOURNAL_DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(JOURNAL_DB_STORE)) {
        db.createObjectStore(JOURNAL_DB_STORE, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB 打开失败'))
  })
}

function idbGetAll(factory: IDBFactory): Promise<StoredRunRecord[]> {
  return new Promise((resolve, reject) => {
    void openDb(factory).then((db) => {
      const tx = db.transaction(JOURNAL_DB_STORE, 'readonly')
      const request = tx.objectStore(JOURNAL_DB_STORE).getAll()
      request.onsuccess = () => {
        const rows = Array.isArray(request.result) ? request.result as StoredRunRecord[] : []
        tx.oncomplete = () => {
          db.close()
          resolve(rows)
        }
      }
      request.onerror = () => {
        db.close()
        reject(request.error ?? new Error('IndexedDB 读取失败'))
      }
    }).catch(reject)
  })
}

function idbApply(factory: IDBFactory, puts: StoredRunRecord[], deletes: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    void openDb(factory).then((db) => {
      const tx = db.transaction(JOURNAL_DB_STORE, 'readwrite')
      const store = tx.objectStore(JOURNAL_DB_STORE)
      for (const item of puts) store.put(item)
      for (const key of deletes) store.delete(key)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        reject(tx.error ?? new Error('IndexedDB 写入失败'))
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error ?? new Error('IndexedDB 写入中止'))
      }
    }).catch(reject)
  })
}

/**
 * app 启动时调用：把 IndexedDB 中的 run 读进同步 cache。
 * 成功后清理旧 localStorage journal（只清 journal，不动案件存档）。
 * IndexedDB 不可用时回退读取旧 localStorage。
 */
export async function initializeJournalStore(options: {
  storage?: JournalStorage | null
  indexedDB?: IDBFactory | null
  clearLegacyStorage?: boolean
} = {}): Promise<void> {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const factory = options.indexedDB === undefined ? defaultIndexedDb() : options.indexedDB
  if (!factory) {
    cache = readDb(storage)
    return
  }
  try {
    const rows = await idbGetAll(factory)
    const db: JournalDatabase = { version: 1, runs: {} }
    for (const row of rows) {
      if (!row || typeof row.key !== 'string') continue
      const { key, ...run } = row
      if (typeof run.caseInstanceId !== 'string' || typeof run.runId !== 'string') continue
      db.runs[key] = run
    }
    cache = db
    storageError = null
    if (options.clearLegacyStorage !== false) {
      try {
        storage?.removeItem(JOURNAL_STORAGE_KEY)
      } catch {
        // 清理旧 key 失败不影响新存储
      }
    }
  } catch (error) {
    cache = readDb(storage)
    storageError = 'IndexedDB 读取失败，已回退 localStorage：' + messageOf(error)
    console.warn('[journals] ' + storageError)
  }
}

export function saveGameJournal(
  bundle: JournalBundle,
  caseInstanceId: string,
  runId: string,
  options: { storage?: JournalStorage | null; now?: () => Date } = {},
): boolean {
  if (!caseInstanceId || !runId) return false
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const trimmed = trimJournal(bundle)
  const key = journalKey(caseInstanceId, runId)
  const record: StoredRunJournal = {
    version: 1,
    caseInstanceId,
    runId,
    savedAt: (options.now ?? (() => new Date()))().toISOString(),
    ...trimmed,
  }

  // 测试/显式注入 storage：保持原同步行为
  if (options.storage !== undefined) {
    if (!storage) return false
    const db = readDb(storage)
    db.runs[key] = record
    pruneRuns(db)
    return persistLocalDb(storage, db, key)
  }

  const db = cache ?? readDb(storage)
  db.runs[key] = record
  const removed = pruneRuns(db)
  cache = db
  // 文件镜像：fire-and-forget，失败不影响内存
  const folder = caseFolders.get(caseInstanceId)
  if (fileMirror && folder) {
    try { fileMirror(record, folder) } catch { /* 镜像失败不影响主流程 */ }
    // 文件是权威存储：不再重复写 IndexedDB，省一次 1–2 MB 的写入
    if (fileBackendActive()) return true
  }

  const factory = defaultIndexedDb()
  if (!factory) {
    return storage ? persistLocalDb(storage, db, key) : false
  }

  writeChain = writeChain
    .then(() => idbApply(factory, [{ ...record, key }], removed))
    .then(() => {
      storageError = null
    })
    .catch((error) => {
      storageError = 'IndexedDB 写入失败：' + messageOf(error)
      console.warn('[journals] ' + storageError)
    })
  return true
}

export function loadGameJournal(
  caseInstanceId: string,
  runId: string,
  options: { storage?: JournalStorage | null } = {},
): JournalBundle | null {
  const key = journalKey(caseInstanceId, runId)
  if (options.storage !== undefined) {
    const item = readDb(options.storage).runs[key]
    return item ? { calls: item.calls, turns: item.turns, events: item.events } : null
  }
  const db = cache ?? readDb(defaultStorage())
  const item = db.runs[key]
  return item ? { calls: item.calls, turns: item.turns, events: item.events } : null
}

export function clearGameJournal(
  caseInstanceId: string,
  runId: string,
  options: { storage?: JournalStorage | null } = {},
): void {
  const key = journalKey(caseInstanceId, runId)
  if (options.storage !== undefined) {
    const storage = options.storage
    if (!storage) return
    const db = readDb(storage)
    delete db.runs[key]
    persistLocalDb(storage, db, key)
    return
  }
  const db = cache ?? readDb(defaultStorage())
  delete db.runs[key]
  cache = db
  const factory = defaultIndexedDb()
  if (factory) {
    writeChain = writeChain
      .then(() => idbApply(factory, [], [key]))
      .catch((error) => {
        storageError = 'IndexedDB 清理失败：' + messageOf(error)
      })
  } else {
    const storage = defaultStorage()
    if (storage) persistLocalDb(storage, db, key)
  }
}
