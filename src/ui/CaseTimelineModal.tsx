import { useEffect, useMemo, useRef, useState } from 'react'
import { useGameStore, checkpointStore } from '../store'
import { ModalFrame } from './ModalFrame'
import { Icon } from './Icon'

function checkpointLabel(kind: string, turnNumber: number): string {
  if (kind === 'turn_before') return '回合 ' + turnNumber + ' · 行动前'
  if (kind === 'turn_after') return '回合 ' + turnNumber + ' · 响应后'
  if (kind === 'fork') return '分支起点 · 回合 ' + turnNumber
  if (kind === 'opening') return '开场'
  if (kind === 'reasoning') return '推理复盘'
  if (kind === 'accuse') return '最终指控'
  return kind
}

export function CaseTimelinePanel({ onClose }: { onClose?: () => void }) {
  const caseInstanceId = useGameStore((s) => s.caseInstanceId)
  const branchId = useGameStore((s) => s.branchId)
  const turnCount = useGameStore((s) => s.session.state.turnCount)
  const branchFromCheckpoint = useGameStore((s) => s.branchFromCheckpoint)
  const switchBranch = useGameStore((s) => s.switchBranch)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(caseInstanceId)
  const [refreshKey, setRefreshKey] = useState(0)
  const [importMsg, setImportMsg] = useState('')
  const importRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => { if (caseInstanceId) setSelectedCaseId(caseInstanceId) }, [caseInstanceId])
  const cases = useMemo(() => checkpointStore.listCases(), [caseInstanceId, turnCount, refreshKey])
  const activeCaseId = selectedCaseId ?? caseInstanceId ?? cases[0]?.caseInstanceId ?? null
  // turnCount 变化触发重新读取内存树;没有当前局时也允许查看持久化的历史案件
  const record = useMemo(() => activeCaseId ? checkpointStore.getCase(activeCaseId) : null, [activeCaseId, turnCount, refreshKey])
  const journal = useMemo(() => activeCaseId ? checkpointStore.getJournal(activeCaseId) : [], [activeCaseId, turnCount])
  const selected = selectedId && record ? record.branches.flatMap((b) => b.runs.flatMap((r) => r.checkpoints)).find((cp) => cp.checkpointId === selectedId) : null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div>
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200"><Icon name="network" size={16} />案件版本</h3>
          <p className="mt-0.5 text-[11px] text-slate-500">同一案件下的时间线；每个回合都有行动前/响应后快照</p>
          {importMsg && <p className="mt-1 text-[10px] text-amber-300/80">{importMsg}</p>}
          {cases.length > 1 && (
            <select value={activeCaseId ?? ''} onChange={(e) => { setSelectedCaseId(e.target.value); setSelectedId(null) }} className="mt-2 max-w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300">
              {cases.map((c) => <option key={c.caseInstanceId} value={c.caseInstanceId}>{c.caseName} · {c.branches.length} 分支</option>)}
            </select>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {record && activeCaseId && (
            <button
              onClick={() => {
                const exported = checkpointStore.exportCase(activeCaseId)
                if (!exported) return
                const blob = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json;charset=utf-8' })
                const a = document.createElement('a')
                a.href = URL.createObjectURL(blob)
                a.download = (record.caseName || 'case') + '-journal-' + new Date().toISOString().slice(0, 10) + '.json'
                a.click()
                URL.revokeObjectURL(a.href)
              }}
              className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-violet-300"
            >导出唯一记录</button>
          )}
          <label className="cursor-pointer rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-violet-300">
            导入记录
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (!file) return
                try {
                  const payload = JSON.parse(await file.text())
                  const imported = checkpointStore.importCase(payload)
                  setSelectedCaseId(imported.caseInstanceId)
                  setSelectedId(null)
                  setRefreshKey((n) => n + 1)
                  setImportMsg('已导入：' + imported.caseName + ' · ' + (imported.journal?.length ?? 0) + ' 条记录')
                } catch (err) {
                  setImportMsg('导入失败：' + (err instanceof Error ? err.message : String(err)))
                }
              }}
            />
          </label>
          {onClose && <button onClick={onClose} className="rounded px-2 py-1 text-xs text-slate-500 hover:text-slate-200">关闭</button>}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {!record ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-sm text-slate-500">本局还没有建立案件快照。生成真相并进入调查后会自动出现。</div>
        ) : (
          <div className="space-y-4">
            <details open className="rounded-xl border border-slate-800 bg-slate-950/45">
              <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-300">
                唯一记录 · journal（{journal.length} 条）
                <span className="ml-2 font-normal text-[10px] text-slate-500">玩家输入 + AI 正文，按顺序追加</span>
              </summary>
              <div className="max-h-64 space-y-1.5 overflow-y-auto border-t border-slate-800/80 p-3">
                {journal.length === 0 ? (
                  <div className="text-[11px] text-slate-500">还没有正文记录；进入开场后会自动出现。</div>
                ) : journal.map((entry) => (
                  <div key={entry.seq} className="rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-1.5">
                    <div className="flex items-center gap-2 text-[10px] text-slate-500">
                      <span className="tabular-nums">#{entry.seq}</span>
                      <span>回合 {entry.turnNumber}</span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">{entry.kind}</span>
                    </div>
                    <div className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-slate-300">{entry.player}</div>
                    {entry.body && <div className="mt-1 whitespace-pre-wrap break-words text-[11px] leading-5 text-slate-400">{entry.body}</div>}
                  </div>
                ))}
              </div>
            </details>
            {record.branches.map((branch, bi) => (
              <section key={branch.branchId} className="rounded-xl border border-slate-800 bg-slate-950/45">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10px] text-violet-200">{bi === 0 ? '原始分支' : '分支 ' + (bi + 1)}</span>
                    <span className="text-xs text-slate-400">{branch.title}</span>
                    {branch.branchId === branchId ? <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">当前</span> : <button onClick={() => { switchBranch(branch.branchId); onClose?.() }} className="rounded-md border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:text-violet-300">切换到此分支</button>}
                  </div>
                  <span className="text-[10px] text-slate-500">{branch.runs.flatMap((r) => r.checkpoints).length} 个快照</span>
                </div>
                <div className="space-y-1.5 p-3">
                  {branch.runs.flatMap((run) => run.checkpoints).map((cp) => (
                    <div key={cp.checkpointId} className="flex items-stretch gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 transition hover:border-violet-500/40">
                      <button onClick={() => setSelectedId(cp.checkpointId)} className="min-w-0 flex-1 px-3 py-2 text-left">
                        <span className="text-xs text-slate-300">{checkpointLabel(cp.kind, cp.turnNumber)}</span>
                        <span className="ml-2 text-[10px] text-slate-600">{new Date(cp.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                        <span className="block truncate text-[11px] text-slate-500">{cp.state.lastAction || cp.state.lastText.slice(0, 60) || '无正文'}</span>
                        <span className="mt-0.5 block text-[10px] tabular-nums text-slate-600">AP {cp.state.ap} · 线索 {cp.state.clues.length}</span>
                      </button>
                      <button
                        onClick={() => {
                          if (!window.confirm('从这里新建分支？原分支会保留，新分支从该快照继续。')) return
                          branchFromCheckpoint(cp.checkpointId)
                          onClose?.()
                        }}
                        className="shrink-0 self-center rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-300 hover:bg-violet-500/10"
                      >
                        从这里分支
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
      {selected && (
        <div className="max-h-[28%] overflow-y-auto border-t border-slate-800 bg-slate-950/80 px-5 py-3">
          <div className="mb-1 flex items-center justify-between"><span className="text-xs font-semibold text-amber-200">{checkpointLabel(selected.kind, selected.turnNumber)}</span><button onClick={() => setSelectedId(null)} className="text-[11px] text-slate-500">收起</button></div>
          <div className="whitespace-pre-wrap text-xs leading-6 text-slate-300">{selected.state.lastText || selected.state.lastAction || '无正文'}</div>
        </div>
      )}
    </div>
  )
}

export function CaseTimelineModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/90 backdrop-blur-md">
      <CaseTimelinePanel onClose={onClose} />
    </ModalFrame>
  )
}
