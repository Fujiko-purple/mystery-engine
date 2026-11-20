import { readRaw, writeRaw } from './browser-storage'

const ACTIVE_PACK_KEY = 'mystery-active-constraint-pack-v1'

/** 约束包切换/保存后通知外壳刷新（核验面板靠它看到新包）。 */
export function notifyConstraintPackChanged(): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('constraint-pack-changed'))
  } catch {
    /* 忽略 */
  }
}

export function loadActiveConstraintPackId(): string {
  return readRaw(ACTIVE_PACK_KEY) || 'default'
}

export function saveActiveConstraintPackId(id: string): void {
  writeRaw(ACTIVE_PACK_KEY, id || 'default')
  notifyConstraintPackChanged()
}
