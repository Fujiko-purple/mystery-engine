import { useEffect, useMemo, useRef, useState } from 'react'
import { processOrderRank, useGameStore, type ProcessEntry } from '../store'
import { StageTraceDetails } from './ProcessTraceDetails'
import { callCharsLabel } from './call-stats'
import { PROCESS_STATUS, processStatusOf, processTagClass, processTagIconClass } from './process-appearance'
import { Icon } from '../../ui/Icon'
import { processIconOf } from './process-icons'
import { stageName } from '../domain/stage-meta'
import { formatClock, formatDateTime, formatDuration } from './format'
import { cx } from '../../ui/cx'
import { ElapsedTime } from './ElapsedTime'
import { SpinRing } from './LoadingSpinner'
import { shortBranchId } from './branch-display'

function labelOf(entry: ProcessEntry): string {
  // 修复调用必须保留自己的 label（「格式修复 · …」），不能按 stage 折叠回「行动回合」，
  // 否则修复模型的输入/输出会被藏在主调用下面，看起来像黑盒。
  if (entry.validation || entry.kind === 'repair') return entry.label
  return stageName(entry.stage, entry.label ?? entry.stage)
}

function ValidationDetails({ entry }: { entry: ProcessEntry }) {
  const report = entry.validation
  if (!report) return null
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] leading-5">
      <div className={report.ok ? 'text-emerald-300' : 'text-red-300'}>
        {report.ok ? '通过' : '未通过'}
        {report.detail ? <span className="ml-2 text-slate-500">{report.detail}</span> : null}
      </div>
      {report.errors?.length ? (
        <ul className="mt-1 space-y-1 text-red-300/90">
          {report.errors.map((error, index) => <li key={index}>· {error}</li>)}
        </ul>
      ) : null}
      {report.warnings?.length ? (
        <ul className="mt-1 space-y-1 text-amber-300/80">
          {report.warnings.map((warning, index) => <li key={index}>· {warning}</li>)}
        </ul>
      ) : null}
    </div>
  )
}

function FilterChip({ active, children, onClick }: { active: boolean; children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'rounded-full border px-2 py-0.5 text-[10px] transition',
        active ? 'border-violet-400/50 bg-violet-500/15 text-violet-100' : 'border-slate-700 text-slate-400 hover:text-slate-200',
      )}
    >
      {children}
    </button>
  )
}

