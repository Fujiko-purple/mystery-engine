import { useState } from 'react'
import { useGameStore, type ProcessEntry } from '../store'
import { StageTraceDetails, callCharsLabel } from './ProcessTraceDetails'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { ElapsedTime } from './ElapsedTime'

export interface GenerationStep {
  stage: string
  label: string
  /** 只有实际发生时才出现的步骤（例如审查失败后的修正）。 */
  optional?: boolean
  hint?: string
}

interface GenerationProgressProps {
  title: string
  subtitle?: string
  steps: GenerationStep[]
  onProcess?: () => void
  footer?: string
}

type StepStatus = 'pending' | 'active' | 'done' | 'failed'

function statusOf(entries: readonly ProcessEntry[], stage: string): { status: StepStatus; entry: ProcessEntry | null; attempts: number } {
  const matched = entries.filter((entry) => entry.stage === stage).sort((a, b) => a.startedAt - b.startedAt)
  const entry = matched[matched.length - 1] ?? null
  if (!entry) return { status: 'pending', entry: null, attempts: 0 }
  if (entry.status === 'running') return { status: 'active', entry, attempts: matched.length }
  if (entry.status === 'failed') return { status: 'failed', entry, attempts: matched.length }
  return { status: 'done', entry, attempts: matched.length }
}

function statusLabel(status: StepStatus): string {
  if (status === 'active') return '进行中'
  if (status === 'done') return '完成'
  if (status === 'failed') return '失败'
  return '等待'
}

function statusClass(status: StepStatus): string {
  if (status === 'active') return 'border-violet-400/50 bg-violet-500/10 text-violet-200'
  if (status === 'done') return 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
  if (status === 'failed') return 'border-red-400/40 bg-red-500/10 text-red-300'
  return 'border-slate-700 bg-slate-950/50 text-slate-500'
}

function durationText(ms: number | undefined): string {
  if (ms == null) return ''
  if (ms < 1000) return ms + 'ms'
  return (ms / 1000).toFixed(1) + 's'
}

/**
 * 生成阶段的统一进度卡：放在主内容区，不再占用顶部横幅。
 * 场景重新抽取、难度后的真相/审查/修正/开场都复用这一块。
 */
