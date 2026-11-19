import { useGameStore } from '../store'
import { Icon } from '../../ui/Icon'
import { ElapsedTime } from './ElapsedTime'

/**
 * 卡片内的统一加载态：和大厅「开场 / 案件预生成」同一套圈 + 阶段名 + 计时。
 *
 * 用在终局裁决、后日谈这类「弹窗里发起模型调用」的场景：
 * 以前加载只发生在背景故事区，卡片本身看起来像卡死，玩家不知道点了有没有生效。
 */
export function CardBusy({ label, hint }: { label?: string; hint?: string }) {
  const stageLabel = useGameStore((s) => s.stageLabel)
  const busyStartedAt = useGameStore((s) => s.busyStartedAt)
  return (
    <div data-card-busy className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <span className="relative flex h-11 w-11 items-center justify-center">
        <span className="absolute inset-0 animate-spin rounded-full border-2 border-violet-400/20 border-t-violet-300" />
        <Icon name="sparkles" size={17} className="text-violet-300" />
      </span>
      <div className="text-sm font-medium text-violet-100">{label || stageLabel || '处理中…'}</div>
      <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-slate-500">
        {busyStartedAt != null && <ElapsedTime startedAt={busyStartedAt} />}
        <span>{hint ?? '可以打开「过程」查看已发送内容'}</span>
      </div>
    </div>
  )
}
