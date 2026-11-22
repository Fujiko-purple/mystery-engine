/**
 * 案件时间线的快照轴。
 *
 * 案件/分支的浏览、切换、删除都在左侧栏的案件文件夹里；
 * 这里只负责把「当前分支」的快照画成一条时间线。
 */

import { Fragment } from 'react'
import { Icon, type IconName } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import type { JournalViewEntry } from '../runtime/checkpoints'
import { checkpointStepLabel } from './step-display'
import { stepIcon } from '../domain/stage-meta'
import { formatTimeOfDay } from './format'
import type { TimelineRow } from './timeline-rows'
import { canBranchFromStep } from './story-helpers'

export interface SnapshotTimelineProps {
  /** 已按「祖先继承 + 本分支自有」拼好的完整时间线 */
  rows: readonly TimelineRow[]
  journal: readonly JournalViewEntry[]
  selectedTurnId: string | null
  onToggle: (turnId: string) => void
  /**
   * 从这条快照新建分支（结局后「从关键回合分支」的入口）。不传就不显示按钮。
   * 继承行也可以分支：branchFromCheckpoint 会到父分支里找这条快照。
   */
  onBranch?: (row: TimelineRow) => void
  /** 当前分支还在生成时禁用分支按钮 */
  branchDisabled?: boolean
}

/** 右侧快照轴：点击哪条，哪条下面内联展开正文；继承行灰显并标注父分支。 */
export function SnapshotTimeline({ rows, journal, selectedTurnId, onToggle, onBranch, branchDisabled = false }: SnapshotTimelineProps) {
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
                <Icon name={stepIcon(item.stepType) as IconName} size={12} />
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
                      <span className="text-[10px] text-slate-600">{formatTimeOfDay(item.createdAt)}</span>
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
                  {onBranch && canBranchFromStep(item.stepType) && (
                    <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-slate-800/70 pt-2.5">
                      <span className="text-[10px] text-slate-600">{branchDisabled ? '当前分支还在生成，结束后再分支' : '当前分支会完整保留'}</span>
                      <button
                        type="button"
                        data-timeline-branch
                        disabled={branchDisabled}
                        onClick={() => onBranch(row)}
                        className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-[11px] text-violet-200 transition hover:bg-violet-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Icon name="branch" size={12} />
                        从这里分支
                      </button>
                    </div>
                  )}
                </div>
              )}
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
}