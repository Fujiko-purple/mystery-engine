import { useRef, useState } from 'react'
import { useGameStore } from '../store'
import { useShellStore } from './shell-store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { ConfirmDialog } from './ConfirmDialog'
import { branchDisplayLabel, branchStatusLabel, shortBranchId } from './branch-display'
import { stepLabel } from './step-display'
import { loadHistoryLimit, saveHistoryLimit } from '../runtime/history-settings'
import { downloadText } from './download'
import { CaseSummary } from './CaseSummary'
import { branchRows, branchSubtreeIds } from './case-meta'


export function ArchiveModal({ open, onClose, onTimeline, onReview }: { open: boolean; onClose: () => void; onTimeline?: () => void; onReview?: (caseId: string, branchId: string) => void }) {
  const session = useGameStore((s) => s.session)
  const loadCase = useGameStore((s) => s.loadCase)
  const deleteCase = useGameStore((s) => s.deleteCase)
  // 案件被删除/改名后要重读清单
  const casesRevision = useGameStore((s) => s.casesRevision)
  const recordArchive = useGameStore((s) => s.recordArchive)
  const bumpCases = useGameStore((s) => s.bumpCases)
  const openSettings = useShellStore((s) => s.openSettings)
  const fileRef = useRef<HTMLInputElement>(null)
  const [, setRefresh] = useState(0)
  const [historyLimit, setHistoryLimit] = useState(() => loadHistoryLimit())
  const [historyDraft, setHistoryDraft] = useState(() => { const value = loadHistoryLimit(); return value === 0 ? '' : String(value) })
  const [expandedCase, setExpandedCase] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ caseId: string; caseName: string; branchId: string; title: string; subtreeSize: number; deletesCase: boolean } | null>(null)
  const [renaming, setRenaming] = useState<{ caseId: string; branchId: string; value: string } | null>(null)
  const [storageNote, setStorageNote] = useState('')
  if (!open) return null
  void casesRevision
  const cases = session.store.listCases()
  const storageKb = Math.round(session.store.getStorageBytes() / 1024)
  function saveRename() {
    if (!renaming) return
    try {
      session.store.renameBranch(renaming.caseId, renaming.branchId, renaming.value)
      bumpCases()
      setRenaming(null)
      setRefresh((n) => n + 1)
    } catch (error) {
      alert('重命名失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  function commitHistoryLimit(): void {
    const raw = historyDraft.trim()
    const next = saveHistoryLimit(raw === '' ? 0 : Number(raw))
    setHistoryLimit(next)
    setHistoryDraft(next === 0 ? '' : String(next))
    setStorageNote(next === 0 ? '历史避重：读取全部档案' : '历史避重：最多读取最近 ' + next + ' 个案件')
  }
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="archive-card surface-side flex h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--line)]">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div><h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="archive" size={16} />案件档案</h3><p className="mt-1 text-[11px] text-slate-500">本机保存的案件与分支；可导出 JSON 携带到另一台机器。本地约 {storageKb} KB{storageKb > 3500 ? ' · 接近浏览器上限，建议导出后删除旧分支' : ''}</p>{storageNote && <p className="mt-0.5 text-[10px] text-emerald-300/80">{storageNote}</p>}</div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => { onClose(); openSettings('archive') }} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] text-slate-400 hover:text-slate-200" title="只看玩到结局的案件">总档案 →</button>
          <button type="button" onClick={() => { const result = session.store.compactAll(); bumpCases(); setRefresh((n) => n + 1); setStorageNote(result.before > result.after ? '已清理 ' + Math.max(0, Math.round((result.before - result.after) / 1024)) + ' KB 未引用记录' : '没有可清理的未引用记录') }} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] text-slate-400 hover:text-slate-200" title="清理已删除分支留下的未引用 journal / state 槽位">清理</button>
          <label className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] text-slate-400 hover:text-slate-200">导入<input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; try { const parsed = JSON.parse(await file.text()); session.store.importCase(parsed); bumpCases(); setRefresh((n) => n + 1) } catch (error) { alert('导入失败：' + (error instanceof Error ? error.message : String(error))) } }} /></label>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/70 px-5 py-2 text-[10px] text-slate-500">
        <span className="font-medium text-slate-400">历史避重范围</span>
        <input
          type="number"
          min={0}
          value={historyDraft}
          onChange={(event) => setHistoryDraft(event.target.value)}
          onBlur={commitHistoryLimit}
          onKeyDown={(event) => { if (event.key === 'Enter') commitHistoryLimit() }}
          placeholder="全部"
          className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-right tabular-nums text-slate-200 outline-none"
        />
        <span>{historyLimit === 0 ? '不填 = 全部' : '最多读取最近 ' + historyLimit + ' 个'} · 只影响新开局参考，不删除档案</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {cases.length === 0 ? <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-sm text-slate-500">还没有已保存的案件。</p> : (
          <ul className="space-y-2">{cases.map((item) => {
            const instance = session.store.getCase(item.caseInstanceId)
            const rows = branchRows(session.store, item.caseInstanceId)
            const expanded = expandedCase === item.caseInstanceId
            return (
              <li key={item.caseInstanceId} className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setExpandedCase(expanded ? null : item.caseInstanceId)}
                  aria-expanded={expanded}
                  title={expanded ? '收起分支' : '展开分支'}
                  className="flex w-full flex-wrap items-center justify-between gap-3 rounded-lg px-1 py-0.5 text-left transition hover:bg-slate-900/50"
                >
                  <CaseSummary
                    caseName={item.caseName}
                    caseType={item.caseType}
                    createdAt={item.createdAt}
                    branchCount={rows.length}
                    active={item.caseInstanceId === session.caseInstanceId}
                  />
                  <span className="shrink-0 text-[10px] text-slate-500">{expanded ? '▴ 收起' : '▾ 查看分支'}</span>
                </button>
                {expanded && (
                  <div className="mt-2 space-y-1.5 border-t border-slate-800/70 pt-2">
                    {rows.map((branch) => {
                      const parentTitle = branch.parentBranchId
                        ? rows.find((parent) => parent.branchId === branch.parentBranchId)?.title
                        : undefined
                      const branchLabel = branchDisplayLabel(branch.title, parentTitle, item.caseName)
                      const active = branch.branchId === instance?.activeBranchId
                      const doomedIds = branchSubtreeIds(rows, branch.branchId)
                      const hasChildren = doomedIds.length > 1
                      // 删到最后一个分支时等于删掉整个案件（含存档目录），不再禁用按钮
                      const deletesCase = doomedIds.length === rows.length
                      const isRenaming = renaming?.caseId === item.caseInstanceId && renaming.branchId === branch.branchId
                      return (
                        <div key={branch.branchId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-1.5">
                          <div className="min-w-0 flex-1">
                            {isRenaming ? (
                              <input
                                autoFocus
                                value={renaming.value}
                                onChange={(event) => setRenaming({ ...renaming, value: event.target.value })}
                                onKeyDown={(event) => { if (event.key === 'Enter') saveRename(); if (event.key === 'Escape') setRenaming(null) }}
                                className="w-full rounded-md border border-violet-500/40 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 outline-none focus:border-violet-400"
                              />
                            ) : (
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                                {active && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                                <span className="truncate">{branchLabel}</span>
                                {active && <span className="text-[9px] text-emerald-300">当前</span>}
                              </div>
                            )}
                            <div className="mt-0.5 text-[9px] text-slate-600">
                              {branchStatusLabel(branch.status, branch.outcome)} · {branch.checkpointCount} 个快照 · {branch.forkedFromTurn ? '从历史节点分支' : branch.parentBranchId ? '从开场前分支' : '根分支'} · <span className="font-mono text-slate-500" title={branch.branchId}>{shortBranchId(branch.branchId)}</span>
                              <span className="ml-1 text-slate-500">{branch.lastStepType ? '最后：' + stepLabel(branch.lastStepType) + ' · 第' + branch.turn + '回合' : '尚无快照'}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {isRenaming ? (
                              <>
                                <button type="button" onClick={saveRename} className="rounded-md bg-violet-600 px-2 py-1 text-[10px] text-white hover:bg-violet-500">保存</button>
                                <button type="button" onClick={() => setRenaming(null)} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">取消</button>
                              </>
                            ) : (
                              <>
                                {(branch.status === 'win' || branch.status === 'lose' || branch.status === 'social_fail') && onReview && (
                                  <button type="button" onClick={() => { onReview(item.caseInstanceId, branch.branchId); onClose() }} className="rounded-md border border-amber-500/30 px-2 py-1 text-[10px] text-amber-200 hover:bg-amber-500/10">剧情回顾</button>
                                )}
                                <button type="button" onClick={() => { loadCase(item.caseInstanceId, branch.branchId); onClose() }} className="rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/10">继续此分支</button>
                                <button type="button" onClick={() => { loadCase(item.caseInstanceId, branch.branchId); onClose(); onTimeline?.() }} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200" title="切换到该分支并查看时间线">时间线</button>
                                <button type="button" onClick={() => setRenaming({ caseId: item.caseInstanceId, branchId: branch.branchId, value: branch.title || item.caseName })} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">重命名</button>
                                <button type="button" onClick={() => { const json = session.store.exportBranchJson(item.caseInstanceId, branch.branchId); recordArchive(branch.title || item.caseName, { caseInstanceId: item.caseInstanceId, branchId: branch.branchId }); downloadText((branch.title || item.caseName) + '.json', json) }} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">导出</button>
                                <button
                                  type="button"
                                  title={deletesCase
                                    ? '这是该案最后一个分支：删除会连同整个案件与存档目录一起删除'
                                    : hasChildren ? '删除该分支及其 ' + (doomedIds.length - 1) + ' 个子分支'
                                      : active ? '删除当前分支并回到父分支' : '删除该分支'}
                                  onClick={() => setPendingDelete({ caseId: item.caseInstanceId, caseName: item.caseName, branchId: branch.branchId, title: branch.title || item.caseName, subtreeSize: doomedIds.length, deletesCase })}
                                  className="rounded-md border border-red-500/30 px-2 py-1 text-[10px] text-red-300 hover:bg-red-500/10"
                                >删除</button>
                              </>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </li>
            )
          })}</ul>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.deletesCase ? '删除整个案件？' : '删除分支？'}
        message={pendingDelete
          ? pendingDelete.deletesCase
            ? '「' + pendingDelete.title + '」是该案最后一个分支：删除会连同整个案件「' + pendingDelete.caseName + '」及其存档目录一起删除。此操作不可撤销。'
            : '「' + pendingDelete.title + '」' + (pendingDelete.subtreeSize > 1 ? '及其 ' + (pendingDelete.subtreeSize - 1) + ' 个子分支' : '') + '会从档案中移除；案件和其他分支保留。此操作不可撤销。'
          : ''}
        confirmLabel={pendingDelete?.deletesCase ? '删除案件' : '删除分支'}
        onConfirm={() => {
          if (!pendingDelete) return
          try {
            if (pendingDelete.deletesCase) {
              // 最后一个分支 = 整个案件：走删案件（连带存档目录与浏览器副本）
              void deleteCase(pendingDelete.caseId)
              setPendingDelete(null)
              return
            }
            const caseRows = branchRows(session.store, pendingDelete.caseId)
            const deletingActive = branchSubtreeIds(caseRows, pendingDelete.branchId).includes(session.branchId ?? '')
              || pendingDelete.branchId === session.branchId
            session.store.deleteBranch(pendingDelete.caseId, pendingDelete.branchId, { cascade: true })
            bumpCases()
            if (deletingActive) loadCase(pendingDelete.caseId)
            setRefresh((n) => n + 1)
            setPendingDelete(null)
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </ModalFrame>
  )
}