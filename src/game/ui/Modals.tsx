import { useRef, useState } from 'react'
import { useV4Store } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { buildRunJournal, formatDuration, summarizeRun, toHumanTimeline } from '../governance/journal'
import { StageTraceDetails, processEntryFromCall } from './ProcessTraceDetails'
import { ConfirmDialog } from './ConfirmDialog'

const BRANCH_STATUS_LABEL: Record<string, string> = { active: '进行中', win: '已破案', lose: '裁决失败', social_fail: '调查中断', abandoned: '已放弃' }

const OUTCOME_META: Record<string, { title: string; icon: 'trophy' | 'moon' | 'door' | 'alert'; color: string; desc: string }> = {
  win: { title: '真相大白', icon: 'trophy', color: 'text-amber-300', desc: '你以完整的证据链还原了真相。' },
  lose_wrong_target: { title: '结论有误', icon: 'moon', color: 'text-red-300', desc: '你的指认或关键判断与真相擦肩而过。' },
  lose_insufficient: { title: '证据不足', icon: 'alert', color: 'text-red-300', desc: '你看到了方向，但还缺少能站住的证据。' },
  social_fail: { title: '调查中断', icon: 'door', color: 'text-slate-300', desc: '现场压力到达上限，调查无法继续。' },
}

export function VerdictModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const view = useV4Store((s) => s.view)
  const busy = useV4Store((s) => s.busy)
  const pending = useV4Store((s) => s.pendingUnderstanding)
  const prepare = useV4Store((s) => s.prepareAccusation)
  const confirm = useV4Store((s) => s.confirmAccusation)
  const cancel = useV4Store((s) => s.cancelAccusation)
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  if (!view) return null
  const evidence = view.discoveredEvidence
  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md">
      <div className="border-b border-slate-800 px-5 py-3">
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-amber-200"><Icon name="scale" size={16} />{view.uiTerminology.actionLabel}</h3>
        <p className="mt-1 text-[11px] text-slate-500">提交后本局即告结束。{view.uiTerminology.targetLabel}与{view.uiTerminology.conclusionLabel}都需要说清楚。</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {pending ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-4">
              <div className="text-[10px] font-semibold tracking-[0.18em] text-violet-300">系统理解你的主张为</div>
              <dl className="mt-3 space-y-3 text-sm">
                <div><dt className="text-[10px] text-slate-500">{view.uiTerminology.targetLabel}</dt><dd className="mt-1 text-slate-200">{pending.targetText || '（未明确）'}</dd></div>
                <div><dt className="text-[10px] text-slate-500">{view.uiTerminology.conclusionLabel}</dt><dd className="mt-1 leading-6 text-slate-200">{pending.conclusionText || '（未明确）'}</dd></div>
                <div><dt className="text-[10px] text-slate-500">引用证据</dt><dd className="mt-1 flex flex-wrap gap-1">{pending.citedEvidenceIds.length ? pending.citedEvidenceIds.map((id) => <span key={id} className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">{view.discoveredEvidence.find((item) => item.evidenceId === id)?.title ?? id}</span>) : <span className="text-slate-500">无</span>}</dd></div>
                {pending.unmappedQuotes.length > 0 && <div><dt className="text-[10px] text-slate-500">未匹配原句</dt><dd className="mt-1 text-[11px] leading-5 text-slate-400">{pending.unmappedQuotes.join(' / ')}</dd></div>}
              </dl>
            </div>
            <p className="text-[11px] leading-6 text-slate-500">确认前不会显示胜负。返回修改会重新整理主张，不记失败次数。</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { cancel(); }} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:text-slate-100">返回修改</button>
              <button type="button" disabled={busy} onClick={() => void confirm().then(onClose)} className="rounded-lg bg-amber-500 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50">{busy ? '正在裁决…' : '确认并结算'}</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="text-[10px] text-slate-500">你的主张</label>
              <textarea value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder={'用自然语言说清楚：你指认谁/什么，真相是什么，依据是什么。'} className="mt-1 w-full resize-y rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-sm leading-6 text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500" />
            </div>
            <div>
              <div className="text-[10px] text-slate-500">点选你想援引的已发现证据（可选）</div>
              {evidence.length === 0 ? <p className="mt-2 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] text-slate-500">你还没有发现核心证据。空手提交会被程序硬性拦截。</p> : (
                <div className="mt-2 flex flex-wrap gap-1.5">{evidence.map((item) => (
                  <button key={item.evidenceId} type="button" onClick={() => toggle(item.evidenceId)} className={cx('rounded-full border px-2.5 py-1 text-[10px] transition', selected.includes(item.evidenceId) ? 'border-amber-400/60 bg-amber-400/10 text-amber-200' : 'border-slate-700 bg-slate-950/60 text-slate-400 hover:text-slate-200')}>
                    {selected.includes(item.evidenceId) ? '✓ ' : ''}{item.title}
                  </button>
                ))}</div>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-400 hover:text-slate-200">取消</button>
              <button type="button" disabled={busy || !text.trim()} onClick={() => void prepare(text.trim(), selected)} className="rounded-lg bg-violet-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{busy ? '正在整理…' : '整理主张'}</button>
            </div>
          </div>
        )}
      </div>
    </ModalFrame>
  )
}