export function GenerationProgress({ title, subtitle, steps, onProcess, footer }: GenerationProgressProps) {
  const process = useGameStore((s) => s.process)
  const busy = useGameStore((s) => s.busy)
  const busyStartedAt = useGameStore((s) => s.busyStartedAt)
  const stageLabel = useGameStore((s) => s.stageLabel)
  const streamText = useGameStore((s) => s.streamText)
  const thinkingStream = useGameStore((s) => s.thinkingStream)
  const toolStream = useGameStore((s) => s.toolStream)
  const streamStage = useGameStore((s) => s.streamStage)
  const session = useGameStore((s) => s.session)
  const ended = !!session.state.ending
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>({})
  const entries = busyStartedAt == null ? process : process.filter((entry) => entry.startedAt >= busyStartedAt)
  const visibleSteps = steps.filter((step) => !step.optional || entries.some((entry) => entry.stage === step.stage))
  const active = [...entries].reverse().find((entry) => entry.status === 'running') ?? null
  const startedAt = busyStartedAt ?? active?.startedAt ?? entries[0]?.startedAt
  const totalAttempts = visibleSteps.reduce((sum, step) => sum + statusOf(entries, step.stage).attempts, 0)
  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="cinema-panel overflow-hidden rounded-2xl border border-slate-700/70 shadow-2xl">
        <div className="flex items-start gap-3 border-b border-slate-800/80 px-5 py-4">
          <span className="relative mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center">
            <span className="absolute inset-0 animate-spin rounded-full border-2 border-violet-400/20 border-t-violet-300" />
            <Icon name="sparkles" size={16} className="text-violet-300" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-slate-100">{title}</h2>
            <p className="mt-1 text-xs leading-5 text-slate-400">{stageLabel || subtitle || 'AI 正在工作…'}</p>
            <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-500">
              {startedAt ? <ElapsedTime startedAt={startedAt} /> : null}
              <span>·</span>
              <span>{busy ? '生成中' : '已结束'}{totalAttempts > 0 ? ' · ' + totalAttempts + ' 次模型调用' : ''}</span>
            </div>
          </div>
          {onProcess && (
            <button type="button" onClick={onProcess} className="shrink-0 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 py-1.5 text-[10px] text-violet-200 transition hover:bg-violet-500/20">
              查看过程
            </button>
          )}
        </div>
        <ol className="px-5 py-4">
          {visibleSteps.map((step, index) => {
            const result = statusOf(entries, step.stage)
            const status = result.status
            const latest = result.entry
            const stageEntries = entries.filter((entry) => entry.stage === step.stage).sort((a, b) => a.startedAt - b.startedAt)
            const open = expandedStages[step.stage] ?? false
            const canOpen = stageEntries.length > 0
            return (
              <li key={step.stage} className="relative pb-4 last:pb-0">
                {index < visibleSteps.length - 1 && <span className="absolute left-[11px] top-6 h-[calc(100%-8px)] w-px bg-slate-800" />}
                <button
                  type="button"
                  disabled={!canOpen}
                  aria-expanded={canOpen ? open : undefined}
                  onClick={() => setExpandedStages((current) => ({ ...current, [step.stage]: !open }))}
                  className="relative z-10 flex w-full items-start gap-3 text-left disabled:cursor-default"
                >
                  <span className={cx('mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px]', statusClass(status))}>
                    {status === 'done' ? <Icon name="check" size={12} /> : status === 'failed' ? <Icon name="alert" size={12} /> : <span>{index + 1}</span>}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={cx('text-[12px] font-medium', status === 'pending' ? 'text-slate-500' : 'text-slate-200')}>{step.label}</span>
                      <span className={cx('rounded-full border px-1.5 py-0.5 text-[9px]', statusClass(status))}>{statusLabel(status)}</span>
                      {result.attempts > 1 && <span className="text-[9px] text-slate-600">共 {result.attempts} 次</span>}
                      {latest?.durationMs != null && <span className="text-[9px] tabular-nums text-slate-600">{durationText(latest.durationMs)}</span>}
                    </span>
                    {latest?.note ? <span className="mt-1 block text-[10px] leading-5 text-amber-300/80">{latest.note}</span> : null}
                    {step.hint && status === 'pending' ? <span className="mt-1 block text-[10px] leading-5 text-slate-600">{step.hint}</span> : null}
                    {latest?.status === 'failed' && latest.error ? <span className="mt-1 block break-words text-[10px] leading-5 text-red-300/80">{latest.error}</span> : null}
                  </span>
                  {canOpen ? <span className="shrink-0 pt-0.5 text-[9px] text-slate-600">{open ? '▴ 收起' : '▾ 展开'}</span> : null}
                </button>
                {open && stageEntries.length > 0 && (
                  <div className="relative z-10 ml-9 mt-2 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                    {stageEntries.map((entry, attemptIndex) => (
                      <div key={entry.id} className="rounded-lg border border-slate-800/80 bg-slate-950/40 px-2.5 py-2">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[9px] text-slate-600">
                          {stageEntries.length > 1 ? <span>第 {attemptIndex + 1} 次</span> : null}
                          <span className={entry.status === 'failed' ? 'text-red-300' : entry.status === 'running' ? 'text-violet-300' : 'text-emerald-300'}>
                            {entry.status === 'running' ? '进行中' : entry.status === 'failed' ? '失败' : '完成'}
                          </span>
                          {entry.durationMs != null ? <span>{durationText(entry.durationMs)}</span> : null}
                          {entry.call ? <span>{callCharsLabel(entry.call)}</span> : null}
                        </div>
                        <StageTraceDetails
                          entry={entry}
                          busy={busy}
                          ended={ended}
                          streamText={streamText}
                          thinkingStream={thinkingStream}
                          toolStream={toolStream}
                          streamStage={streamStage}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ol>
        {footer && <div className="border-t border-slate-800/80 px-5 py-2.5 text-[10px] leading-5 text-slate-500">{footer}</div>}
      </div>
    </div>
  )
}
