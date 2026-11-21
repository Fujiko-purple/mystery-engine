import { useGameStore } from '../store'
import { Icon } from '../../ui/Icon'
import { stageName, isStageId } from '../domain/stage-meta'

/**
 * 准备期（还没建案）的失败提示：就地显示在页面里，配合「重试」按钮。
 *
 * 这里刻意不用顶部错误横幅：场景/真相阶段的失败属于"这一步没成"，
 * 就地重试最直接；横幅留给真正的系统级错误（存储失败、参数非法等）。
 */
export function PrepFailureCard() {
  const prepError = useGameStore((s) => s.prepError)
  const busy = useGameStore((s) => s.busy)
  const replayLastOperation = useGameStore((s) => s.replayLastOperation)
  if (!prepError || busy) return null
  const stageLabel = prepError.stage && isStageId(prepError.stage) ? stageName(prepError.stage) : '生成'
  return (
    <div className="mt-4 rounded-xl border border-red-500/30 bg-red-500/5 px-3.5 py-3">
      <div className="flex items-start gap-2">
        <Icon name="alert" size={14} className="mt-0.5 shrink-0 text-red-300" />
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-medium text-red-200">{stageLabel}失败</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-5 text-red-200/75">{prepError.message}</p>
        </div>
        <button
          type="button"
          onClick={() => { void replayLastOperation('retry') }}
          className="shrink-0 rounded-md border border-red-400/40 px-2.5 py-1 text-[11px] text-red-200 transition hover:bg-red-500/10"
        >
          重试
        </button>
      </div>
    </div>
  )
}
