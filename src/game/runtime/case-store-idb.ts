import { CASE_SCHEMA_VERSION, CASE_STORAGE_KEY, getCaseStore, type StoredCase, type StoredDatabase } from './checkpoints'
import { readRaw, removeRaw, writeRaw } from './browser-storage'
import {
  exportJournalRecords,
  hydrateJournalRecords,
  markJournalFilesUnreadable,
  setJournalCaseFolders,
  setJournalFileMirror,
  setJournalFileRemover,
  setJournalReadOnly,
} from './journal-store'
import {
  caseFolderOf,
  createFileLoadInfo,
  createFileWriter,
  fetchSavesApi,
  type FileLoadInfo,
  type FileWriter,
  fileBackendAvailable,
  loadDatabaseFromFiles,
  loadJournalsFromFiles,
  mergeCases,
  type SavesApi,
} from './case-store-file'
import { updateSaveStatus } from './save-status'

const MERGED_KEY = 'mystery-saves-merged'
const DB_NAME = 'mystery-cases-idb'
const DB_VERSION = 1
const STORE_NAME = 'cases'
/** 同源的所有标签页 / 窗口共用这把锁：同一时刻只有一个窗口写存档。 */
const SAVE_LOCK_NAME = 'mystery-engine-saves'

/** 只读提示（玩家可见）。 */
export const READ_ONLY_OTHER_WINDOW =
  '存档已经在另一个窗口（或标签页）里打开：本窗口只读，这里的操作不会存档。请回到那个窗口继续；关掉它之后刷新本页，就能在这里继续。'
const READ_ONLY_RELEASED = '另一个窗口已经关闭：刷新本页后就可以在这里继续游戏并存档（刷新前仍是只读）。'
const READ_ONLY_NO_SERVICE =
  '没连上本地存档服务（/api/saves）。为了不把进度存到别处、下次对不上，本窗口暂时只读。请确认 npm run dev 或桌面客户端还在运行，然后刷新页面。'

let database: IDBDatabase | null = null
let initialization: Promise<CaseStoreMode> | null = null
/** 文件后端的写入器（只读窗口 / 非文件模式下为 null）。改名、删目录、运行记录都走它的队列。 */
let activeWriter: FileWriter | null = null

/** 存档实际落在哪：本地文件（推荐）/ 浏览器 IndexedDB / localStorage / 连不上存档服务（只读）。 */
export type CaseStoreMode = 'file' | 'indexeddb' | 'localstorage' | 'offline'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'))
  })
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function openDatabaseByName(name: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'caseInstanceId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('无法打开 IndexedDB'))
  })
}

async function openDatabase(): Promise<IDBDatabase> {
  if (database) return database
  database = await openDatabaseByName(DB_NAME)
  return database
}

async function readAllCases(): Promise<StoredCase[]> {
  const db = await openDatabase()
  const tx = db.transaction(STORE_NAME, 'readonly')
  const done = transactionDone(tx)
  const result = await requestResult(tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredCase[]>)
  await done
  return result
}

async function writeAllCases(cases: StoredCase[]): Promise<void> {
  const db = await openDatabase()
  const tx = db.transaction(STORE_NAME, 'readwrite')
  const done = transactionDone(tx)
  const store = tx.objectStore(STORE_NAME)
  store.clear()
  for (const item of cases) store.put(item)
  await done
}

/**
 * 一次性修复：早期分叉只保存了分叉点一个快照，这里把祖先快照补齐（幂等）。
 * 放到启动流程里，避免老分支在时间线里只剩一行、且无法回溯。
 */
export function repairLegacyBranchAncestry(): void {
  try {
    const result = getCaseStore().repairBranchAncestry()
    if (result.checkpoints > 0) {
      console.info('[cases] 已补齐 ' + result.branches + ' 条旧分支的祖先快照（+' + result.checkpoints + ' 个）')
    }
  } catch (error) {
    console.warn('[cases] 旧分支家谱修复失败：', error instanceof Error ? error.message : error)
  }
}

/** 浏览器里的老数据（IndexedDB 优先，其次 localStorage）。 */
async function readLegacyCases(): Promise<StoredCase[]> {
  if (typeof indexedDB !== 'undefined') {
    try {
      const rows = await readAllCases()
      if (rows.length > 0) return rows
    } catch {
      // 读不到就走 localStorage
    }
  }
  try {
    return getCaseStore().exportDatabase().cases
  } catch {
    return []
  }
}

