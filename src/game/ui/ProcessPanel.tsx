import { useEffect, useMemo, useRef, useState } from 'react'
import { useGameStore, type ProcessEntry } from '../store'
import { StageTraceDetails, callCharsLabel } from './ProcessTraceDetails'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { ElapsedTime } from './ElapsedTime'
import { shortBranchId } from './branch-display'

const PROCESS_LABEL: Record<string, string> = {
  scene_generate: '生成场景候选',
  truth_generate: '生成案件真相',
  truth_review: '审查真相',
  truth_revise: '修正真相',
  opening: '写开场',
  turn: '行动回合',
  state_sync: '同步状态',
  reasoning: '推理复盘',
  accuse: '终局裁决',
  accusation_rebound: '指认回弹',
  epilogue: '后日谈',
}

const STAGE_ICON: Record<string, 'sparkles' | 'search' | 'shield' | 'pencil' | 'scroll' | 'brain' | 'scale' | 'refresh' | 'check' | 'alert'> = {
  scene_generate: 'sparkles',
  truth_generate: 'sparkles',
  truth_review: 'shield',
  truth_revise: 'pencil',
  opening: 'scroll',
  turn: 'scroll',
  state_sync: 'refresh',
  reasoning: 'brain',
  accuse: 'scale',
  accusation_rebound: 'alert',
  epilogue: 'check',
}

function labelOf(entry: ProcessEntry): string {
  return entry.validation ? entry.label : (PROCESS_LABEL[entry.stage] ?? entry.label ?? entry.stage)
}