export function ReasoningModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const view = useV4Store((s) => s.view)
  const busy = useV4Store((s) => s.busy)
  const submit = useV4Store((s) => s.submitHypothesis)
  const [text, setText] = useState('')
  if (!view) return null
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md">
      <div className="border-b border-slate-800 px-5 py-3"><h3 className="inline-flex items-center gap-2 text-sm font-semibold text-violet-200"><Icon name="brain" size={16} />思维殿堂</h3><p className="mt-1 text-[11px] text-slate-500">只基于已发现证据做逻辑复盘；不会对照真相判你对错，也不推进回合。</p></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <textarea value={text} onChange={(event) => setText(event.target.value)} rows={4} placeholder="把你的推理写在这里……" className="w-full resize-y rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-sm leading-6 text-slate-200 outline-none placeholder:text-slate-600 focus:border-violet-500" />
        <button type="button" disabled={busy || !text.trim()} onClick={() => void submit(text.trim())} className="mt-3 rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{busy ? '正在梳理…' : '提交推理'}</button>
        {view.mindPalace.feedback && (
          <div className="mt-5 rounded-xl border border-violet-500/25 bg-violet-500/5 p-4">
            <div className="text-[10px] text-violet-300">思维反馈 · {view.mindPalace.mode === 'complete' ? '自洽' : view.mindPalace.mode === 'correct' ? '有矛盾' : '可继续'}</div>
            <div className="mt-2 text-sm leading-7 text-slate-300">{renderAiText(view.mindPalace.feedback)}</div>
          </div>
        )}
        {view.mindPalace.history.length > 1 && <div className="mt-4 space-y-2"><div className="text-[10px] text-slate-500">历史推理</div>{view.mindPalace.history.slice(0, -1).reverse().map((item, index) => <div key={item.turnId + index} className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] leading-5 text-slate-400"><span className="text-slate-600">你：</span>{item.hypothesis}<br /><span className="text-violet-400/70">反馈：</span>{item.feedback}</div>)}</div>}
      </div>
    </ModalFrame>
  )
}