/** 浏览器老数据只合并一次：之后文件是唯一真源，删除才不会被旧副本还原。 */
function mergeAlreadyDone(): boolean {
  try { return readRaw(MERGED_KEY) === '1' } catch { return false }
}

function markMergeDone(): void {
  try { writeRaw(MERGED_KEY, '1') } catch { /* 存不下也不影响，只是下次会再合并一次 */ }
}

/** UI 删除案件时同步删掉浏览器库里的那份，避免下次启动被合并回来。 */
export async function syncCaseDeletionToBrowser(caseInstanceId: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return
  try {
    const db = await openDatabase()
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const done = transactionDone(tx)
    tx.objectStore(STORE_NAME).delete(caseInstanceId)
    await done
  } catch {
    // 删不掉就算了：合并标记已经保证不会再被读回来
  }
}

/** 这个案件在存档目录里实际用的目录名（读档时的真实目录 / 改名后的新目录优先）。 */
export function resolveCaseFolder(item: Pick<StoredCase, 'caseName' | 'caseInstanceId'>): string {
  return activeWriter ? activeWriter.folderOf(item) : caseFolderOf(item)
}

/**
 * 改案件名：文件后端先在服务端整目录改名（journals 跟着走），成功后才调用 apply 改内存；
 * 失败时内存与目录都不动，返回原因。没有文件后端时直接 apply。
 */
export async function renameCaseWithFolder(
  caseInstanceId: string,
  caseName: string,
  apply: () => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!activeWriter) {
    apply()
    return { ok: true }
  }
  return activeWriter.renameCase(caseInstanceId, caseFolderOf({ caseInstanceId, caseName }), apply)
}

/** 删除案件目录（排在写入队列之后执行）；没有文件后端时没有目录可删，直接算成功。 */
export async function removeCaseFiles(item: Pick<StoredCase, 'caseName' | 'caseInstanceId'>): Promise<boolean> {
  if (!activeWriter) return true
  return activeWriter.removeCase(item.caseInstanceId, activeWriter.folderOf(item))
}

interface SaveLockGlobal {
  __mysterySaveLockHeld?: boolean
}

/**
 * 写权限锁：同源的标签页 / 窗口里只有一个能写存档，其余只读。
 * 锁随窗口关闭自动释放；浏览器不支持 Web Locks 时按可写处理（服务端的修订号校验仍会拦住互相覆盖）。
 */
async function acquireSaveLock(): Promise<boolean> {
  const holder = globalThis as SaveLockGlobal
  // dev 热更新会重新执行本模块：锁还在本页手里，不能把自己判成「另一个窗口」
  if (holder.__mysterySaveLockHeld) return true
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks || typeof locks.request !== 'function') return true
  return new Promise<boolean>((resolve) => {
    locks.request(SAVE_LOCK_NAME, { ifAvailable: true }, (lock) => {
      if (!lock) {
        resolve(false)
        return Promise.resolve()
      }
      holder.__mysterySaveLockHeld = true
      resolve(true)
      // 一直持有到窗口关闭
      return new Promise<void>(() => undefined)
    }).catch(() => resolve(true))
  })
}

/** 只读窗口：等另一个窗口关掉后提示「刷新即可继续」（内存里的数据已经过期，不能直接转成可写）。 */
function watchSaveLockRelease(): void {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks || typeof locks.request !== 'function') return
  locks.request(SAVE_LOCK_NAME, () => {
    updateSaveStatus({ readOnly: READ_ONLY_RELEASED })
    return new Promise<void>(() => undefined)
  }).catch(() => undefined)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 把读档告警交给界面：哪些案件 / 分支没读出来、被隔离了。 */
function publishLoadWarnings(store: ReturnType<typeof getCaseStore>, extra: readonly string[] = []): void {
  const warnings = [...extra, ...store.getLoadReport().warnings]
  updateSaveStatus({ loadWarnings: warnings })
}

/** 连不上存档服务：不悄悄改用浏览器存储（那样这次的进度会落在别处，下次连上文件后像是丢了）。 */
function enterOffline(store: ReturnType<typeof getCaseStore>): CaseStoreMode {
  store.hydrateDatabase({ schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: [] })
  store.setReadOnly(READ_ONLY_NO_SERVICE)
  setJournalReadOnly(true)
  updateSaveStatus({ readOnly: READ_ONLY_NO_SERVICE })
  console.warn('[cases] /api/saves 不可用，本窗口只读')
  return 'offline'
}

