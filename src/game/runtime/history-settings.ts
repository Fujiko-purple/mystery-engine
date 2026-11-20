/**
 * 档案避重范围设置。
 * 0 = 全部已归档案件；正数 = 最近 N 局。
 */
import { getBrowserStorage, readRaw, writeRaw } from './browser-storage'

export const HISTORY_LIMIT_KEY = 'mystery-history-limit-v1'
export const DEFAULT_HISTORY_LIMIT = 0
export const HISTORY_LIMIT_OPTIONS = [
  { value: 5, label: '最近 5 局' },
  { value: 10, label: '最近 10 局' },
  { value: 20, label: '最近 20 局' },
  { value: 0, label: '全部已归档案件' },
] as const

export function normalizeHistoryLimit(value: unknown): number {
  const raw = String(value ?? '').trim()
  if (raw === '') return 0
  const number = Number(raw)
  if (!Number.isFinite(number)) return DEFAULT_HISTORY_LIMIT
  const integer = Math.trunc(number)
  return integer <= 0 ? 0 : Math.min(integer, 10_000)
}

export function loadHistoryLimit(): number {
  const storage = getBrowserStorage()
  if (!storage) return DEFAULT_HISTORY_LIMIT
  const raw = readRaw(HISTORY_LIMIT_KEY, storage)
  return raw === null ? DEFAULT_HISTORY_LIMIT : normalizeHistoryLimit(raw)
}

export function saveHistoryLimit(value: unknown): number {
  const limit = normalizeHistoryLimit(value)
  const storage = getBrowserStorage()
  if (storage) writeRaw(HISTORY_LIMIT_KEY, String(limit), storage)
  return limit
}
