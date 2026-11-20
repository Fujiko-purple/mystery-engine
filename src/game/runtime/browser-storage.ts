/**
 * 浏览器本地存储的唯一入口。
 *
 * 以前 config / shell-store / 约束包 / 历史范围 / 过程记录 / 待提交行动 各自写一遍
 * `typeof localStorage !== 'undefined'` + try/catch，行为细节（失败返回 null 还是默认值、
 * 是否吞异常）还不完全一致。这里统一成四个函数：
 *
 * - getBrowserStorage：拿不到（Node / 隐私模式 / 禁用 Cookie）就返回 null；
 * - readRaw / writeRaw / removeRaw：单键读写，任何异常都降级为「没有」；
 * - readJson / writeJson：JSON 读写，解析失败按「没有」处理。
 *
 * 注意：不改变各模块的 key 与业务默认值，只统一访问方式。
 */

export type BrowserStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function getBrowserStorage(): BrowserStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

export function readRaw(key: string, storage: BrowserStorage | null = getBrowserStorage()): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

export function writeRaw(key: string, value: string, storage: BrowserStorage | null = getBrowserStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

export function removeRaw(key: string, storage: BrowserStorage | null = getBrowserStorage()): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    /* 存储不可用时忽略 */
  }
}

export function readJson<T>(key: string, storage: BrowserStorage | null = getBrowserStorage()): T | null {
  const raw = readRaw(key, storage)
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export function writeJson(key: string, value: unknown, storage: BrowserStorage | null = getBrowserStorage()): boolean {
  try {
    return writeRaw(key, JSON.stringify(value), storage)
  } catch {
    return false
  }
}
