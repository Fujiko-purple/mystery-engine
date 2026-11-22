/**
 * 存档状态：给界面看的「存没存上」。
 *
 * 写盘是异步的（文件后端 / IndexedDB），失败发生在回合结束之后，store 当时读不到；
 * 以前失败只打一行 console.warn，玩家以为在存，刷新后进度没了。这里是一个极小的订阅源：
 * 写入链、启动流程、回合落盘把状态写进来，顶部提示区（ErrorBanner）常驻显示，直到写成功为止。
 *
 * 只是状态，不碰存储本身；零 React（UI 用 useSyncExternalStore 订阅）。
 */

export interface SaveStatus {
  /** 最近一次案件存档写盘失败的原因；之后写成功会清空。 */
  writeError: string | null
  /** 最近一次运行记录（过程面板）写盘失败的原因。 */
  journalError: string | null
  /** 有回合/检查点没能写进案件仓库（下一次落盘或点「重试保存」时补写）。 */
  stepError: string | null
  /** 本窗口只读的原因（存档已在另一个窗口打开 / 连不上本地存档服务）。 */
  readOnly: string | null
  /** 启动读档时的告警：哪些案件 / 分支没读出来、被隔离了。 */
  loadWarnings: readonly string[]
}

const EMPTY: SaveStatus = {
  writeError: null,
  journalError: null,
  stepError: null,
  readOnly: null,
  loadWarnings: [],
}

let status: SaveStatus = EMPTY
const listeners = new Set<() => void>()

export function getSaveStatus(): SaveStatus {
  return status
}

export function subscribeSaveStatus(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 合并更新；值没变时不通知（避免无谓重渲染）。 */
export function updateSaveStatus(patch: Partial<SaveStatus>): void {
  const next: SaveStatus = { ...status, ...patch }
  const keys = Object.keys(patch) as Array<keyof SaveStatus>
  if (!keys.some((key) => next[key] !== status[key])) return
  status = next
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // 订阅方出错不影响存档流程
    }
  }
}

/** 测试用：回到初始状态。 */
export function resetSaveStatus(): void {
  status = EMPTY
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {
      // ignore
    }
  }
}
