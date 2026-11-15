import { useMemo, useState } from 'react'
import { useGameStore, checkpointStore } from '../store'
import { ModalFrame } from './ModalFrame'
import { Icon } from './Icon'

export function CaseTimelineModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const caseInstanceId = useGameStore((s) => s.caseInstanceId)
  const branchId = useGameStore((s) => s.branchId)
  const turnCount = useGameStore((s) => s.session.state.turnCount)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // turnCount 变化触发重新读取内存树
  const record = useMemo(() => caseInstanceId ? checkpointStore.getCase(caseInstanceId) : null, [caseInstanceId, turnCount])
  const selected = selectedId && record ? record.branches.flatMap((b) => b.runs.flatMap((r) => r.checkpoints)).find((cp) => cp.checkpointId === selectedId) : null
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/90 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div>
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200"><Icon name="network" size={16} />案件版本</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">同一案件下的时间线；每个回合都有行动前/响应后快照</p>
        </div>
        <button onClick={onClose} className="rounded px-2 py-1 text-xs text-slate-500 hover:text-slate-200">关闭</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {!record ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-sm text-slate-500">本局还没有建立案件快照。生成真相并进入调查后会自动出现。</div>
        ) : (
          <div className="space-y-4">
            {record.branches.map((branch, bi) => (
              <section key={branch.branchId} className="rounded-xl border border-slate-800 bg-slate-950/45">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10px] text-violet-200">{bi === 0 ? '原始分支' : '分支 ' + (bi + 1)}</span>
                    <span className="text-xs text-slate-400">{branch.title}</span>
                    {branch.branchId === branchId && <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">当前</span>}
                  </div>
                  <span className="text-[10px] text-slate-500">{branch.runs.flatMap((r) => r.checkpoints).length} 个快照</span>
                </div>
                <div className="space-y-1.5 p-3">
                  {branch.runs.flatMap((run) => run.checkpoints).map((cp) => (
                    <button key={cp.checkpointId} onClick={() => setSelectedId(cp.checkpointId)} className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-800/70 bg-slate-900/30 px-3 py-2 text-left transition hover:border-violet-500/40">
                      <span className="min-w-0">
                        <span className="text-xs text-slate-300">{cp.kind === 'turn_before' ? '回合 ' + cp.turnNumber + ' · 行动前' : cp.kind === 'turn_after' ? '回合 ' + cp.turnNumber + ' · 响应后' : cp.kind}</span>
                        <span className="ml-2 text-[10px] text-slate-600">{new Date(cp.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span className="block truncate text-[11px] text-slate-500">{cp.state.lastAction || cp.state.lastText.slice(0, 60) || '无正文'}</span>
                      </span>
                      <span className="shrink-0 text-[10px] tabular-nums text-slate-500">AP {cp.state.ap} · 线索 {cp.state.clues.length}</span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      {selected && (
        <div className="max-h-[28%] overflow-y-auto border-t border-slate-800 bg-slate-950/80 px-5 py-3">
          <div className="mb-1 flex items-center justify-between"><span className="text-xs font-semibold text-amber-200">{selected.kind} · 回合 {selected.turnNumber}</span><button onClick={() => setSelectedId(null)} className="text-[11px] text-slate-500">收起</button></div>
          <div className="whitespace-pre-wrap text-xs leading-6 text-slate-300">{selected.state.lastText || selected.state.lastAction || '无正文'}</div>
        </div>
      )}
    </ModalFrame>
  )
}
