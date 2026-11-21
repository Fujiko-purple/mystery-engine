/**
 * 设置 · 档案（案件快照列表 / 继续 / 导出 / 导入）。从 SettingsPanels.tsx 原样拆出。
 */

import { useState } from 'react'
import { useGameStore } from '../../store'
import { ConfirmDialog } from '../ConfirmDialog'
import { branchStatusLabel } from '../branch-display'
import { stepLabel } from '../step-display'
import { buildTimelineRows } from '../timeline-rows'
import { PanelHeader } from './shared'

/** 档案：案件快照列表 / 继续 / 导出 / 导入。 */
export function SettingsVersions() {
  const session = useGameStore((s) => s.session)
  const branch = useGameStore((s) => s.branch)
  const switchBranch = useGameStore((s) => s.switchBranch)
  const caseId = session.caseInstanceId
  const instance = caseId ? session.store.getCase(caseId) : null
  const branches = caseId ? session.store.listBranches(caseId) : []
  const currentBranch = instance && session.branchId ? instance.branches[session.branchId] : null
  const inheritedCount = caseId && session.branchId
    ? buildTimelineRows({
        branches,
        currentBranchId: session.branchId,
        getCheckpoints: (branchId) => session.store.getCheckpoints(caseId, branchId),
      }).inheritedCount
    : 0
  const checkpoints = currentBranch?.checkpoints ?? session.checkpoints
  /** 分支行显示精确失败原因：取该分支最后一个快照的 ending.outcome。 */
  function endingOutcomeOf(branchId: string): string | undefined {
    if (!caseId) return undefined
    const list = session.store.getCheckpoints(caseId, branchId)
    return list[list.length - 1]?.gameState.ending?.outcome
  }
  const [pendingBranch, setPendingBranch] = useState<{ turnId: string; title: string } | null>(null)
  return (
    <div>
      <PanelHeader title="案件版本" desc="当前案件的分支与快照；任意快照都能开新分支，原分支保留。" icon="network" />
      {!instance ? (
        <p className="rounded-xl border border-dashed border-slate-800 px-3 py-10 text-center text-xs text-slate-500">本局还没有案件快照。生成蓝图并进入调查后会自动出现。</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {branches.map((item, index) => (
              <button
                key={item.branchId}
                type="button"
                onClick={() => switchBranch(item.branchId)}
                className={
                  'rounded-full border px-2.5 py-1 text-[10px] transition ' +
                  (item.branchId === session.branchId ? 'border-amber-400/50 bg-amber-400/10 text-amber-200' : 'border-slate-700 text-slate-400 hover:text-slate-200')
                }
              >
                {item.title || (index === 0 ? '原始分支' : '分支 ' + (index + 1))} · {branchStatusLabel(item.status, endingOutcomeOf(item.branchId))}
              </button>
            ))}
          </div>
          <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40">
            <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-slate-500">当前分支 · {checkpoints.length} 个快照{inheritedCount > 0 ? ' · 另有 ' + inheritedCount + ' 条继承自父分支（需切到父分支才能从那里分叉）' : ''}</div>
            {checkpoints.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-slate-500">当前分支还没有快照。</p>
            ) : (
              <ul className="space-y-1.5 p-3">
                {checkpoints.map((item) => (
                  <li key={item.turnId} className="flex items-stretch gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30">
                    <div className="min-w-0 flex-1 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                        <span>{stepLabel(item.stepType)}</span>
                        <span className="text-slate-600">·</span>
                        <span className="tabular-nums text-slate-500">第 {item.turnNumber} 回合</span>
                        <span className="truncate text-[10px] text-slate-600">{item.turnId}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-slate-500">{item.actionSummary || '无摘要'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingBranch({ turnId: item.turnId, title: '从 ' + (item.actionSummary.slice(0, 14) || '历史节点') + ' 分支' })}
                      className="shrink-0 self-center rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-300 transition hover:bg-violet-500/10"
                    >
                      从这里分支
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(pendingBranch)}
        title="新建分支"
        message={pendingBranch ? '从「' + (pendingBranch.title.replace(/^从 /, '').replace(/ 分支$/, '') || '该节点') + '」新建分支？原分支会完整保留。' : ''}
        confirmLabel="新建分支"
        tone="primary"
        onConfirm={() => { if (!pendingBranch) return; branch(pendingBranch.turnId, pendingBranch.title); setPendingBranch(null) }}
        onCancel={() => setPendingBranch(null)}
      />
    </div>
  )
}
