import { CASE_STORAGE_KEY, getCaseStore, type StoredCase, type StoredDatabase } from './checkpoints'
import { LEGACY_CASE_DB_NAME, LEGACY_CASE_STORAGE_KEY } from './legacy-storage'

const DB_NAME = 'mystery-cases-idb'
const DB_VERSION = 1
const STORE_NAME = 'cases'

let database: IDBDatabase | null = null
let initialization: Promise<'indexeddb' | 'localstorage'> | null = null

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

async function readAllCasesFrom(name: string): Promise<StoredCase[]> {
  if (typeof indexedDB.databases === 'function') {
    try {
      const known = await indexedDB.databases()
      if (!known.some((item) => item.name === name)) return []
    } catch {
      // 某些浏览器不支持枚举；继续尝试打开。
    }
  }
  const db = await openDatabaseByName(name)
  try {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const done = transactionDone(tx)
    const result = await requestResult(tx.objectStore(STORE_NAME).getAll() as IDBRequest<StoredCase[]>)
    await done
    return result
  } finally {
    db.close()
  }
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
 * 启动时初始化案件仓库：
 * 1. IndexedDB 已有数据：替换内存库，后续写入只走 IndexedDB；
 * 2. 首次运行：把 localStorage 旧库迁入 IndexedDB，成功后删除旧键；
 * 3. IndexedDB 不可用：保留 localStorage 旧路径，不阻塞游戏。
 */
export function initializeCaseStore(): Promise<'indexeddb' | 'localstorage'> {
  if (initialization) return initialization
  initialization = (async () => {
    if (typeof indexedDB === 'undefined') return 'localstorage'
    const store = getCaseStore()
    try {
      let indexed = await readAllCases()
      if (indexed.length === 0) {
        // 旧 IndexedDB 里的案件只读一次，复制到新库；旧库保留，便于回退。
        const legacy = await readAllCasesFrom(LEGACY_CASE_DB_NAME)
        if (legacy.length > 0) {
          await writeAllCases(legacy)
          indexed = legacy
        }
      }
      if (indexed.length > 0) {
        store.hydrateDatabase({ schemaVersion: 1, savedAt: new Date().toISOString(), cases: indexed })
        store.setPersistHook(async (database: StoredDatabase) => {
          await writeAllCases(database.cases)
        })
        try { localStorage.removeItem(CASE_STORAGE_KEY); localStorage.removeItem(LEGACY_CASE_STORAGE_KEY) } catch { /* 忽略隐私模式 */ }
        console.info('[cases] 已使用 IndexedDB 案件库 (' + indexed.length + ' 案)')
        return 'indexeddb'
      }

      const local = store.exportDatabase()
      if (local.cases.length > 0) {
        await writeAllCases(local.cases)
        const verified = await readAllCases()
        if (verified.length !== local.cases.length) throw new Error('迁移校验失败：案件数量不一致')
        try { localStorage.removeItem(CASE_STORAGE_KEY); localStorage.removeItem(LEGACY_CASE_STORAGE_KEY) } catch { /* 忽略 */ }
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
