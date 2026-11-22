import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { shouldCloseFromBackdrop } from '../../ui/interaction'

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '删除',
  tone = 'danger',
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  tone?: 'danger' | 'primary'
  onConfirm: () => void
  onCancel: () => void
}) {
  const confirmClass = tone === 'primary'
    ? 'rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500'
    : 'rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500'
  const downTarget = useRef<EventTarget | null>(null)
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onCancel])
  if (!open) return null
  return createPortal(
    // 只有在遮罩上按下并松开才算「点外部取消」；data-modal-layer 让全局快捷键知道有确认框开着
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-modal-layer="confirm"
      onMouseDown={(event) => { downTarget.current = event.target === event.currentTarget ? event.currentTarget : null }}
      onClick={(event) => {
        const close = shouldCloseFromBackdrop(downTarget.current, event.target, event.currentTarget)
        downTarget.current = null
        if (close) onCancel()
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
        <p className="mt-2 text-xs leading-6 text-slate-400">{message}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200">取消</button>
          <button type="button" onClick={onConfirm} className={confirmClass}>{confirmLabel}</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
