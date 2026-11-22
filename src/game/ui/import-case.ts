/**
 * 导入案件 JSON 的统一入口：侧栏「导入案件」与档案弹窗「导入」共用。
 *
 * 以前两处都直接 store.importCase(parsed)：同一台机器上导回自己导出的分支/案件必然撞上
 * 「案件已存在：case-…（需要覆盖请显式传 overwrite）」这种开发者措辞的报错，而且没有任何办法导进来。
 * 现在：同 ID 已存在时问玩家要不要「作为副本导入」（新 ID、原案件不动）；其余错误换成平实中文。
 * 纯逻辑（不依赖 React），确认框由调用方传入，便于测试。
 */

import { type CaseStore, StoreError } from '../runtime/checkpoints'

export type ImportOutcome =
  | { ok: true; caseName: string; copied: boolean }
  /** message 为 null = 玩家自己取消了，不用再提示 */
  | { ok: false; message: string | null }

function caseIdOf(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null
  const record = payload as Record<string, unknown>
  const inner = 'case' in record && record.case && typeof record.case === 'object' ? record.case as Record<string, unknown> : record
  return typeof inner.caseInstanceId === 'string' ? inner.caseInstanceId : null
}

function friendlyImportError(error: unknown): string {
  if (error instanceof StoreError) {
    if (error.code === 'invalid_payload') {
      const detail = error.details.slice(0, 2).join('；')
      return '这个文件不是本游戏能识别的案件存档（可能来自别的版本，或者文件已损坏）' + (detail ? '。细节：' + detail : '')
    }
    if (error.code === 'storage_blocked') return error.message
  }
  return error instanceof Error ? error.message : String(error)
}

/**
 * 导入一段文本。confirmCopy 在「存档里已经有同一个案件」时调用，返回 true 表示作为副本导入。
 */
export function importCaseFromText(
  store: CaseStore,
  text: string,
  confirmCopy: (existingCaseName: string) => boolean,
): ImportOutcome {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, message: '这个文件不是有效的 JSON，可能不是本游戏导出的案件文件。' }
  }
  try {
    const instance = store.importCase(parsed)
    return { ok: true, caseName: instance.caseName, copied: false }
  } catch (error) {
    if (!(error instanceof StoreError) || error.code !== 'case_exists') {
      return { ok: false, message: friendlyImportError(error) }
    }
  }
  const existingId = caseIdOf(parsed)
  const existingName = (existingId ? store.getCase(existingId)?.caseName : null) ?? '同名案件'
  if (!confirmCopy(existingName)) return { ok: false, message: null }
  try {
    const copy = store.importCase(parsed, { asCopy: true })
    return { ok: true, caseName: copy.caseName, copied: true }
  } catch (error) {
    return { ok: false, message: friendlyImportError(error) }
  }
}

/** 浏览器里的默认确认框文案。 */
export function confirmImportAsCopy(existingCaseName: string): boolean {
  return window.confirm(
    '存档里已经有这个案件（《' + existingCaseName + '》）。\n\n'
      + '点「确定」作为副本导入：会多出一个名字带「（副本）」的案件，原案件不动。\n'
      + '点「取消」不导入。',
  )
}
