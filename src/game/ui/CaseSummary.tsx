import { caseTypeLabel } from './case-meta'
import { formatDateTime } from './format'

/**
 * 案件摘要的共用展示：档案弹窗与设置里的「案件档案」共用一份，
 * 避免案件名/类型/时间/分支数/当前标记各写一遍、文案还略有出入。
 */
export function CurrentCaseBadge() {
  return <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[9px] text-violet-200">当前</span>
}

export function CaseSummary({
  caseName,
  caseType,
  createdAt,
  branchCount,
  active,
  caseId,
  showCaseId = false,
  className,
}: {
  caseName?: string | null
  caseType: string
  createdAt: string
  branchCount: number
  /** 是否为当前正在玩的案件 */
  active?: boolean
  /** 案件 id；showCaseId 时显示前 18 位 */
  caseId?: string | null
  /** 是否显示短 caseId（设置页用，档案弹窗不显示） */
  showCaseId?: boolean
  className?: string
}) {
  return (
    <div className={className ?? 'min-w-0'}>
      <div className="flex items-center gap-2 text-sm text-slate-200">
        <span className="truncate">{caseName || '未命名案件'}</span>
        {active && <CurrentCaseBadge />}
      </div>
      <div className="mt-0.5 text-[10px] text-slate-500">
        {caseTypeLabel(caseType)} · {formatDateTime(createdAt)} · {branchCount} 条分支
        {showCaseId && caseId && <span className="font-mono text-slate-600"> · {caseId.slice(0, 18)}</span>}
      </div>
    </div>
  )
}