function statusMeta(entry: ProcessEntry): { text: string; className: string } {
  if (entry.status === 'running') return { text: '进行中', className: 'border-violet-400/40 bg-violet-500/10 text-violet-200' }
  if (entry.status === 'stopped' || (entry.status === 'failed' && entry.error?.includes('已取消'))) return { text: '已停止', className: 'border-amber-400/35 bg-amber-400/10 text-amber-300' }
  if (entry.status === 'failed') return { text: '失败', className: 'border-red-400/40 bg-red-500/10 text-red-300' }
  return { text: '完成', className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' }
}

function clockOf(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes())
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

function durationLabel(entry: ProcessEntry): string {
  if (entry.durationMs == null) return ''
  if (entry.durationMs < 1000) return entry.durationMs + 'ms'
  return (entry.durationMs / 1000).toFixed(1) + 's'
}

export function ProcessPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const process = useGameStore((s) => s.process)
  const session = useGameStore((s) => s.session)
  const streamText = useGameStore((s) => s.streamText)
  const thinkingStream = useGameStore((s) => s.thinkingStream)
  const toolStream = useGameStore((s) => s.toolStream)
  const streamStage = useGameStore((s) => s.streamStage)
  const busy = useGameStore((s) => s.busy)
  const scrollRef = useRef<HTMLDivElement>(null)
  const entries = useMemo(() => process.slice().sort((a, b) => a.startedAt - b.startedAt), [process])
  const running = entries.find((entry) => entry.status === 'running')
  const ended = !!session.state.ending
  const currentBranch = session.caseInstanceId
    ? session.store.listBranches(session.caseInstanceId).find((branch) => branch.branchId === session.branchId)
    : null
  const caseName = session.blueprint?.caseName || session.selectedCaseName || '未命名案件'
  const branchTitle = currentBranch?.title || '—'
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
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

  useEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [open, entries.length, running?.id])

  if (!open) return null

  function toggle(id: string, openNow: boolean) {
    setExpanded((current) => ({ ...current, [id]: !openNow }))
  }

  return (
    <div className="fixed inset-0 z-[58] flex justify-end" onClick={onClose}>
      <aside data-process-panel className="flex h-full w-full max-w-[480px] flex-col border-l border-slate-700/80 bg-slate-950 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100"><Icon name="scroll" size={16} className="text-violet-300" />推理过程</h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] leading-5 text-slate-500">
              <span className="text-slate-300">案件：{caseName}</span>
              <span className="text-slate-600">·</span>
              <span>分支：{branchTitle}</span>
              <span className="rounded border border-slate-700 px-1 font-mono text-[9px] text-slate-500" title={session.branchId || undefined}>{shortBranchId(session.branchId)}</span>
            </div>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">按发生顺序展示阶段；点击左侧节点或标题可收起整轮。失败调用会保留为独立条目，重试不会覆盖。发送给模型的输入、工具 Schema、模型思考、工具调用、模型回复分别是独立条目，默认折叠，展开可能剧透。</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-800 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">关闭</button>
        </header>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {entries.length === 0 && <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-xs leading-6 text-slate-500">还没有过程记录。开始生成案件或行动后，这里会按阶段显示。</div>}
          <ol className="relative space-y-3 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-slate-800">
            {entries.map((entry) => {
              if (entry.stage === 'branch') {
                return (
                  <li key={entry.id} className="relative pl-9">
                    <span className="absolute left-1.5 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border border-violet-400/50 bg-slate-950 text-violet-300">
                      <Icon name="network" size={13} />
                    </span>
                    <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-[10px] leading-5 text-violet-200/90">
                      {entry.label} · 从这里开始新一轮记录
                    </div>
                  </li>
                )
              }
              const meta = statusMeta(entry)
              const isRunning = entry.status === 'running'
              const stopped = entry.status === 'stopped' || (entry.status === 'failed' && (entry.error?.includes('已取消') ?? false))
              const isOpen = expanded[entry.id] ?? isRunning
              const entryIcon = entry.validation
                ? (entry.status === 'failed' ? 'alert' : 'check')
                : (STAGE_ICON[entry.stage] ?? 'sparkles')
              return (
                <li key={entry.id} className="relative pl-9">
                  <button
                    type="button"
                    onClick={() => toggle(entry.id, isOpen)}
                    aria-expanded={isOpen}
                    title={isOpen ? '收起本轮' : '展开本轮'}
                    className={cx('absolute left-1.5 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-slate-950 transition hover:scale-105', isRunning ? 'process-node-spin border-violet-400/60 text-violet-200' : stopped ? 'border-amber-400/45 text-amber-300' : entry.status === 'failed' ? 'border-red-400/50 text-red-300' : 'border-slate-700 text-slate-400')}
                  >
                    <Icon name={entryIcon} size={13} />
                  </button>
                  <div className={cx('rounded-xl border bg-slate-900/50', isRunning ? 'border-violet-500/30' : 'border-slate-800/80')}>
                    <div className="flex items-start gap-2 px-3 pt-2.5">
                      <button type="button" onClick={() => toggle(entry.id, isOpen)} className="min-w-0 flex-1 text-left">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] font-medium text-slate-200">{labelOf(entry)}</span>
                          {entry.tag && (
                            <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] text-amber-300">{entry.tag}</span>
                          )}
                          {entry.attempt && entry.attempt > 1 && (
                            <span
                              title={'第 ' + entry.attempt + ' 次调用 · ' + new Date(entry.startedAt).toLocaleString()}
                              className="rounded border border-slate-700 px-1.5 py-0.5 text-[9px] tabular-nums text-slate-400"
                            >
                              第 {entry.attempt} 次 · {clockOf(entry.startedAt)}
                            </span>
                          )}
                          <span className={cx('rounded-full border px-1.5 py-0.5 text-[9px]', meta.className)}>{meta.text}</span>
                          {isRunning && <ElapsedTime startedAt={entry.startedAt} className="text-[9px] text-violet-300/80" />}
                          {entry.durationMs != null && <span className="text-[9px] tabular-nums text-slate-600">{durationLabel(entry)}</span>}
                          {entry.call && <span className="text-[9px] tabular-nums text-slate-600">{callCharsLabel(entry.call)}</span>}
                          {entry.tools?.length ? <span className="text-[9px] text-slate-500">工具：{entry.tools.join(' / ')}</span> : null}
                        </div>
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
            })}
          </ol>
        </div>
        <footer className="shrink-0 border-t border-slate-800 px-4 py-2 text-[9px] text-slate-600">
          {busy ? (running ? '当前阶段：' + labelOf(running) : '模型正在处理…') : '当前没有进行中的模型调用。'}
        </footer>
      </aside>
    </div>
  )
}