/** 文件后端接管：内存库挂上增量写文件，并让运行记录也镜像到同一目录。 */
async function useFileBackend(
  store: ReturnType<typeof getCaseStore>,
  db: StoredDatabase,
  api: SavesApi,
  info: FileLoadInfo,
  fromFiles: ReadonlySet<string>,
  readOnly: string | null,
): Promise<CaseStoreMode> {
  store.hydrateDatabase(db)
  const writer = createFileWriter(api, { folders: info.folders, revisions: info.revisions })
  const extraWarnings = [...info.warnings]
  if (readOnly) {
    store.setReadOnly(readOnly)
    setJournalReadOnly(true)
    updateSaveStatus({ readOnly })
  } else {
    activeWriter = writer
    // 只把「文件里还没有」的案件（刚从浏览器搬过来的）写一遍；从文件读出来的不重写——
    // 被隔离的坏分支文件也就不会被覆盖或删掉，留在磁盘上便于排查。
    const pending = store.exportDatabase().cases.filter((item) => !fromFiles.has(item.caseInstanceId))
    if (pending.length > 0) {
      try {
        await writer.write({ schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: pending })
      } catch (error) {
        updateSaveStatus({ writeError: '从浏览器搬过来的案件没能写进存档目录：' + messageOf(error) })
      }
    }
    store.setPersistHook(async (database: StoredDatabase) => {
      // 新案件的目录要在写盘前登记，运行记录镜像才知道往哪个文件夹写
      setJournalCaseFolders(new Map(database.cases.map((item) => [item.caseInstanceId, writer.folderOf(item)])))
      await writer.write(database)
    })
  }
  const folders = new Map(db.cases.map((item) => [item.caseInstanceId, writer.folderOf(item)]))
  setJournalCaseFolders(folders)
  if (!readOnly) {
    setJournalFileMirror((record, folder) => {
      void writer.writeJournal(record.caseInstanceId, record.runId, JSON.stringify(record), folder).then(
        (ok) => updateSaveStatus({
          journalError: ok ? null : '过程记录没能写进存档目录（' + folder + '/journals）。游戏进度不受影响，下一回合会再试。',
        }),
        (error: unknown) => updateSaveStatus({ journalError: '过程记录没能写进存档目录：' + messageOf(error) }),
      )
    })
    setJournalFileRemover((record, folder) => {
      void writer.removeJournal(record.caseInstanceId, record.runId, folder)
    })
  }
  const unreadable: string[] = []
  const records = (await loadJournalsFromFiles(api, [...new Set(folders.values())], unreadable)) as Array<{ caseInstanceId: string; runId: string }>
  markJournalFilesUnreadable(unreadable)
  const failedJournalDirs = new Set(unreadable.filter((path) => path.endsWith('/')))
  if (unreadable.length > 0) {
    extraWarnings.push('有 ' + unreadable.length + ' 份过程记录文件读不出来，已跳过；这些文件不会被覆盖（' + unreadable.slice(0, 2).join('、') + (unreadable.length > 2 ? '…' : '') + '）')
  }
  // 运行记录同样做并集：文件里的优先，浏览器里多出来的（老记录/别的浏览器）补写进文件
  const knownRun = new Set(records.map((item) => item.caseInstanceId + ':' + item.runId))
  let moved = 0
  if (!readOnly) {
    for (const record of exportJournalRecords()) {
      const folder = folders.get(record.caseInstanceId)
      // 列表失败的目录里不知道有哪些文件，绝不能拿浏览器里的旧/残缺副本去补写覆盖。
      if (!folder || failedJournalDirs.has(folder + '/journals/') || knownRun.has(record.caseInstanceId + ':' + record.runId)) continue
      if (await writer.writeJournal(record.caseInstanceId, record.runId, JSON.stringify(record), folder)) {
        records.push(record)
        knownRun.add(record.caseInstanceId + ':' + record.runId)
        moved += 1
      }
    }
  }
  const loaded = hydrateJournalRecords(records as never)
  publishLoadWarnings(store, extraWarnings)
  if (moved > 0) console.info('[cases] 已把浏览器里的 ' + moved + ' 份运行记录补进 saves/cases')
  console.info('[cases] 存档目录：saves/cases（' + db.cases.length + ' 案 / ' + loaded + ' 份运行记录）' + (readOnly ? '，本窗口只读' : ''))
  return 'file'
}

