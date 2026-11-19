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
  try {
    return (typeof localStorage !== 'undefined' ? localStorage.getItem(ACTIVE_PACK_KEY) : null) || 'default'
  } catch {
    return 'default'
  }
}

export function saveActiveConstraintPackId(id: string): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ACTIVE_PACK_KEY, id || 'default')
  } catch {
    /* 忽略 */
  }
  notifyConstraintPackChanged()
}
