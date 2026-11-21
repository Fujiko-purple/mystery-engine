import { CASE_SCHEMA_VERSION, CASE_STORAGE_KEY, getCaseStore, type StoredCase, type StoredDatabase } from './checkpoints'
import { readRaw, removeRaw, writeRaw } from './browser-storage'
import { exportJournalRecords, hydrateJournalRecords, setJournalCaseFolders, setJournalFileMirror } from './journal-store'
import {
  caseFolderOf,
  createFileWriter,
  createJournalMirror,
  fetchSavesApi,
  fileBackendAvailable,
  loadDatabaseFromFiles,
  loadJournalsFromFiles,
  mergeCases,
  type SavesApi,
} from './case-store-file'

const MERGED_KEY = 'mystery-saves-merged'
const DB_NAME = 'mystery-cases-idb'
const DB_VERSION = 1
const STORE_NAME = 'cases'

let database: IDBDatabase | null = null
let initialization: Promise<CaseStoreMode> | null = null

/** 存档实际落在哪：本地文件（推荐）/ 浏览器 IndexedDB / localStorage。 */
export type CaseStoreMode = 'file' | 'indexeddb' | 'localstorage'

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

/** 文件后端接管：内存库挂上增量写文件，并让运行记录也镜像到同一目录。 */
async function useFileBackend(store: ReturnType<typeof getCaseStore>, db: StoredDatabase, api: SavesApi): Promise<CaseStoreMode> {
  store.hydrateDatabase(db)
  const writer = createFileWriter(api)
  await writer.write(db)
  store.setPersistHook(async (database: StoredDatabase) => {
    // 新案件的目录要在写盘前登记，运行记录镜像才知道往哪个文件夹写
    setJournalCaseFolders(new Map(database.cases.map((item) => [item.caseInstanceId, caseFolderOf(item)])))
    await writer.write(database)
  })
  const folders = new Map(db.cases.map((item) => [item.caseInstanceId, caseFolderOf(item)]))
  setJournalCaseFolders(folders)
  setJournalFileMirror(createJournalMirror(api))
  const records = (await loadJournalsFromFiles(api, [...folders.values()])) as Array<{ caseInstanceId: string; runId: string }>
  // 运行记录同样做并集：文件里的优先，浏览器里多出来的（老记录/别的浏览器）补写进文件
  const knownRun = new Set(records.map((item) => item.caseInstanceId + ':' + item.runId))
  let moved = 0
  for (const record of exportJournalRecords()) {
    const folder = folders.get(record.caseInstanceId)
    if (!folder || knownRun.has(record.caseInstanceId + ':' + record.runId)) continue
    if (await api.write(folder + '/journals/' + record.runId + '.json', JSON.stringify(record))) {
      records.push(record)
      knownRun.add(record.caseInstanceId + ':' + record.runId)
      moved += 1
    }
  }
  const loaded = hydrateJournalRecords(records as never)
  if (moved > 0) console.info('[cases] 已把浏览器里的 ' + moved + ' 份运行记录补进 saves/cases')
  console.info('[cases] 存档目录：saves/cases（' + db.cases.length + ' 案 / ' + loaded + ' 份运行记录）')
  return 'file'
}

/**
 * 启动时初始化案件仓库：
 * 1. 本地文件可用（dev server 提供 /api/saves）：文件是权威，浏览器里的老数据一次性搬过去；
 * 2. 文件不可用：IndexedDB 优先，其次 localStorage（原来是这套，保留兜底）。
 */
export function initializeCaseStore(): Promise<CaseStoreMode> {
  if (initialization) return initialization
  initialization = (async () => {
    const store = getCaseStore()
    const api = fetchSavesApi()

    if (typeof fetch === 'function' && await fileBackendAvailable(api)) {
      const fromFiles = await loadDatabaseFromFiles(api)
      if (fromFiles && fromFiles.cases.length > 0) {
        // 浏览器里「文件没有」的案件只补一次：之后文件是唯一真源，
        // 否则 UI 里删掉的案件/分支会被浏览器旧副本还原。
        if (!mergeAlreadyDone()) {
          const legacy = await readLegacyCases()
          const merged = mergeCases(fromFiles.cases, legacy)
          markMergeDone()
          if (merged.added > 0) {
            console.info('[cases] 从浏览器存储补回 ' + merged.added + ' 个文件里没有的案件')
            return useFileBackend(store, { ...fromFiles, cases: merged.cases }, api)
          }
        }
        return useFileBackend(store, fromFiles, api)
      }
      const legacy = await readLegacyCases()
      if (legacy.length > 0) {
        const db: StoredDatabase = { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: legacy }
        markMergeDone()
        console.info('[cases] 首次启用本地文件存档：把浏览器里的 ' + legacy.length + ' 个案件搬到 saves/cases')
        return useFileBackend(store, db, api)
      }
      return useFileBackend(store, { schemaVersion: CASE_SCHEMA_VERSION, savedAt: new Date().toISOString(), cases: [] }, api)
    }

    if (typeof indexedDB === 'undefined') return 'localstorage'
    try {
      const indexed = await readAllCases()
      if (indexed.length > 0) {
        store.hydrateDatabase({ schemaVersion: 1, savedAt: new Date().toISOString(), cases: indexed })
        store.setPersistHook(async (database: StoredDatabase) => {
          await writeAllCases(database.cases)
        })
        removeRaw(CASE_STORAGE_KEY)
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
      return 'indexeddb'
    } catch (error) {
      console.warn('[cases] IndexedDB 初始化失败，回退 localStorage：', error instanceof Error ? error.message : error)
      return 'localstorage'
    }
  })()
  return initialization
}
