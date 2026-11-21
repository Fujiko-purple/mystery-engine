import { useEffect } from 'react'
import { useGameStore } from '../store'
import { Icon } from '../../ui/Icon'
import { RepairFailureDialog } from './RepairFailureDialog'

/**
 * 全局错误 / 提示 toast（顶部居中）。
 *
 * 约定：
 * - **所有 AI 生成失败的原因**都汇总到这里（统一一处显示，位置固定在顶部中间）；
 * - 横幅里**不提供「重试」**：重试放在出错的那个阶段旁边（生成进度那一行 / 准备期失败卡 / 正文后的重新生成）；
 * - 提示类消息自动消失，不推挤正文。
 */
export function ErrorBanner() {
  const error = useGameStore((s) => s.error)
  const notice = useGameStore((s) => s.notice)
  const clear = useGameStore((s) => s.clearError)
  const clearNotice = useGameStore((s) => s.clearNotice)
  const pendingRepair = useGameStore((s) => s.pendingRepair)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => clearNotice(), 5000)
    return () => clearTimeout(timer)
  }, [notice, clearNotice])

  if (pendingRepair) return <RepairFailureDialog />
  if (!error && !notice) return null

  return (
    // 顶部居中：右侧角落太容易被忽略（尤其过程面板打开时），错误必须落在视线中心。
    <div className="pointer-events-none fixed left-1/2 top-[52px] z-[70] flex w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
      {notice && (
        <div
          data-game-notice
          role="status"
          className="pointer-events-auto flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-amber-200 shadow-2xl backdrop-blur"
        >
          <span className="inline-flex min-w-0 items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{notice}</span>
          </span>
          <button type="button" onClick={clearNotice} className="shrink-0 text-[10px] text-amber-300/80 hover:text-amber-100">关闭</button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="pointer-events-auto rounded-xl border border-red-500/35 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-red-200 shadow-2xl backdrop-blur"
        >
          <div className="flex items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="min-h-0 max-h-40 min-w-0 flex-1 overflow-y-auto break-words">{error}</span>
            <button type="button" onClick={clear} className="shrink-0 text-[10px] text-red-300/80 underline">关闭</button>
          </div>
        </div>
      )}
    </div>
  )
}
