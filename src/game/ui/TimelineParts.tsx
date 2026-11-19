import { Fragment } from 'react'
import type { CaseRef, CheckpointStepType } from '../domain/checkpoint'
import type { BranchSummary, JournalViewEntry } from '../runtime/checkpoints'
import { Icon, type IconName } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import type { BranchTreeNode } from './branch-display'
import { branchStatusDotClass, branchStatusLabel } from './branch-display'
import { checkpointStepLabel } from './step-display'
import type { TimelineRow } from './timeline-rows'

/* ------------------------------------------------------------------ */
/* 案件栏                                                              */
/* ------------------------------------------------------------------ */

export interface CaseRailProps {
  cases: readonly CaseRef[]
  activeCaseId: string | null
  branchCounts: Readonly<Record<string, number>>
  busy: boolean
  onSelect: (caseInstanceId: string) => void
}

/** 左侧案件栏：只负责列案件与切换；生成中禁用，避免切走正在落盘的分支。 */
export function CaseRail({ cases, activeCaseId, branchCounts, busy, onSelect }: CaseRailProps) {
  return (
    <div className="space-y-1 p-2">
      {cases.length === 0 && <p className="px-2 py-3 text-[10px] text-slate-600">还没有存档案件。</p>}
      {cases.map((item) => {
        const active = item.caseInstanceId === activeCaseId
        return (
          <button
            key={item.caseInstanceId}
            type="button"
            data-case-chip
            disabled={busy}
            aria-current={active ? 'true' : undefined}
            onClick={() => onSelect(item.caseInstanceId)}
            className={cx(
              'w-full rounded-lg border-l-2 px-2.5 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-50',
              active
                ? 'border-amber-400 bg-amber-400/10'
                : 'border-transparent hover:bg-slate-900/60',
            )}
          >
            <div className="flex items-center gap-2">
              <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', active ? 'bg-amber-300' : 'bg-slate-600')} />
              <span className="truncate text-[11px] text-slate-200">{item.caseName}</span>
            </div>
            <div className="mt-1 pl-3.5 text-[9px] text-slate-500">
              {branchCounts[item.caseInstanceId] ?? 0} 分支 · {item.caseType}
            </div>
          </button>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 分支树                                                              */
/* ------------------------------------------------------------------ */

export interface BranchTreeProps {
  nodes: readonly BranchTreeNode<BranchSummary>[]
  activeBranchId: string | null
  busy: boolean
  onSelect: (branchId: string) => void
}

/** 分支树：缩进 + 连接线表达父子关系；当前分支用左侧琥珀线，不用整块胶囊。 */
export function BranchTree({ nodes, activeBranchId, busy, onSelect }: BranchTreeProps) {
  if (nodes.length === 0) return <p className="px-2 py-3 text-[10px] text-slate-600">还没有分支。</p>
  return <ul className="space-y-0.5">{nodes.map((node) => <BranchNodeItem key={node.branch.branchId} node={node} activeBranchId={activeBranchId} busy={busy} onSelect={onSelect} />)}</ul>
}

function BranchNodeItem({
  node,
  activeBranchId,
  busy,
  onSelect,
}: {
  node: BranchTreeNode<BranchSummary>
  activeBranchId: string | null
  busy: boolean
  onSelect: (branchId: string) => void
}) {
  const branch = node.branch
  const active = branch.branchId === activeBranchId
  return (
    <li>
      <button
        type="button"
        data-branch-node
        data-branch-id={branch.branchId}
        disabled={busy}
        aria-current={active ? 'true' : undefined}
        title={branchStatusLabel(branch.status) + ' · ' + branch.branchId}
        onClick={() => onSelect(branch.branchId)}
        className={cx(
          'flex w-full items-center gap-1.5 rounded-md border-l-2 px-2 py-1.5 text-left text-[10px] transition disabled:cursor-not-allowed disabled:opacity-50',
          active
            ? 'border-amber-400 bg-amber-400/10 text-amber-100'
            : 'border-transparent text-slate-400 hover:bg-slate-900/60 hover:text-slate-200',
        )}
      >
        <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', branchStatusDotClass(branch.status))} aria-hidden="true" />
        <span className="truncate">{node.label}</span>
        <span className="sr-only">{branchStatusLabel(branch.status)}</span>
      </button>
      {node.children.length > 0 && (
        <ul className="ml-2 space-y-0.5 border-l border-slate-800/80 pl-2">
          {node.children.map((child) => <BranchNodeItem key={child.branch.branchId} node={child} activeBranchId={activeBranchId} busy={busy} onSelect={onSelect} />)}
        </ul>
      )}
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* 快照轴                                                              */
/* ------------------------------------------------------------------ */

/** 时间线每一类断点各用一种图标，和过程抽屉的阶段图标保持同一套语义。 */
const STEP_ICON: Record<CheckpointStepType, IconName> = {
  scene_select: 'map',
  truth_locked: 'book-open',
  opening: 'door',
  action: 'scroll',
  reasoning: 'brain',
  accuse: 'scale',
  failed_accusation: 'gavel',
}

export interface SnapshotTimelineProps {
  /** 已按「祖先继承 + 本分支自有」拼好的完整时间线 */
  rows: readonly TimelineRow[]
  journal: readonly JournalViewEntry[]
  selectedTurnId: string | null
  onToggle: (turnId: string) => void
}

/** 右侧快照轴：点击哪条，哪条下面内联展开正文；继承行灰显并标注父分支。 */
export function SnapshotTimeline({ rows, journal, selectedTurnId, onToggle }: SnapshotTimelineProps) {
  if (rows.length === 0) {
    return <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-sm text-slate-500">当前分支还没有快照。</p>
  }
  const firstOwnIndex = rows.findIndex((row) => !row.inherited)
  return (
    <ol className="relative space-y-2 before:absolute before:bottom-3 before:left-[13px] before:top-3 before:w-px before:bg-slate-800">
      {rows.map((row, index) => {
        const item = row.checkpoint
        const entry = journal.find((record) => record.turnId === item.turnId) ?? null
        const isOpen = selectedTurnId === item.turnId
        const inherited = row.inherited
        return (
          <Fragment key={item.turnId}>
            {index === firstOwnIndex && firstOwnIndex > 0 && (
              <li data-timeline-branch-start className="relative flex items-center gap-2 pl-8 text-[10px] text-amber-200/80">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-300" aria-hidden="true" />
                本分支起点 · {checkpointStepLabel(item.stepType, item.turnNumber)}（以上 {firstOwnIndex} 条继承自父分支）
              </li>
            )}
            <li className="relative pl-8">
              <span className={cx(
                'absolute left-0 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-slate-900',
                inherited ? 'border-slate-800 text-slate-600' : 'border-slate-700 text-slate-400',
              )}>
                <Icon name={STEP_ICON[item.stepType] ?? 'scroll'} size={12} />
              </span>
              <button
                type="button"
                data-timeline-checkpoint
                data-timeline-inherited={inherited ? 'true' : undefined}
                onClick={() => onToggle(item.turnId)}
                aria-expanded={isOpen}
                title={inherited ? '来自父分支「' + (row.branchTitle || '父分支') + '」' : undefined}
                className={cx(
                  'w-full rounded-xl border px-3 py-2.5 text-left transition',
                  inherited
                    ? (isOpen ? 'border-amber-400/20 bg-amber-400/[0.03]' : 'border-slate-800/60 bg-slate-950/20 hover:border-slate-700')
                    : (isOpen ? 'border-amber-400/30 bg-amber-400/5' : 'border-slate-800/80 bg-slate-950/30 hover:border-slate-700 hover:bg-slate-900/50'),
                )}
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={cx('text-xs', inherited ? 'text-slate-400' : 'text-slate-300')}>{checkpointStepLabel(item.stepType, item.turnNumber)}</span>
                      <span className="text-[10px] text-slate-600">{new Date(item.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                      <span className="text-[9px] text-slate-600">证据 {Object.keys(item.gameState.discoveredEvidence).length}</span>
                      {inherited && (
                        <span className="rounded border border-slate-700/80 px-1 text-[9px] text-slate-500">
                          继承 · {row.branchTitle || '父分支'}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[11px] text-slate-500">{item.actionSummary || '无摘要'}</div>
                  </div>
                  <span className="shrink-0 pt-0.5 text-[9px] text-slate-600">{isOpen ? '收起' : '查看'}</span>
                </div>
              </button>
              {isOpen && (
                <div data-timeline-detail className="mt-1 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-3">
                  {entry ? (
                    <>
                      <div className="text-[10px] text-amber-200">唯一记录 · {entry.turnId}</div>
                      {entry.playerInput && <div className="mt-2 whitespace-pre-wrap text-xs leading-6 text-slate-400"><span className="text-slate-600">玩家：</span>{entry.playerInput}</div>}
                      <div className="mt-1 whitespace-pre-wrap text-xs leading-6 text-slate-300">{entry.narratorBody}</div>
                    </>
                  ) : <div className="text-[11px] text-slate-500">这条快照没有对应的正文记录。</div>}
                </div>
              )}
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}