export function TimelineModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useV4Store((s) => s.session)
  const branch = useV4Store((s) => s.branch)
  const switchBranch = useV4Store((s) => s.switchBranch)
  const [selected, setSelected] = useState<string | null>(null)
  const [pendingBranch, setPendingBranch] = useState<{ turnId: string; title: string } | null>(null)
  const caseId = session.caseInstanceId
  const instance = caseId ? session.store.getCase(caseId) : null
  const branches = caseId ? session.store.listBranches(caseId) : []
  const journal = caseId ? session.store.getJournal(caseId) : []
  const checkpoints = caseId && session.branchId ? session.store.getCheckpoints(caseId, session.branchId) : session.checkpoints
  const selectedEntry = selected ? journal.find((item) => item.turnId === selected) : null
  const currentBranchTitle = branches.find((item) => item.branchId === session.branchId)?.title || session.blueprint?.caseName || '案件'
  const forkTitleFor = (item: { stepType: string; turnNumber: number }): string =>
    currentBranchTitle + ' · ' + (item.stepType === 'opening' ? '开场分支' : '第' + item.turnNumber + '轮正文分支')
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div><h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="network" size={16} />时间线分支</h3><p className="mt-1 text-[11px] text-slate-500">任意历史节点都能开辟新分支；原分支完整保留。</p></div>
        <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {!instance ? <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-sm text-slate-500">本局还没有建立案件快照。</p> : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">{branches.map((item, index) => <button key={item.branchId} type="button" onClick={() => switchBranch(item.branchId)} className={cx('rounded-full border px-3 py-1 text-[10px]', item.branchId === session.branchId ? 'border-amber-400/50 bg-amber-400/10 text-amber-200' : 'border-slate-700 text-slate-400 hover:text-slate-200')}>{item.title || (index === 0 ? '原始分支' : '分支 ' + (index + 1))} · {BRANCH_STATUS_LABEL[item.status] ?? item.status}</button>)}</div>
            <section className="rounded-xl border border-slate-800 bg-slate-950/40">
              <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-slate-500">当前分支 · {checkpoints.length} 个快照</div>
              <div className="space-y-1.5 p-3">
                {checkpoints.map((item) => (
                  <div key={item.turnId} className="flex items-stretch gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30">
                    <button type="button" onClick={() => setSelected(item.turnId)} className="min-w-0 flex-1 px-3 py-2 text-left">
                      <span className="text-xs text-slate-300">{item.stepType === 'opening' ? '开场' : item.stepType === 'action' ? '第 ' + item.turnNumber + ' 回合' : item.stepType === 'reasoning' ? '推理复盘' : '结局'}</span>
                      <span className="ml-2 text-[10px] text-slate-600">{new Date(item.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                      <span className="mt-0.5 block truncate text-[10px] text-slate-500">{item.actionSummary || '无摘要'}</span>
                      <span className="mt-0.5 block text-[9px] tabular-nums text-slate-600">turnId {item.turnId} · 证据 {Object.keys(item.gameState.discoveredEvidence).length}</span>
                    </button>
                    <button type="button" onClick={() => setPendingBranch({ turnId: item.turnId, title: forkTitleFor(item) })} className="shrink-0 self-center rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-300 hover:bg-violet-500/10">从这里分支</button>
                  </div>
                ))}
              </div>
            </section>
            {selectedEntry && <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3"><div className="text-[10px] text-amber-200">唯一记录 · {selectedEntry.turnId}</div><div className="mt-2 whitespace-pre-wrap text-xs leading-6 text-slate-400">{selectedEntry.playerInput}</div><div className="mt-1 whitespace-pre-wrap text-xs leading-6 text-slate-300">{selectedEntry.narratorBody}</div></div>}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(pendingBranch)}
        title="新建分支"
        message={pendingBranch ? '从「' + (pendingBranch.title.replace(/^从 /, '').replace(/ 分支$/, '') || '该节点') + '」新建分支？原分支会完整保留。' : ''}
        confirmLabel="新建分支"
        tone="primary"
        onConfirm={() => { if (!pendingBranch) return; branch(pendingBranch.turnId, pendingBranch.title); setPendingBranch(null); onClose() }}
        onCancel={() => setPendingBranch(null)}
      />
    </ModalFrame>
  )
}

export function ArchiveModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useV4Store((s) => s.session)
  const loadCase = useV4Store((s) => s.loadCase)
  const recordArchive = useV4Store((s) => s.recordArchive)
  const fileRef = useRef<HTMLInputElement>(null)
  const [, setRefresh] = useState(0)
  const [expandedCase, setExpandedCase] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<{ caseId: string; caseName: string; branchId: string; title: string } | null>(null)
  const cases = session.store.listCases()
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[80vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div><h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="archive" size={16} />案件档案</h3><p className="mt-1 text-[11px] text-slate-500">本机保存的案件与分支；可导出 JSON 携带到另一台机器。</p></div>
        <div className="flex items-center gap-2">
          <label className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-[10px] text-slate-400 hover:text-slate-200">导入<input ref={fileRef} type="file" accept="application/json,.json" className="hidden" onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ''; if (!file) return; try { const parsed = JSON.parse(await file.text()); session.store.importCase(parsed); setRefresh((n) => n + 1) } catch (error) { alert('导入失败：' + (error instanceof Error ? error.message : String(error))) } }} /></label>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {cases.length === 0 ? <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-sm text-slate-500">还没有已保存的案件。</p> : (
          <ul className="space-y-2">{cases.map((item) => {
            const instance = session.store.getCase(item.caseInstanceId)
            const branches = session.store.listBranches(item.caseInstanceId)
            const expanded = expandedCase === item.caseInstanceId
            return (
              <li key={item.caseInstanceId} className="rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><div className="text-sm text-slate-200">{item.caseName}</div><div className="mt-0.5 text-[10px] text-slate-500">{item.caseType} · {new Date(item.createdAt).toLocaleString('zh-CN')} · {branches.length} 条分支</div></div>
                  <div className="flex items-center gap-1.5">
                    <button type="button" onClick={() => setExpandedCase(expanded ? null : item.caseInstanceId)} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">{expanded ? '收起分支' : '查看分支'}</button>
                  </div>
                </div>
                {expanded && (
                  <div className="mt-2 space-y-1.5 border-t border-slate-800/70 pt-2">
                    {branches.map((branch, index) => {
                      const checkpoints = session.store.getCheckpoints(item.caseInstanceId, branch.branchId).length
                      const active = branch.branchId === instance?.activeBranchId
                      const hasChildren = branches.some((child) => child.parentBranchId === branch.branchId)
                      const canDelete = branches.length > 1 && !hasChildren
                      return (
                        <div key={branch.branchId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30 px-2.5 py-1.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                              {active && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                              <span className="truncate">{branch.title || (index === 0 ? '原始分支' : '分支 ' + (index + 1))}</span>
                              {active && <span className="text-[9px] text-emerald-300">当前</span>}
                            </div>
                            <div className="mt-0.5 text-[9px] text-slate-600">
                              {BRANCH_STATUS_LABEL[branch.status] ?? branch.status} · {checkpoints} 个快照 · {branch.forkFromTurnId ? '从历史节点分支' : branch.parentBranchId ? '从开场前分支' : '根分支'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => { loadCase(item.caseInstanceId, branch.branchId); onClose() }} className="rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/10">继续此分支</button>
                            <button type="button" onClick={() => { const json = session.store.exportBranchJson(item.caseInstanceId, branch.branchId); recordArchive(branch.title || item.caseName, { caseInstanceId: item.caseInstanceId, branchId: branch.branchId }); const blob = new Blob([json], { type: 'application/json;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (branch.title || item.caseName).replace(/[\\/:*?"<>|]/g, '_') + '.json'; a.click(); URL.revokeObjectURL(a.href) }} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">导出</button>
                            <button type="button" disabled={!canDelete} title={hasChildren ? '先删除子分支' : branches.length <= 1 ? '最后一个分支不能删除' : active ? '删除当前分支并回到父分支' : '删除该分支'} onClick={() => setPendingDelete({ caseId: item.caseInstanceId, caseName: item.caseName, branchId: branch.branchId, title: branch.title || item.caseName })} className="rounded-md border border-red-500/30 px-2 py-1 text-[10px] text-red-300 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-30">删除</button>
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
        title="删除分支？"
        message={pendingDelete ? '「' + pendingDelete.title + '」及其快照会从档案中移除；案件和其他分支保留。此操作不可撤销。' : ''}
        confirmLabel="删除分支"
        onConfirm={() => {
          if (!pendingDelete) return
          try {
            const deletingActive = pendingDelete.branchId === session.branchId
            session.store.deleteBranch(pendingDelete.caseId, pendingDelete.branchId)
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

export function EndingModal({ open, onClose, onTimeline }: { open: boolean; onClose: () => void; onTimeline: () => void }) {
  const view = useV4Store((s) => s.view)
  const truth = useV4Store((s) => s.truthView)
  const reveal = useV4Store((s) => s.revealTruth)
  const init = useV4Store((s) => s.init)
  if (!view?.ending || !open) return null
  const ending = view.ending
  const meta = OUTCOME_META[ending.outcome] ?? OUTCOME_META.lose_insufficient
  const failed = ending.outcome !== 'win'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl sm:p-8">
        <div className="mb-2 flex justify-end"><button type="button" onClick={onClose} className="rounded px-2 py-1 text-slate-500 hover:text-slate-300"><Icon name="x" size={14} className="mr-1 inline-block" />关闭</button></div>
        <div className={cx('mb-3 text-center', meta.color)}><Icon name={meta.icon} size={50} strokeWidth={1.4} /></div>
        <h2 className={cx('text-center text-2xl font-bold', meta.color)}>{ending.title}</h2>
        <p className="mt-1 text-center text-sm text-slate-500">{meta.desc}</p>
        <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm leading-7 text-slate-300">{renderAiText(ending.epilogueText || ending.summary)}</div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <Stat label="回合" value={view.turnCount} />
          <Stat label="证据" value={view.discoveredEvidence.length} />
          <Stat label="漏掉" value={ending.missedEvidenceCount} />
        </div>
        {failed && !ending.truthRevealedToPlayer && <button type="button" onClick={reveal} className="mt-5 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20">揭晓完整真相档案</button>}
        {truth && <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"><div className="text-[10px] font-semibold tracking-[0.18em] text-amber-300">完整真相</div><p className="mt-2 text-sm leading-7 text-slate-300">{truth.worldTruth.summary}</p><p className="mt-1 text-xs leading-6 text-slate-500">机制：{truth.worldTruth.coreMechanism}</p><p className="mt-1 text-xs leading-6 text-slate-500">成因：{truth.worldTruth.motiveOrRootCause}</p></div>}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => { init(); onClose() }} className="rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"><Icon name="refresh" size={14} className="mr-1 inline-block" />新游戏</button>
          <button type="button" onClick={() => { onClose(); onTimeline() }} className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-300 hover:border-slate-500 hover:text-slate-100"><Icon name="network" size={14} className="mr-1 inline-block" />从关键回合分支</button>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border border-slate-800 bg-slate-950/40 py-2"><div className="text-lg font-bold text-slate-200">{value}</div><div className="text-[10px] text-slate-500">{label}</div></div>
}

export function RunLogModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useV4Store((s) => s.session)
  const journal = useV4Store((s) => s.journal)
  if (!session.blueprint) return null

  const run = buildRunJournal({
    runId: session.runId,
    calls: journal.calls,
    turns: journal.turns,
    events: journal.events,
  })
  const kpi = summarizeRun(run)
  const rows = toHumanTimeline(run)
  const hasJournal = run.turns.length > 0 || run.calls.length > 0

  const fallbackRows = !hasJournal
    ? session.transcript.map((entry, index) => {
        const cp = session.checkpoints.find((item) => item.turnId === entry.turnId)
        const before = index > 0 ? session.checkpoints.find((item) => item.turnId === session.transcript[index - 1].turnId)?.gameState : undefined
        const after = cp?.gameState ?? (index === session.transcript.length - 1 ? session.state : undefined)
        const changes: string[] = []
        if (before && after) {
          if (before.risk !== after.risk) changes.push('警戒 ' + before.risk + '→' + after.risk)
          const e0 = Object.keys(before.discoveredEvidence).length
          const e1 = Object.keys(after.discoveredEvidence).length
          if (e1 !== e0) changes.push('证据 ' + (e1 > e0 ? '+' : '') + (e1 - e0))
          for (const npc of Object.values(after.npcStates)) {
            const old = before.npcStates[npc.npcId]
            if (old && old.attitude !== npc.attitude) changes.push(npc.npcId + '→' + npc.attitude)
          }
        }
        return { entry, changes }
      })
    : []

  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/95 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
        <div><h3 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="scroll" size={16} />本局运行记录</h3><p className="mt-1 text-[11px] text-slate-500">按 turnId 归并的因果时间线 · 调用明细可展开（含系统提示词，可能剧透）；无 journal 时回退 transcript。</p></div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => { if (!session.caseInstanceId) return; const json = session.store.exportCaseJson(session.caseInstanceId); const blob = new Blob([json], { type: 'application/json;charset=utf-8' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (session.blueprint?.caseName || 'case') + '-run.json'; a.click(); URL.revokeObjectURL(a.href) }} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">导出</button>
          <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {hasJournal ? (
          <>
            <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Kpi label="状态" value={kpi.badge.icon + ' ' + kpi.badge.label} />
              <Kpi label="回合 / 步骤" value={kpi.turnCount + ' / ' + kpi.stepCount} />
              <Kpi label="AI 调用" value={String(kpi.callCount)} />
              <Kpi label="失败 / 重试" value={kpi.failedCallCount + ' / ' + kpi.retryCount} />
              <Kpi label="总耗时" value={formatDuration(kpi.totalDurationMs)} />
              <Kpi label="峰值步骤" value={kpi.peakStep ? kpi.peakStep.label + ' · ' + formatDuration(kpi.peakStep.durationMs) : '—'} />
            </div>
            {kpi.model || kpi.provider ? <p className="mt-2 text-[10px] text-slate-600">模型 {kpi.model || '—'} · 提供商 {kpi.provider || '—'} · prompt {kpi.promptHash || '—'} · schema {kpi.schemaHash || '—'}</p> : null}
            <div className="mt-4 space-y-2">
              {run.steps.map((step) => {
                const row = rows.find((item) => item.turnId === step.turnId)
                const turn = step.turn
                return (
                  <details key={step.turnId} className="rounded-xl border border-slate-800 bg-slate-950/45">
                    <summary className="cursor-pointer px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">{row?.icon} {row?.label ?? step.stepType}</span>
                        <span className="tabular-nums">{step.turnId}</span>
                        <span className="rounded-full border border-slate-700 px-1.5 py-0.5">{step.calls.length} 次调用 · {formatDuration(step.durationMs)}</span>
                        {(row?.changes ?? []).map((change) => <span key={change} className="rounded-full border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-amber-300/80">{change}</span>)}
                      </div>
                      <div className="mt-1 truncate text-xs text-slate-300">{row?.action || '—'}</div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">{row?.bodySummary || '—'}</div>
                    </summary>
                    <div className="border-t border-slate-800/70 px-3 py-3">
                      <div className="whitespace-pre-wrap text-xs leading-6 text-slate-400">{turn?.action || '—'}</div>
                      <div className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-300">{turn?.body || '—'}</div>
                      {(row?.changes.length ?? 0) > 0 && <div className="mt-2 flex flex-wrap gap-1.5">{row?.changes.map((change) => <span key={change} className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-300/80">{change}</span>)}</div>}
                      {step.calls.length > 0 && (
                        <div className="mt-4 space-y-2">
                          <div className="text-[10px] font-semibold tracking-[0.16em] text-slate-500">AI 调用 · {step.calls.length}</div>
                          {step.calls.map((call) => (
                            <details key={call.turnId + ':' + call.stage + ':' + call.startedAt} className="rounded-lg border border-slate-800 bg-slate-900/40">
                              <summary className="cursor-pointer px-2.5 py-1.5 text-[10px] text-slate-500">
                                <span className={call.ok ? 'text-emerald-300' : 'text-red-300'}>{call.ok ? '成功' : '失败'}</span>
                                <span className="ml-2 text-slate-300">{call.stage}</span>
                                <span className="ml-2">{call.model}</span>
                                <span className="ml-2 tabular-nums">{formatDuration(call.durationMs)}</span>
                                {call.tools && call.tools.length > 0 ? <span className="ml-2 text-violet-300">{call.tools.join(', ')}</span> : null}
                              </summary>
                              <div className="border-t border-slate-800/70 px-2.5 py-2">
                                <StageTraceDetails entry={processEntryFromCall(call)} busy={false} ended={true} streamText="" thinkingStream="" toolStream="" streamStage={null} />
                              </div>
                            </details>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                )
              })}
            </div>
            {run.unattributedCalls.length > 0 && (
              <section className="mt-4 rounded-xl border border-slate-800 bg-slate-950/45 p-3">
                <div className="text-[10px] font-semibold text-slate-400">未归因调用 · {run.unattributedCalls.length}</div>
                <p className="mt-1 text-[10px] text-slate-600">没有对应 JournalTurn 的调用（如场景/真相生成、或失败后未完成提交的回合），不丢弃。</p>
                <div className="mt-2 space-y-2">
                  {run.unattributedCalls.map((call) => (
                    <details key={call.turnId + ':' + call.stage + ':' + call.startedAt} className="rounded-lg border border-slate-800 bg-slate-900/40">
                      <summary className="cursor-pointer px-2.5 py-1.5 text-[10px] text-slate-500">
                        <span className={call.ok ? 'text-emerald-300' : 'text-red-300'}>{call.ok ? '成功' : '失败'}</span>
                        <span className="ml-2 text-slate-300">{call.stage}</span>
                        <span className="ml-2 tabular-nums">{call.turnId}</span>
                        <span className="ml-2 tabular-nums">{formatDuration(call.durationMs)}</span>
                      </summary>
                      <div className="border-t border-slate-800/70 px-2.5 py-2">
                        <StageTraceDetails entry={processEntryFromCall(call)} busy={false} ended={true} streamText="" thinkingStream="" toolStream="" streamStage={null} />
                      </div>
                    </details>
                  ))}
                </div>
              </section>
            )}
            {run.globalEvents.length > 0 && (
              <section className="mt-4 rounded-xl border border-slate-800 bg-slate-950/45 p-3">
                <div className="text-[10px] font-semibold text-slate-400">非 LLM 事件</div>
                <ul className="mt-2 space-y-1 text-[10px] text-slate-500">
                  {run.globalEvents.map((event, index) => <li key={event.kind + index}>{event.kind}{event.label ? ' · ' + event.label : ''}</li>)}
                </ul>
              </section>
            )}
          </>
        ) : (
          <div className="space-y-2">
            <p className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] text-slate-500">本局暂无 journal（例如从旧存档恢复）。以下为 transcript 时间线。</p>
            {fallbackRows.map(({ entry, changes }, index) => (
              <details key={entry.turnId + index} className="rounded-xl border border-slate-800 bg-slate-950/45">
                <summary className="cursor-pointer px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500">
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">{entry.stepType}</span>
                    <span className="tabular-nums">{entry.turnId}</span>
                    {changes.map((change) => <span key={change} className="rounded-full border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 text-amber-300/80">{change}</span>)}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-300">{entry.playerInput || '（开场）'}</div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-500">{entry.narratorBody.slice(0, 120)}</div>
                </summary>
                <div className="border-t border-slate-800/70 px-3 py-3">
                  <div className="whitespace-pre-wrap text-xs leading-6 text-slate-400">{entry.playerInput}</div>
                  <div className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-300">{entry.narratorBody}</div>
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </ModalFrame>
  )
}

function Kpi({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2"><div className="text-[9px] text-slate-500">{label}</div><div className="mt-0.5 truncate text-xs text-slate-200">{value}</div></div>
}
