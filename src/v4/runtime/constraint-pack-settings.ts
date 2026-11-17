const ACTIVE_PACK_KEY = 'mystery-v4-active-constraint-pack-v1'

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
}
