/**
 * 「上次在玩的案件」：刷新 / 重开后回到它，而不是回到最新创建的那个案件。
 * 只存 caseInstanceId；具体分支由案件自己的 activeBranchId 决定（切分支时已经落盘）。
 */

import { readRaw, writeRaw } from './browser-storage'

const LAST_PLAYED_KEY = 'mystery-last-played-case'

export function rememberLastPlayedCase(caseInstanceId: string): void {
  if (!caseInstanceId) return
  writeRaw(LAST_PLAYED_KEY, caseInstanceId)
}

export function loadLastPlayedCase(): string | null {
  const value = readRaw(LAST_PLAYED_KEY)
  return value && value.trim() ? value.trim() : null
}