/**
 * 启动时初始化案件仓库：
 * 1. 本地文件可用（dev server / 客户端提供 /api/saves）：文件是权威，浏览器里的老数据只搬一次；
 *    同源只有一个窗口可写，其余窗口只读（Web Locks）；
 * 2. 有 fetch 但 /api/saves 连不上：只读并提示，不再悄悄改存浏览器；
 * 3. 没有 fetch：IndexedDB 优先，其次 localStorage（原来是这套，保留兜底）。
 */
export function initializeCaseStore(): Promise<CaseStoreMode> {
  if (initialization) return initialization
  initialization = (async () => {
    const store = getCaseStore()
    // 写盘失败（异步）→ 常驻「存档未保存」提示；写成功后自动消失
    store.onStorageErrorChange((error) => updateSaveStatus({ writeError: error }))
    const api = fetchSavesApi()

    if (typeof fetch === 'function') {
      let available = await fileBackendAvailable(api)
      if (!available) {
        // dev server 刚起来时偶尔第一下没响应：等一下再试一次
        await sleep(800)
        available = await fileBackendAvailable(api)
      }
      if (!available) return enterOffline(store)
      const info = createFileLoadInfo()
      const fromFiles = await loadDatabaseFromFiles(api, info)
      if (!fromFiles) return enterOffline(store)
      const writable = await acquireSaveLock()
      const readOnly = writable ? null : READ_ONLY_OTHER_WINDOW
      if (!writable) watchSaveLockRelease()
      const fileIds = new Set(fromFiles.cases.map((item) => item.caseInstanceId))
      if (fromFiles.cases.length > 0) {
        // 浏览器里「文件没有」的案件只补一次：之后文件是唯一真源，
        // 否则 UI 里删掉的案件/分支会被浏览器旧副本还原。
        if (!readOnly && !mergeAlreadyDone()) {
          const legacy = await readLegacyCases()
          const merged = mergeCases(fromFiles.cases, legacy)
          markMergeDone()
          if (merged.added > 0) {
            console.info('[cases] 从浏览器存储补回 ' + merged.added + ' 个文件里没有的案件')
            return useFileBackend(store, { ...fromFiles, cases: merged.cases }, api, info, fileIds, readOnly)
          }
        }
        return useFileBackend(store, fromFiles, api, info, fileIds, readOnly)
      }
      // 文件里一个案件都没有：浏览器旧副本也只在「从没合并过」时搬一次。
      // 合并过以后，玩家在文件里删光的案件不能被浏览器里很久以前的副本复活。
      if (!readOnly && !mergeAlreadyDone()) {
        const legacy = await readLegacyCases()
        if (legacy.length > 0) {
          const db: StoredDatabase = { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: legacy }
          markMergeDone()
          console.info('[cases] 首次启用本地文件存档：把浏览器里的 ' + legacy.length + ' 个案件搬到 saves/cases')
          return useFileBackend(store, db, api, info, fileIds, readOnly)
        }
      }
      return useFileBackend(store, { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: [] }, api, info, fileIds, readOnly)
    }

    if (typeof indexedDB === 'undefined') {
      publishLoadWarnings(store)
      return 'localstorage'
    }
    try {
      const indexed = await readAllCases()
      if (indexed.length > 0) {
        store.hydrateDatabase({ schemaVersion: 1, savedAt: new Date().toISOString(), cases: indexed })
        store.setPersistHook(async (database: StoredDatabase) => {
          await writeAllCases(database.cases)
        })
        removeRaw(CASE_STORAGE_KEY)
        publishLoadWarnings(store)
        console.info('[cases] 已使用 IndexedDB 案件库 (' + indexed.length + ' 案)')
        return 'indexeddb'
      }

      const local = store.exportDatabase()
      if (local.cases.length > 0) {
        await writeAllCases(local.cases)
        const verified = await readAllCases()
        if (verified.length !== local.cases.length) throw new Error('迁移校验失败：案件数量不一致')
        removeRaw(CASE_STORAGE_KEY)
        console.info('[cases] 已将 ' + local.cases.length + ' 个案件从 localStorage 迁移到 IndexedDB')
      }
      store.setPersistHook(async (database: StoredDatabase) => {
        await writeAllCases(database.cases)
      })
      publishLoadWarnings(store)
      return 'indexeddb'
    } catch (error) {
      console.warn('[cases] IndexedDB 初始化失败，回退 localStorage：', error instanceof Error ? error.message : error)
      publishLoadWarnings(store)
      return 'localstorage'
    }
  })()
  return initialization
}
