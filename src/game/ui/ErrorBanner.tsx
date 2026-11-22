import { useEffect, useState, useSyncExternalStore } from 'react'
import { useGameStore } from '../store'
import { getSaveStatus, subscribeSaveStatus } from '../runtime/save-status'
import { Icon } from '../../ui/Icon'
import { RepairFailureDialog } from './RepairFailureDialog'

/**
 * 全局错误 / 提示 toast（顶部居中）。
 *
 * 约定：
 * - **所有 AI 生成失败的原因**都汇总到这里（统一一处显示，位置固定在顶部中间）；
 * - 横幅里**不提供「重试」**：重试放在出错的那个阶段旁边（生成进度那一行 / 准备期失败卡 / 正文后的重新生成）；
 * - 提示类消息自动消失，不推挤正文。
 * - **存档状态**（没存上 / 只读窗口 / 读档告警）常驻显示，不会自动消失：写盘是异步的，
 *   失败发生在回合结束之后，不常驻的话玩家根本看不到（例外：唯一带「重试保存」按钮的地方）。
 */
export function ErrorBanner() {
  const error = useGameStore((s) => s.error)
  const notice = useGameStore((s) => s.notice)
  const clear = useGameStore((s) => s.clearError)
  const clearNotice = useGameStore((s) => s.clearNotice)
  const pendingRepair = useGameStore((s) => s.pendingRepair)
  const viewRunId = useGameStore((s) => s.session.runId)
  const retrySave = useGameStore((s) => s.retrySave)
  const save = useSyncExternalStore(subscribeSaveStatus, getSaveStatus, getSaveStatus)
  // 读档告警只需要看一次：点「知道了」后隐藏，直到告警内容变化
  const [dismissedWarnings, setDismissedWarnings] = useState<readonly string[] | null>(null)
  const unsaved = save.writeError ?? save.stepError
  const showWarnings = save.loadWarnings.length > 0 && dismissedWarnings !== save.loadWarnings
  const hasSaveStatus = Boolean(save.readOnly || unsaved || save.journalError || showWarnings)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => clearNotice(), 5000)
    return () => clearTimeout(timer)
  }, [notice, clearNotice])

  // 修复卡只属于出错的那一局：界面停在别的分支 / 案件时不显示。
  // 修复卡和错误 / 提示 / 存档状态同时显示：以前一有修复卡就整块不渲染横幅，推理 / 回弹失败时原因也看不到。
  const repairVisible = !!pendingRepair && pendingRepair.runId === viewRunId
  if (!repairVisible && !error && !notice && !hasSaveStatus) return null

  return (
    <>
    {repairVisible && <RepairFailureDialog />}
    {/* 顶部居中：右侧角落太容易被忽略（尤其过程面板打开时），错误必须落在视线中心。 */}
    {(error || notice || hasSaveStatus) && (
    <div className="pointer-events-none fixed left-1/2 top-[52px] z-[70] flex w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2">
      {save.readOnly && (
        <div
          data-save-readonly
          role="alert"
          className="pointer-events-auto flex items-start gap-1.5 rounded-xl border border-amber-500/45 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-amber-200 shadow-2xl backdrop-blur"
        >
          <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
          <span className="min-w-0 break-words">{save.readOnly}</span>
        </div>
      )}
      {!save.readOnly && (unsaved || save.journalError) && (
        <div
          data-save-error
          role="alert"
          className="pointer-events-auto rounded-xl border border-red-500/45 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-red-200 shadow-2xl backdrop-blur"
        >
          <div className="flex items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="min-h-0 max-h-40 min-w-0 flex-1 overflow-y-auto break-words">
              <strong className="font-semibold">{unsaved ? '存档未写入磁盘' : '过程记录未写入磁盘'}</strong>
              <span className="block">{unsaved ?? save.journalError}</span>
            </span>
            <button type="button" onClick={retrySave} className="shrink-0 rounded border border-red-400/40 px-1.5 text-[10px] text-red-100 hover:bg-red-500/15">重试保存</button>
          </div>
        </div>
      )}
      {showWarnings && (
        <div
          data-save-warnings
          role="status"
          className="pointer-events-auto rounded-xl border border-amber-500/35 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-amber-200 shadow-2xl backdrop-blur"
        >
          <div className="flex items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <div className="min-h-0 max-h-40 min-w-0 flex-1 overflow-y-auto break-words">
              <p>读档时有 {save.loadWarnings.length} 处没读全，其余存档照常可用：</p>
              <ul className="mt-1 list-disc pl-4 text-amber-200/85">
                {save.loadWarnings.slice(0, 5).map((item, index) => <li key={index + ':' + item}>{item}</li>)}
              </ul>
            </div>
            <button type="button" onClick={() => setDismissedWarnings(save.loadWarnings)} className="shrink-0 text-[10px] text-amber-300/80 hover:text-amber-100">知道了</button>
          </div>
        </div>
      )}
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
    )}
    </>
  )
}
