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
let fileRemover: ((record: { caseInstanceId: string; runId: string }, folder: string) => void) | null = null
/**
 * 启动时「列出来了但没读出来」的运行记录文件（<目录>/journals/<runId>.json）。
 * 内存里没有它们 ≠ 它们是空的：这些 run 再写盘会把磁盘上的完整记录覆盖成只剩新调用，所以一律不写。
 */
const unreadableFiles = new Set<string>()
/** 目录级列表失败用结尾的 / 表示：该目录下所有运行记录都不得被内存镜像覆盖。 */
function isUnreadableJournalPath(path: string): boolean {
  if (unreadableFiles.has(path)) return true
  for (const item of unreadableFiles) {
    if (item.endsWith('/') && path.startsWith(item)) return true
  }
  return false
}
/** 本窗口只读（存档已在另一个窗口打开）：运行记录只留在内存，不写任何存储。 */
let journalReadOnly = false

/** 注册「案件 → 目录」映射，运行记录才知道该镜像到哪个文件夹。 */
export function setJournalCaseFolders(folders: Map<string, string>): void {
  caseFolders.clear()
  for (const [caseId, folder] of folders) caseFolders.set(caseId, folder)
}

/** 注册文件镜像（写 saves/cases/<案件>/journals/<runId>.json）；传 null 关闭。 */
export function setJournalFileMirror(mirror: ((record: StoredRunJournal, folder: string) => void) | null): void {
  fileMirror = mirror
}

/** 注册文件删除（删分支时一起删掉它的 journals/<runId>.json）；传 null 关闭。 */
export function setJournalFileRemover(remover: ((record: { caseInstanceId: string; runId: string }, folder: string) => void) | null): void {
  fileRemover = remover
}

/** 登记启动时读不出来的运行记录文件路径（整体替换）。 */
export function markJournalFilesUnreadable(paths: readonly string[]): void {
  unreadableFiles.clear()
  for (const path of paths) unreadableFiles.add(path)
}

/** 本窗口只读时打开：saveGameJournal / clearGameJournal 只改内存。 */
export function setJournalReadOnly(readOnly: boolean): void {
  journalReadOnly = readOnly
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
  // 按保存时间排：内存里的先后顺序就是「最近写入」顺序（淘汰从最早的开始）
  const ordered = [...records].sort((a, b) => String(a?.savedAt ?? '').localeCompare(String(b?.savedAt ?? '')))
  for (const record of ordered) {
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

/**
 * 超过上限时从最早写入的开始淘汰（saveGameJournal 每次都把当前 run 挪到末尾，所以是 LRU）；
 * keep（正在保存的 run）永远不淘汰——以前按「首次插入」顺序删，刚保存的当前 run 也可能被删掉。
 */
function pruneRuns(db: JournalDatabase, keep: string): string[] {
  const keys = Object.keys(db.runs).filter((key) => key !== keep)
  const removed: string[] = []
  while (keys.length + 1 > JOURNAL_MAX_RUNS) {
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
    if (options.clearLegacyStorage !== false) {
      // IndexedDB 可用之前可能已在 localStorage 写过记录：先读出旧数据，补齐 IDB 中缺失/更旧的 run，
      // 只有 IDB 写入成功后才清旧 key。空 IDB + 非空 localStorage 时这一步就是迁移，绝不能直接 remove。
      const legacy = readDb(storage)
      const puts: StoredRunRecord[] = []
      for (const [key, run] of Object.entries(legacy.runs)) {
        const existing = db.runs[key]
        if (existing && String(existing.savedAt ?? '') >= String(run.savedAt ?? '')) continue
        db.runs[key] = run
        puts.push({ ...run, key })
      }
      if (puts.length > 0) await idbApply(factory, puts, [])
      cache = db
      storageError = null
      try {
        storage?.removeItem(JOURNAL_STORAGE_KEY)
      } catch {
        // 清理旧 key 失败不影响新存储
      }
    } else {
      cache = db
      storageError = null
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
    delete db.runs[key]
    db.runs[key] = record
    pruneRuns(db, key)
    return persistLocalDb(storage, db, key)
  }

  const db = cache ?? readDb(storage)
  // 先删再插：挪到末尾，淘汰按「最近写入」而不是「最早插入」
  delete db.runs[key]
  db.runs[key] = record
  cache = db
  if (journalReadOnly) return true
  const folder = caseFolders.get(caseInstanceId)
  if (fileMirror && folder) {
    // 文件后端不做条数淘汰：启动时已经把全部记录读进内存，淘汰掉的 run 下次再写，
    // 就会用「只有新调用」的内容把磁盘上的完整记录覆盖掉（真实存档已有 12 份记录）。
    const path = folder + '/journals/' + runId + '.json'
    if (isUnreadableJournalPath(path)) {
      storageError = '这条分支的过程记录文件启动时没能读出来，为了不覆盖它，本次过程记录没有写盘（原文件仍在 ' + folder + '/journals/ 下）'
      return true
    }
    // 文件镜像：写入结果由镜像自己上报（case-store-idb 负责把失败显示出来）；
    // 上面那条「没写盘」只针对那一个 run，别的 run 正常写时清掉，免得一直挂在每一回合后面
    storageError = null
    try { fileMirror(record, folder) } catch { /* 镜像失败不影响主流程 */ }
    // 文件是权威存储：不再重复写 IndexedDB，省一次 1–2 MB 的写入
    if (fileBackendActive()) return true
  }
  const removed = pruneRuns(db, key)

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
  if (journalReadOnly) return
  if (fileBackendActive()) {
    // 文件后端：连同 journals/<runId>.json 一起删（以前删分支只删内存，文件越积越多）
    const folder = caseFolders.get(caseInstanceId)
    if (fileRemover && folder) {
      try { fileRemover({ caseInstanceId, runId }, folder) } catch { /* 删除失败只留下一个孤儿文件 */ }
    }
    return
  }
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
