import { useEffect, useState } from 'react'
import { useGameStore } from '../store'
import { ModalFrame } from '../../ui/ModalFrame'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { buildRunJournal, formatDuration, summarizeRun, toHumanTimeline } from '../governance/journal'
import { StageTraceDetails, processEntryFromCall } from './ProcessTraceDetails'
import { CaseRail, BranchTree, SnapshotTimeline } from './TimelineParts'
import { CardBusy } from './CardBusy'
import { buildTimelineRows } from './timeline-rows'
import { buildBranchTree, flattenBranchTree } from './branch-display'

const OUTCOME_META: Record<string, { title: string; icon: 'trophy' | 'moon' | 'door' | 'alert'; color: string; desc: string }> = {
  win: { title: '真相大白', icon: 'trophy', color: 'text-amber-300', desc: '你以完整的证据链还原了真相。' },
  lose_wrong_target: { title: '结论有误', icon: 'moon', color: 'text-red-300', desc: '你的指认或关键判断与真相擦肩而过。' },
  lose_insufficient: { title: '证据不足', icon: 'alert', color: 'text-red-300', desc: '你看到了方向，但还缺少能站住的证据。' },
  social_fail: { title: '调查中断', icon: 'door', color: 'text-slate-300', desc: '现场压力到达上限，调查无法继续。' },
}

