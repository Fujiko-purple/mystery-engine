/**
 * 档案避重范围设置。
 * 0 = 全部已归档案件；正数 = 最近 N 局。
 */
export const V4_HISTORY_LIMIT_KEY = 'mystery-v4-history-limit-v1'
export const DEFAULT_HISTORY_LIMIT = 0
export const HISTORY_LIMIT_OPTIONS = [
  { value: 5, label: '最近 5 局' },
  { value: 10, label: '最近 10 局' },
  { value: 20, label: '最近 20 局' },
  { value: 0, label: '全部已归档案件' },
] as const

function resolveStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function normalizeHistoryLimit(value: unknown): number {
  const raw = String(value ?? '').trim()
  if (raw === '') return 0
  const number = Number(raw)
  if (!Number.isFinite(number)) return DEFAULT_HISTORY_LIMIT
  const integer = Math.trunc(number)
  return integer <= 0 ? 0 : Math.min(integer, 10_000)
}

export function loadHistoryLimit(): number {
  const storage = resolveStorage()
  if (!storage) return DEFAULT_HISTORY_LIMIT
  try {
    const raw = storage.getItem(V4_HISTORY_LIMIT_KEY)
    return raw === null ? DEFAULT_HISTORY_LIMIT : normalizeHistoryLimit(raw)
  } catch {
    return DEFAULT_HISTORY_LIMIT
  }
}

export function saveHistoryLimit(value: unknown): number {
  const limit = normalizeHistoryLimit(value)
  const storage = resolveStorage()
  if (storage) {
    try { storage.setItem(V4_HISTORY_LIMIT_KEY, String(limit)) } catch { /* 存储不可用时保持默认 */ }
  }
  return limit
}
