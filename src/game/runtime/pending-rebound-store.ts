/**
 * 「终局主张已确认、现场反应（回弹）还没写完」的跨刷新缓存。
 *
 * 回弹写成之前没有任何检查点：以前刷新 / 关窗就回到指认之前，Risk 不涨、失败次数不加，
 * 等于零代价撤回了一次错误指认。这里按 案件 + 分支 记下待写的回弹，读档时恢复成「待补写现场反应」，
 * 补写之前不能继续行动或再次指认。
 *
 * anchorTurnId 是记下时分支最后一个检查点：读档时对不上（之后又有了别的步骤）就作废，不会串到别的盘面。
 * 只存在本机存储里，不进存档文件，也不在任何界面上显示裁决内容。
 */
import { getBrowserStorage, readRaw, removeRaw, writeRaw } from './browser-storage'
import type { PendingVerdict } from './game-controller'

export interface StoredPendingRebound {
  pending: PendingVerdict
  /** 记下时分支最后一个检查点的 turnId；分支还没有检查点时为 null。 */
  anchorTurnId: string | null
  savedAt: number
}

const KEY_PREFIX = 'mystery-pending-rebound-v1:'

function keyOf(caseId?: string | null, branchId?: string | null): string | null {
  if (!caseId || !branchId) return null
  return KEY_PREFIX + caseId + ':' + branchId
}

function isPendingVerdict(value: unknown): value is PendingVerdict {
  if (!value || typeof value !== 'object') return false
  const raw = value as Partial<PendingVerdict>
  return typeof raw.rawText === 'string'
    && typeof raw.targetText === 'string'
    && typeof raw.conclusionText === 'string'
    && Array.isArray(raw.citedEvidenceIds)
    && Array.isArray(raw.unmappedQuotes)
    && (raw.verdict === 'win' || raw.verdict === 'lose')
    && typeof raw.reason === 'string'
    && Array.isArray(raw.missingEvidenceIds)
}

export function loadPendingRebound(caseId?: string | null, branchId?: string | null): StoredPendingRebound | null {
  const store = getBrowserStorage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return null
  const raw = readRaw(key, store)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<StoredPendingRebound>
    if (!isPendingVerdict(parsed.pending)) return null
    return {
      pending: parsed.pending,
      anchorTurnId: typeof parsed.anchorTurnId === 'string' ? parsed.anchorTurnId : null,
      savedAt: Number.isFinite(Number(parsed.savedAt)) ? Number(parsed.savedAt) : 0,
    }
  } catch {
    return null
  }
}

export function savePendingRebound(caseId: string | null | undefined, branchId: string | null | undefined, value: StoredPendingRebound): void {
  const store = getBrowserStorage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return
  writeRaw(key, JSON.stringify(value), store)
}

export function clearPendingRebound(caseId?: string | null, branchId?: string | null): void {
  const store = getBrowserStorage()
  const key = keyOf(caseId, branchId)
  if (!store || !key) return
  removeRaw(key, store)
}