export function ProcessPanel({ open, onClose, embedded = false }: { open: boolean; onClose: () => void; embedded?: boolean }) {
  const process = useGameStore((s) => s.process)
  const session = useGameStore((s) => s.session)
  const streamText = useGameStore((s) => s.streamText)
  const thinkingStream = useGameStore((s) => s.thinkingStream)
  const toolStream = useGameStore((s) => s.toolStream)
  const streamStage = useGameStore((s) => s.streamStage)
  const busy = useGameStore((s) => s.busy)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const entries = useMemo(() => process.slice().sort((a, b) =>
    a.startedAt - b.startedAt || processOrderRank(a) - processOrderRank(b),
  ), [process])
  const running = entries.find((entry) => entry.status === 'running')
  const ended = !!session.state.ending
  const currentBranch = session.caseInstanceId
    ? session.store.listBranches(session.caseInstanceId).find((branch) => branch.branchId === session.branchId)
    : null
  // 还没建案（抽卷宗 / 选场景 / 选难度）时没有案件名，标题别写成「未命名案件」
  const caseName = session.blueprint?.caseName || session.selectedCaseName || (session.caseInstanceId ? '未命名案件' : '开局筹备中')
  const branchTitle = currentBranch?.title || '—'
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [helpOpen, setHelpOpen] = useState(false)
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [setupOpenOverride, setSetupOpenOverride] = useState<boolean | null>(null)
  const [atBottom, setAtBottom] = useState(true)
  const [atTop, setAtTop] = useState(true)
  const lastRunningId = useRef<string | null>(null)

  // 新阶段自动展开，旧阶段自动收起；用户手动点开的条目不会被后续阶段覆盖。
  useEffect(() => {
    if (!running?.id || running.id === lastRunningId.current) return
    const previous = lastRunningId.current
    lastRunningId.current = running.id
    setExpanded((current) => {
      const next = { ...current }
      if (previous) next[previous] = false
      next[running.id] = true
      return next
    })
  }, [running?.id])

  // 只有停在底部时才跟随新条目；往上翻看历史时不会被顶走。
  useEffect(() => {
    if (!open) return
    if (!stickRef.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [open, entries.length, running?.id])

  useEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    syncScrollState(el)
  }, [open])

  if (!open && !embedded) return null

  const failedEntries = entries.filter((entry) => {
    const status = processStatusOf(entry)
    return status === 'failed' || status === 'stopped'
  })
  const hasTurn = entries.some((entry) => entry.stage === 'turn')
  const base = onlyFailed ? failedEntries : entries
  const firstTurnIndex = base.findIndex((entry) => entry.stage === 'turn')
  const setupEntries = !onlyFailed && firstTurnIndex > 0 ? base.slice(0, firstTurnIndex) : (onlyFailed ? [] : base)
  const actionEntries = !onlyFailed && firstTurnIndex >= 0 ? base.slice(firstTurnIndex) : (onlyFailed ? base : [])
  const setupOpen = setupOpenOverride ?? !hasTurn

  function toggle(id: string, openNow: boolean) {
    setExpanded((current) => ({ ...current, [id]: !openNow }))
  }

  function syncScrollState(el: HTMLDivElement | null = scrollRef.current): void {
    if (!el) return
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    stickRef.current = bottom
    setAtBottom(bottom)
    setAtTop(el.scrollTop <= 4)
  }

  function onScroll(): void {
    syncScrollState()
  }

  function jumpTo(where: 'top' | 'bottom'): void {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = where === 'bottom' ? el.scrollHeight : 0
    syncScrollState(el)
  }

  function renderEntry(entry: ProcessEntry) {
    if (entry.stage === 'branch') {
      return (
        <li key={entry.id} className="relative pl-9">
          <span className="absolute left-1.5 top-0 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-violet-400/50 bg-slate-950 text-violet-300">
            <Icon name="network" size={13} />
          </span>
          <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-[10px] leading-5 text-violet-200/90">
            {entry.label} · 从这里开始新一轮记录
          </div>
        </li>
      )
    }
    const status = processStatusOf(entry)
    const appearance = PROCESS_STATUS[status]
    const isRunning = status === 'running'
    const isOpen = expanded[entry.id] ?? isRunning
    const entryIcon = processIconOf({ stage: entry.stage, label: entry.label, kind: entry.kind, validationStage: entry.validation?.stage, tagMode: entry.tagMode })
    return (
      <li key={entry.id} className="relative pl-9">
        <button
          type="button"
          onClick={() => toggle(entry.id, isOpen)}
          aria-expanded={isOpen}
          title={isOpen ? '收起本轮' : '展开本轮'}
          className={cx('absolute left-1.5 top-0 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-slate-950 transition hover:scale-105', appearance.node)}
        >
          <Icon name={entryIcon} size={13} className={processTagIconClass(entry.tagMode)} />
          {isRunning && <SpinRing className="absolute -inset-[2px]" thickness={2} color="rgb(167 139 250)" />}
        </button>
        <div className={cx('rounded-xl border bg-slate-900/50', isRunning ? 'border-violet-500/30' : 'border-slate-800/80')}>
          <div className="flex items-start gap-2 px-3 pt-2.5">
            <button type="button" onClick={() => toggle(entry.id, isOpen)} className="min-w-0 flex-1 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-medium text-slate-200">{labelOf(entry)}</span>
                {entry.tag && (
                  <span
                    title={'操作类型：' + entry.tag + ' · ' + formatDateTime(entry.startedAt)}
                    className={cx('rounded-full border px-1.5 py-0.5 text-[9px]', processTagClass(entry.tagMode))}
                  >
                    {entry.tag}
                  </span>
                )}
                <span className={cx('rounded-full border px-1.5 py-0.5 text-[9px]', appearance.pill)}>{appearance.label}</span>
                {isRunning && <ElapsedTime startedAt={entry.startedAt} className="text-[9px] text-violet-300/80" />}
                <span title={'开始：' + formatDateTime(entry.startedAt)} className="text-[9px] tabular-nums text-slate-600">开始 {formatClock(entry.startedAt)}</span>
                {entry.durationMs != null && <span className="text-[9px] tabular-nums text-slate-600">{formatDuration(entry.durationMs)}</span>}
                {entry.call && <span className="text-[9px] tabular-nums text-slate-600">{callCharsLabel(entry.call)}</span>}
              </div>
              {(entry.call || entry.tools?.length) && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[9px] text-slate-500">
                  {entry.call && (
                    <span>模型：{entry.call.profileName ? entry.call.profileName + ' / ' : ''}{entry.call.model || '—'}</span>
                  )}
                  {entry.tools?.length ? <span>工具：{entry.tools.join(' / ')}</span> : null}
                </div>
              )}
              {entry.note ? <div className="mt-1 text-[9px] text-amber-300/80">{entry.note}</div> : null}
            </button>
            <span className="shrink-0 pt-0.5 text-[9px] text-slate-600">{isOpen ? '▴ 收起' : '▾ 展开'}</span>
          </div>
          {isOpen && <div className="px-3 pb-3 pt-2">
            {entry.validation
              ? <ValidationDetails entry={entry} />
              : <StageTraceDetails
                entry={entry}
                busy={busy}
                ended={ended}
                streamText={streamText}
                thinkingStream={thinkingStream}
                toolStream={toolStream}
                streamStage={streamStage}
              />}
          </div>}
        </div>
      </li>
    )
  }

  const body = (
      <aside data-process-panel className={cx('flex h-full w-full min-h-0 flex-col', embedded ? 'bg-transparent' : 'max-w-[480px] border-l border-slate-700/80 bg-[var(--bg-side)] shadow-2xl')} onClick={embedded ? undefined : (event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div className="min-w-0">
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100"><Icon name="scroll" size={16} className="text-violet-300" />推理过程</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-5 text-slate-500">
              <span className="text-slate-300">案件：{caseName}</span>
              {session.caseInstanceId && (
                <>
                  <span className="text-slate-600">·</span>
                  <span>分支：{branchTitle}</span>
                  <span className="rounded border border-slate-700 px-1 font-mono text-[9px] text-slate-500" title={session.branchId || undefined}>{shortBranchId(session.branchId)}</span>
                </>
              )}
            </div>
            {helpOpen && (
              <p className="mt-1 text-[11px] leading-5 text-slate-500">按发生顺序展示阶段；点击左侧节点或标题可收起整轮。失败调用会保留为独立条目，重试不会覆盖。发送给模型的输入、工具 Schema、模型思考、工具调用、模型回复分别是独立条目，默认折叠，展开可能剧透。</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-expanded={helpOpen}
              title="过程记录怎么读"
              onClick={() => setHelpOpen((value) => !value)}
              className="flex h-6 w-6 items-center justify-center rounded-full border border-slate-800 text-[11px] text-slate-500 transition hover:text-slate-200"
            >
              ?
            </button>
            {!embedded && <button type="button" onClick={onClose} className="rounded-lg border border-slate-800 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">关闭</button>}
          </div>
        </header>

        <div className="flex shrink-0 items-center gap-1.5 border-b border-slate-800 px-4 py-1.5">
          <FilterChip active={!onlyFailed} onClick={() => setOnlyFailed(false)}>全部</FilterChip>
          <FilterChip active={onlyFailed} onClick={() => setOnlyFailed(true)}>
            仅失败{failedEntries.length > 0 ? ' · ' + failedEntries.length : ''}
          </FilterChip>
          <span className="ml-auto text-[9px] text-slate-600">{base.length} 条</span>
          <div className="ml-1 flex items-center gap-1">
            <button
              type="button"
              onClick={() => jumpTo('top')}
              disabled={atTop}
              title="回到最早一条记录"
              aria-label="回到最早一条记录"
              className={cx(
                'flex h-6 w-6 items-center justify-center rounded-md border transition',
                atTop ? 'border-slate-800 text-slate-700' : 'border-slate-700 text-slate-400 hover:text-slate-100',
              )}
            >
              <Icon name="arrow-right" size={11} className="-rotate-90" />
            </button>
            <button
              type="button"
              onClick={() => jumpTo('bottom')}
              disabled={atBottom}
              title="回到最新一条记录"
              aria-label="回到最新一条记录"
              className={cx(
                'flex h-6 w-6 items-center justify-center rounded-md border transition',
                atBottom ? 'border-slate-800 text-slate-700' : 'border-violet-400/40 bg-violet-500/10 text-violet-200 hover:bg-violet-500/20',
              )}
            >
              <Icon name="arrow-right" size={11} className="rotate-90" />
            </button>
          </div>
        </div>

        <div className="relative min-h-0 flex-1">
          <div ref={scrollRef} onScroll={onScroll} className="h-full overflow-y-auto px-4 py-4">
            {entries.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-xs leading-6 text-slate-500">
                {session.caseInstanceId
                  ? '还没有过程记录。开始行动后，这里会按阶段显示。'
                  : '这次开局还没有过程记录。记录只留在本次会话里，刷新页面会清掉；重新抽一次或继续生成就能看到新的调用。'}
              </div>
            )}

            {setupEntries.length > 0 && (
              <section className="mb-3">
                <button
                  type="button"
                  aria-expanded={setupOpen}
                  onClick={() => setSetupOpenOverride(!setupOpen)}
                  className="flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-1.5 text-[10px] text-slate-400 transition hover:text-slate-200"
                >
                  <span>开局筹备 · {setupEntries.length} 条</span>
                  <span className="text-slate-600">{setupOpen ? '▴ 收起' : '▾ 展开'}</span>
                </button>
                {setupOpen && (
                  <ol className="relative mt-2 space-y-3 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-slate-800">
                    {setupEntries.map(renderEntry)}
                  </ol>
                )}
              </section>
            )}

            {actionEntries.length > 0 && (
              // 对局部分也要有标题：否则「开局筹备」展开后，紧跟着的行动回合看起来像筹备的一部分
              <section className="mb-3">
                <div className="mb-2 flex w-full items-center justify-between rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-1.5 text-[10px] text-slate-400">
                  <span>对局过程 · {actionEntries.length} 条</span>
                  <span className="text-slate-600">从第一次行动开始</span>
                </div>
                <ol className="relative space-y-3 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-slate-800">
                  {actionEntries.map(renderEntry)}
                </ol>
              </section>
            )}

            {onlyFailed && failedEntries.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-xs leading-6 text-slate-500">没有失败或已停止的调用。</div>
            )}
          </div>

        </div>

        <footer className="shrink-0 border-t border-slate-800 px-4 py-2 text-[9px] text-slate-600">
          {busy
            ? (busyBranchId && busyBranchId !== session.branchId
                ? '另一分支正在生成；这里展示的是当前分支的记录。'
                : running ? '当前阶段：' + labelOf(running) : '模型正在处理…')
            : '当前没有进行中的模型调用。'}
        </footer>
      </aside>
  )
  if (embedded) return body
  return (
    <div className="fixed inset-0 z-[58] flex justify-end" onClick={onClose}>
      {body}
    </div>
  )
}
