/**
 * 存档里的待提交消息（pendingTurn）→ 界面状态。
 *
 * 关键区分：存储里的 running 只有在「该分支的请求仍然活着」时才是 running。
 * - 切走分支再切回：任务还在跑，保持 running，不误报中断；
 * - 刷新页面 / 任务已结束：running 降级为 stopped，并给出中断说明。
 */
export type StoredPendingStatus = 'running' | 'stopped' | 'failed'

export interface PendingRestore {
  status: StoredPendingStatus
  error?: string
}

export function resolvePendingRestore(input: {
  storedStatus: StoredPendingStatus
  storedError?: string
  /** 该分支的请求此刻是否仍在进行 */
  live: boolean
}): PendingRestore {
  if (input.storedStatus === 'running') {
    if (input.live) return { status: 'running' }
    return { status: 'stopped', error: input.storedError ?? '页面刷新，生成已中断' }
  }
  return { status: input.storedStatus, error: input.storedError }
}
