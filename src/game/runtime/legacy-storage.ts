/**
 * 旧数据兼容层。
 *
 * 这是整个产品代码里唯一保留旧命名空间的地方：
 * - 旧版本曾用 mystery-v4-* 作为 localStorage / IndexedDB 的键；
 * - 这些键里可能还放着玩家已有的案件、提示词版本、约束包与运行记录；
 * - 新代码只使用新的 mystery-* 键，启动时把旧键复制过去，绝不覆盖已有新键。
 *
 * 不要在新功能里引用这些常量；它们只服务于迁移与回退。
 */

interface LocalStorageLike {
  length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const LEGACY_LOCAL_PREFIX = 'mystery-v4-'
export const LEGACY_CASE_STORAGE_KEY = LEGACY_LOCAL_PREFIX + 'cases-v1'
export const LEGACY_CASE_DB_NAME = LEGACY_LOCAL_PREFIX + 'cases-idb'
export const LEGACY_JOURNAL_DB_NAME = LEGACY_LOCAL_PREFIX + 'journals-v2'
export const LEGACY_JOURNAL_STORAGE_KEY = LEGACY_LOCAL_PREFIX + 'journals-v1'

function defaultStorage(): LocalStorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

/**
 * 把旧的 mystery-v4-* localStorage 键复制到 mystery-*。
 * 只补缺失的新键，不删除旧键；这样即使迁移中断也不会丢数据。
 */
export function migrateLegacyLocalStorage(): void {
  const storage = defaultStorage()
  if (!storage) return
  const keys: string[] = []
  try {
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (key && key.startsWith(LEGACY_LOCAL_PREFIX)) keys.push(key)
    }
    for (const key of keys) {
      const next = 'mystery-' + key.slice(LEGACY_LOCAL_PREFIX.length)
      if (storage.getItem(next) !== null) continue
      const value = storage.getItem(key)
      if (value !== null) storage.setItem(next, value)
    }
  } catch {
    // 隐私模式/配额不足时静默放弃；新键没有数据时，各 store 仍会回退默认值。
  }
}