export function VerdictModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const view = useGameStore((s) => s.view)
  const busy = useGameStore((s) => s.busy)
  const pending = useGameStore((s) => s.pendingUnderstanding)
  const prepare = useGameStore((s) => s.prepareAccusation)
  const confirm = useGameStore((s) => s.confirmAccusation)
  const cancel = useGameStore((s) => s.cancelAccusation)
  const [text, setText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  if (!view) return null
  const evidence = view.discoveredEvidence
  const ended = !!view.ending || view.phase === 'ended'
  function toggle(id: string) {
    setSelected((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }
  /** 关闭即放弃这次主张：不留「重新打开还能直接确认」的半截裁决；生成中不允许关闭。 */
  function close(): void {
    if (busy) return
    if (pending && !ended) cancel()
    onClose()
  }
  return (
    <ModalFrame open={open} onClose={close} cardClass="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-3">
        <div className="min-w-0">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-amber-200"><Icon name="scale" size={16} />{view.uiTerminology.actionLabel}</h3>
          <p className="mt-1 text-[11px] text-slate-500">确认后可能被驳回并提高 Risk，不一定直接结束；{view.uiTerminology.targetLabel}与{view.uiTerminology.conclusionLabel}都需要说清楚。</p>
        </div>
        <button type="button" disabled={busy} onClick={close} className="shrink-0 rounded px-2 py-1 text-xs text-slate-500 transition hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40">关闭</button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {busy ? (
          <CardBusy
            label={pending ? '正在裁决…' : '正在整理主张…'}
            hint="生成中不能关闭；可以打开「过程」查看已发送内容"
          />
        ) : ended ? (
          <div className="space-y-4">
            <p className="rounded-xl border border-slate-700 bg-slate-950/50 p-4 text-sm leading-6 text-slate-300">
              本局已经结束，终局裁决不能再发起。关闭这里可以查看结局，或从时间线分支重探。
            </p>
            <div className="flex justify-end">
              <button type="button" onClick={close} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:text-slate-100">关闭</button>
            </div>
          </div>
        ) : pending ? (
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
            <p className="text-[11px] leading-6 text-slate-500">确认前不会显示胜负。返回修改会重新整理主张，不记失败次数。对照上面的引用清单核对一遍：漏勾的证据现在还能补。</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { cancel(); }} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300 hover:text-slate-100">返回修改</button>
              <button type="button" disabled={busy} onClick={() => void confirm().then(onClose)} className="rounded-lg bg-amber-500 px-5 py-2 text-xs font-semibold on-amber transition hover:bg-amber-400 disabled:opacity-50">{busy ? '正在裁决…' : '确认主张'}</button>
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
              <button type="button" onClick={close} className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-400 hover:text-slate-200">取消</button>
              <button type="button" disabled={busy || !text.trim()} onClick={() => void prepare(text.trim(), selected)} className="rounded-lg bg-violet-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{busy ? '正在整理…' : '整理主张'}</button>
            </div>
          </div>
        )}
      </div>
    </ModalFrame>
  )
}

export function ReasoningModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const view = useGameStore((s) => s.view)
  const busy = useGameStore((s) => s.busy)
  const submit = useGameStore((s) => s.submitHypothesis)
  const [text, setText] = useState('')
  if (!view) return null
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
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

export function TimelineModal({ open, onClose, backLabel, onBack }: { open: boolean; onClose: () => void; backLabel?: string; onBack?: () => void }) {
  const session = useGameStore((s) => s.session)
  const switchBranch = useGameStore((s) => s.switchBranch)
  const loadCase = useGameStore((s) => s.loadCase)
  const busy = useGameStore((s) => s.busy)
  const [selected, setSelected] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(true)
  function resetSnapshotView(): void {
    setSelected(null)
    setDetailsOpen(true)
  }
  useEffect(() => {
    if (!open) return
    resetSnapshotView()
  }, [open])
  if (!open) return null
  const caseId = session.caseInstanceId
  const cases = session.store.listCases()
  const instance = caseId ? session.store.getCase(caseId) : null
  const branches = caseId ? session.store.listBranches(caseId) : []
  const journal = caseId ? session.store.getJournal(caseId) : []
  const checkpoints = caseId && session.branchId ? session.store.getCheckpoints(caseId, session.branchId) : session.checkpoints
  const currentCaseName = instance?.caseName || session.blueprint?.caseName || '未命名案件'
  const timeline = caseId && session.branchId
    ? buildTimelineRows({
        branches,
        currentBranchId: session.branchId,
        getCheckpoints: (branchId) => session.store.getCheckpoints(caseId, branchId),
      })
    : { rows: [], inheritedCount: 0, ownStartTurnNumber: null }
  const tree = buildBranchTree(branches, currentCaseName)
  const flatBranches = flattenBranchTree(tree)
  const branchCounts: Record<string, number> = {}
  for (const item of cases) branchCounts[item.caseInstanceId] = session.store.listBranches(item.caseInstanceId).length
  const activeBranchLabel = flatBranches.find((item) => item.branch.branchId === session.branchId)?.label ?? '—'

  function selectCase(nextCaseId: string): void {
    if (busy || nextCaseId === caseId) return
    loadCase(nextCaseId)
    resetSnapshotView()
  }
  function selectBranch(branchId: string): void {
    if (busy || branchId === session.branchId) return
    switchBranch(branchId)
    resetSnapshotView()
  }

  return (
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-950/40 sm:flex">
          <div className="flex shrink-0 items-center gap-2 border-b border-slate-800 px-3 py-2.5 text-[10px] font-semibold tracking-[0.14em] text-slate-500">
            <Icon name="archive" size={13} className="text-amber-400/70" />案件
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <CaseRail cases={cases} activeCaseId={caseId} branchCounts={branchCounts} busy={busy} onSelect={selectCase} />
            <div className="flex items-center gap-2 border-b border-t border-slate-800 px-3 py-2 text-[10px] font-semibold tracking-[0.14em] text-slate-500">
              <Icon name="branch" size={13} className="text-amber-400/70" />分支
            </div>
            <div className="p-2">
              <BranchTree nodes={tree} activeBranchId={session.branchId} busy={busy} onSelect={selectBranch} />
            </div>
          </div>
        </aside>
        <section className="flex min-h-0 flex-1 flex-col">
          <header className="border-b border-slate-800 px-4 py-3 sm:px-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="network" size={16} className="shrink-0" />案件时间线</h3>
                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                  <span className="truncate">{currentCaseName}</span>
                  <span className="text-slate-600">·</span>
                  <span>{branches.length} 分支</span>
                  <span className="text-slate-600">·</span>
                  <span>{timeline.rows.length} 快照</span>
                  <span className="text-slate-600">·</span>
                  <span className="truncate text-amber-200/70">当前 {activeBranchLabel}</span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {onBack && <button type="button" onClick={onBack} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-300 transition hover:border-slate-500 hover:text-slate-100">{backLabel || '返回'}</button>}
                <button type="button" onClick={onClose} className="text-xs text-slate-500 hover:text-slate-200">关闭</button>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:hidden">
              <select
                value={caseId ?? ''}
                disabled={busy}
                onChange={(event) => selectCase(event.target.value)}
                aria-label="切换案件"
                className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300 outline-none disabled:opacity-50"
              >
                {cases.map((item) => <option key={item.caseInstanceId} value={item.caseInstanceId}>{item.caseName}</option>)}
              </select>
              <select
                value={session.branchId ?? ''}
                disabled={busy || flatBranches.length === 0}
                onChange={(event) => selectBranch(event.target.value)}
                aria-label="切换分支"
                className="min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-300 outline-none disabled:opacity-50"
              >
                {flatBranches.map((item) => (
                  <option key={item.branch.branchId} value={item.branch.branchId}>
                    {'　'.repeat(item.depth) + (item.depth > 0 ? '└ ' : '') + item.label}
                  </option>
                ))}
              </select>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
            {!instance ? <p className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-sm text-slate-500">本局还没有建立案件快照。</p> : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-[10px] text-slate-500">当前分支 · {checkpoints.length} 个快照{timeline.inheritedCount > 0 ? ' · 另有 ' + timeline.inheritedCount + ' 条继承自父分支' : ''}</div>
                  <button type="button" data-timeline-details-toggle onClick={() => setDetailsOpen((value) => !value)} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">
                    {detailsOpen ? '收起' : '展开'}
                  </button>
                </div>
                {detailsOpen && (
                  <SnapshotTimeline
                    rows={timeline.rows}
                    journal={journal}
                    selectedTurnId={selected}
                    onToggle={(turnId) => setSelected((current) => current === turnId ? null : turnId)}
                  />
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </ModalFrame>
  )
}

export function EndingModal({ open, onClose, onTimeline, onReview }: { open: boolean; onClose: () => void; onTimeline: () => void; onReview?: () => void }) {
  const view = useGameStore((s) => s.view)
  const truth = useGameStore((s) => s.truthView)
  const reveal = useGameStore((s) => s.revealTruth)
  const init = useGameStore((s) => s.init)
  const busy = useGameStore((s) => s.busy)
  const regenerateEpilogue = useGameStore((s) => s.regenerateEpilogue)
  const acceptEndingSummary = useGameStore((s) => s.acceptEndingSummary)
  if (!view?.ending || !open) return null
  const ending = view.ending
  const meta = OUTCOME_META[ending.outcome] ?? OUTCOME_META.lose_insufficient
  const failed = ending.outcome !== 'win'
  const epilogueMissing = !ending.epilogueText.trim()
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl sm:p-8">
        <div className="mb-2 flex justify-end"><button type="button" disabled={busy} onClick={onClose} className="rounded px-2 py-1 text-slate-500 hover:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"><Icon name="x" size={14} className="mr-1 inline-block" />关闭</button></div>
        <div className={cx('mb-3 text-center', meta.color)}><Icon name={meta.icon} size={50} strokeWidth={1.4} /></div>
        <h2 className={cx('text-center text-2xl font-bold', meta.color)}>{ending.title}</h2>
        <p className="mt-1 text-center text-sm text-slate-500">{meta.desc}</p>
        <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-sm leading-7 text-slate-300">
          {busy
            ? <CardBusy label="正在写后日谈…" hint="完成后会自动更新这张结局卡" />
            : ending.epilogueText
              ? renderAiText(ending.epilogueText)
              : <p className="text-slate-500">后日谈尚未生成。你可以重新生成后日谈，或明确选择使用结局摘要。</p>}
        </div>
        {!busy && epilogueMissing && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
            <p className="font-medium">后日谈生成失败</p>
            <p className="mt-1 text-xs leading-6 text-amber-200/80">结局已经保留。你可以重新生成后日谈，或直接使用结局摘要结束。</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => { void regenerateEpilogue() }} className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-50">
                {busy ? '正在重新生成…' : '重新生成后日谈'}
              </button>
              <button type="button" disabled={busy} onClick={acceptEndingSummary} className="rounded-lg border border-slate-600 px-3 py-2 text-xs text-slate-300 transition hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50">
                使用结局摘要
              </button>
            </div>
          </div>
        )}
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <Stat label="回合" value={view.turnCount} />
          <Stat label="证据" value={view.discoveredEvidence.length} />
          <Stat label="漏掉" value={ending.missedEvidenceCount} />
        </div>
        {failed && !ending.truthRevealedToPlayer && <button type="button" disabled={busy} onClick={reveal} className="mt-5 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-200 transition hover:bg-amber-500/20">揭晓完整真相档案</button>}
        {truth && <div className="mt-4 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"><div className="text-[10px] font-semibold tracking-[0.18em] text-amber-300">完整真相</div><p className="mt-2 text-sm leading-7 text-slate-300">{truth.worldTruth.summary}</p><p className="mt-1 text-xs leading-6 text-slate-500">机制：{truth.worldTruth.coreMechanism}</p><p className="mt-1 text-xs leading-6 text-slate-500">成因：{truth.worldTruth.motiveOrRootCause}</p></div>}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button type="button" disabled={busy} onClick={() => { init(); onClose() }} className="rounded-lg bg-violet-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"><Icon name="refresh" size={14} className="mr-1 inline-block" />新游戏</button>
          {onReview && <button type="button" disabled={busy} onClick={() => { onClose(); onReview() }} className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-300 hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"><Icon name="book" size={14} className="mr-1 inline-block" />查看完整记录</button>}
          <button type="button" disabled={busy} onClick={() => { onClose(); onTimeline() }} className="rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-300 hover:border-slate-500 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"><Icon name="network" size={14} className="mr-1 inline-block" />从关键回合分支</button>
        </div>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg border border-slate-800 bg-slate-950/40 py-2"><div className="text-lg font-bold text-slate-200">{value}</div><div className="text-[10px] text-slate-500">{label}</div></div>
}

export function RunLogModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const session = useGameStore((s) => s.session)
  const journal = useGameStore((s) => s.journal)
  if (!open || !session.blueprint) return null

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
    <ModalFrame open={open} onClose={onClose} cardClass="flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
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
                      <div className="cinema-story mt-2 text-sm leading-7 text-slate-300">{turn?.body ? renderAiText(turn.body) : '—'}</div>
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
                  <div className="cinema-story mt-2 text-sm leading-7 text-slate-300">{entry.narratorBody ? renderAiText(entry.narratorBody) : '—'}</div>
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