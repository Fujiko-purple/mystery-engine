/**
 * 格式修复失败卡（统一三选项）。
 *
 * 只在 FormatRepairNeededError 之后出现：
 * - 再修复一次：带错误列表继续调用修复 AI，不设次数上限；
 * - 重新生成这一阶段：走原操作的重生成/重试入口；
 * - 取消 / 返回：按阶段语义收尾（后日谈 = 接受结局摘要）。
 *
 * 这里不隐藏失败：错误列表默认展开，修复次数与代价明确写在按钮上。
 *
 * 以模态卡片形式 portal 到 body 居中显示（z-[60]，在推理 / 终局弹层之上、顶部提示条之下）。
 * 以前是普通文档流里的一个 div，被放在 100dvh 的外壳之后，渲染在视口以外：推理 / 回弹阶段修复失败时屏幕上什么都看不到。
 */

import { createPortal } from 'react-dom'
import { useGameStore } from '../store'

export function RepairFailureDialog() {
  const pending = useGameStore((s) => s.pendingRepair)
  const viewRunId = useGameStore((s) => s.session.runId)
  const busy = useGameStore((s) => s.busy)
  const retry = useGameStore((s) => s.retryFormatRepair)
  const regenerate = useGameStore((s) => s.regenerateFormatRepair)
  const cancel = useGameStore((s) => s.cancelFormatRepair)
  // 按钮只作用于出错的那一局：界面已经换到别的分支 / 案件时不显示
  if (!pending || pending.runId !== viewRunId) return null
  const canRetry = pending.options.includes('retry_repair')
  const canRegenerate = pending.options.includes('regenerate') && !!pending.regenerate
  const canCancel = pending.options.includes('cancel')
  // 现在是模态卡片：三个出口都不可用时至少给一个「关闭」，不能把玩家困在卡片里
  const stuck = !canRetry && !canRegenerate && !canCancel
  if (typeof document === 'undefined') return null
  return createPortal(
    <div
      data-modal-layer="repair"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={'格式修复未通过 · ' + pending.label}
    >
    <div data-game-repair className="max-h-[86vh] w-[min(640px,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-amber-500/40 bg-slate-950/95 px-4 py-3 text-sm text-amber-100 shadow-2xl backdrop-blur">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-semibold text-amber-200">格式修复未通过 · {pending.label}</div>
          <p className="mt-0.5 text-[11px] leading-5 text-amber-200/80">
            已尝试修复 {pending.attempts} 次，仍有 {pending.issues.length} 条格式错误。修复只改结构，不改正文、真相与已确认事实。
          </p>
        </div>
        <span className="rounded bg-amber-400/15 px-2 py-0.5 text-[10px] text-amber-200">阶段 {pending.stage}</span>
      </div>
      {pending.issues.length > 0 && (
        <ul className="mt-2 max-h-36 space-y-1 overflow-auto rounded-lg border border-amber-500/20 bg-slate-950/40 px-2.5 py-2 text-[11px] leading-5 text-amber-100/90">
          {pending.issues.slice(0, 12).map((issue, index) => (
            <li key={issue.code + '-' + index} className="break-words">
              <code className="mr-1 text-amber-300/80">[{issue.code}]</code>
              {issue.message}
              {issue.field ? <span className="ml-1 text-amber-200/60">（{issue.field}）</span> : null}
            </li>
          ))}
          {pending.issues.length > 12 ? <li className="text-amber-200/60">另有 {pending.issues.length - 12} 条未展开</li> : null}
        </ul>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {canRetry && (
          <button
            type="button"
            data-game-repair-retry
            disabled={busy}
            onClick={() => { void retry() }}
            className="rounded-md border border-amber-400/50 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-100 transition hover:bg-amber-400/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            再修复一次（第 {pending.attempts + 1} 次，会再调用一次模型）
          </button>
        )}
        {canRegenerate && (
          <button
            type="button"
            data-game-repair-regenerate
            disabled={busy}
            onClick={() => { void regenerate() }}
            className="rounded-md border border-slate-600 px-3 py-1.5 text-xs text-slate-200 transition hover:bg-slate-700/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {pending.regenerateLabel}
          </button>
        )}
        {canCancel && (
          <button
            type="button"
            data-game-repair-cancel
            disabled={busy}
            onClick={cancel}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {pending.cancelLabel}
          </button>
        )}
        {stuck && (
          <button
            type="button"
            data-game-repair-cancel
            disabled={busy}
            onClick={cancel}
            className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            关闭
          </button>
        )}
      </div>
      <p className="mt-2 text-[10px] leading-4 text-amber-200/50">
        再修复不设次数上限；如果连续失败，换模型或重新生成这一阶段通常更省时间。
      </p>
    </div>
    </div>,
    document.body,
  )
}
