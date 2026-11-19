/**
 * 未提交行动（乐观回显）的跨刷新缓存。
 *
 * 暂停/取消的行动不能写进 transcript（状态没提交），但玩家消息也不该在刷新后消失。
 * 只存文本、状态和时间，按 case + branch 隔离；真正的重试入口由 store 重新生成闭包。
 */
export interface StoredPendingTurn {
  text: string
  startedAt: number
  status: 'running' | 'stopped' | 'failed'
  error?: string
}

const KEY_PREFIX = 'mystery-pending-turn-v1:'

function storage(): Storage | null {
  try { return typeof localStorage !== 'undefined' ? localStorage : null } catch { return null }
}

function keyOf(caseId?: string | null, branchId?: string | null): string | null {
  if (!caseId || !branchId) return null
  return KEY_PREFIX + caseId + ':' + branchId
}

export function loadPendingTurn(caseId?: string | null, branchId?: string | null): StoredPendingTurn | null {
  const store = storage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return null
  try {
    const raw = store.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredPendingTurn>
    const text = String(parsed.text ?? '').trim()
    const startedAt = Number(parsed.startedAt)
    if (!text || !Number.isFinite(startedAt)) return null
    const status = parsed.status === 'running' || parsed.status === 'failed' || parsed.status === 'stopped' ? parsed.status : 'stopped'
    return {
      text,
      startedAt,
      status,
      ...(parsed.error ? { error: String(parsed.error) } : {}),
    }
  } catch {
    return null
  }
}

export function savePendingTurn(caseId: string | null | undefined, branchId: string | null | undefined, value: StoredPendingTurn): void {
  const store = storage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return
  try {
    store.setItem(key, JSON.stringify(value))
  } catch {
    /* 本地存储不可用时静默 */
  }
}

export function clearPendingTurn(caseId?: string | null, branchId?: string | null): void {
  const store = storage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return
  try {
    store.removeItem(key)
  } catch {
    /* 忽略 */
  }
}
