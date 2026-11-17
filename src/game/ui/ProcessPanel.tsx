import { useEffect, useMemo, useRef, useState } from 'react'
import { useV4Store, type ProcessEntry } from '../store'
import { formatOutputForDisplay, formatReasoningForDisplay, formatRequestForDisplay, formatToolCallsForDisplay } from '../governance/journal'
import { TOOL_DEFS } from '../engine/tool-defs'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { ElapsedTime } from './ElapsedTime'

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
  epilogue: '后日谈',
}

const STAGE_ICON: Record<string, 'sparkles' | 'search' | 'shield' | 'pencil' | 'scroll' | 'brain' | 'scale' | 'refresh' | 'check'> = {
  scene_generate: 'sparkles',
  truth_generate: 'sparkles',
  truth_review: 'shield',
  truth_revise: 'pencil',
  opening: 'scroll',
  turn: 'scroll',
  state_sync: 'refresh',
  reasoning: 'brain',
  accuse: 'scale',
  epilogue: 'check',
}

function labelOf(entry: ProcessEntry): string {
  return PROCESS_LABEL[entry.stage] ?? entry.label ?? entry.stage
}

function statusMeta(entry: ProcessEntry): { text: string; className: string } {
  if (entry.status === 'running') return { text: '进行中', className: 'border-violet-400/40 bg-violet-500/10 text-violet-200' }
  if (entry.status === 'failed') return { text: '失败', className: 'border-red-400/40 bg-red-500/10 text-red-300' }
  return { text: '完成', className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' }
}

function durationLabel(entry: ProcessEntry): string {
  if (entry.durationMs == null) return ''
  if (entry.durationMs < 1000) return entry.durationMs + 'ms'
  return (entry.durationMs / 1000).toFixed(1) + 's'
}

function countTextChars(value: unknown): number {
  return typeof value === 'string' ? value.length : 0
}

interface CallCharStats {
  request: number
  tools: number
  response: number
  total: number
}

/** 请求消息 + 工具 Schema + 输出正文/思考/工具参数的字符数；只用于治理展示，不进入上下文。 */
function callCharStats(call: NonNullable<ProcessEntry['call']>): CallCharStats {
  const requestChars = (call.request?.messages ?? []).reduce((sum, message) => sum + countTextChars(message.content), 0)
  const toolChars = (call.tools ?? []).reduce((sum, name) => {
    const def = TOOL_DEFS.find((item) => item.function.name === name)
    return sum + (def ? JSON.stringify(def.function).length : 0)
  }, 0)
  const responseChars = countTextChars(call.response?.content) + countTextChars(call.response?.reasoning) + (call.response?.toolCalls?.length ? JSON.stringify(call.response.toolCalls).length : 0)
  return { request: requestChars, tools: toolChars, response: responseChars, total: requestChars + toolChars + responseChars }
}

function callCharsLabel(call: NonNullable<ProcessEntry['call']>): string {
  const stats = callCharStats(call)
  return '消息 ' + stats.request + ' / 工具Schema ' + stats.tools + ' / 输出 ' + stats.response + ' 字符'
}

/** 一条可折叠的"输入/思考/工具调用/输出"记录；每条独立，不混在一起。 */
function TraceItem({ title, meta, text, defaultOpen = false }: { title: string; meta?: string; text: string; defaultOpen?: boolean }) {
  return (
    <details className="rounded-lg border border-slate-800 bg-slate-950/60" open={defaultOpen || undefined}>
      <summary className="cursor-pointer list-none px-2.5 py-2 text-[10px] text-slate-400 transition hover:text-violet-200">
        <span className="font-semibold text-slate-300">{title}</span>
        {meta ? <span className="ml-2 text-[9px] text-slate-600">{meta}</span> : null}
      </summary>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-slate-800/70 px-2.5 py-2 font-mono text-[10px] leading-5 text-slate-400">{text}</pre>
    </details>
  )
}

function callMetaLabel(call: NonNullable<ProcessEntry['call']>): string {
  const params = call.request?.params
  return [call.model || '—', 'prompt ' + (call.promptId || '—'), params ? '参数 ' + JSON.stringify(params) : ''].filter(Boolean).join(' · ')
}

/** 客户端按工具名还原本轮实际发送的 Schema；只用于过程面板展示。 */
function toolSchemaText(names: readonly string[] | undefined): string {
  const defs = (names ?? [])
    .map((name) => TOOL_DEFS.find((item) => item.function.name === name))
    .filter((item): item is NonNullable<typeof item> => !!item)
  return defs.map((item) => JSON.stringify(item.function, null, 2)).join('\n\n')
}

/** 以最新一次调用的 turnId 归组，汇总该轮所有阶段（如 turn + state_sync）。 */
function latestTurnStats(entries: readonly ProcessEntry[]): { turnId: string; stats: CallCharStats } | null {
  let latest: NonNullable<ProcessEntry['call']> | null = null
  for (const entry of entries) {
    if (!entry.call) continue
    if (!latest || entry.call.startedAt > latest.startedAt) latest = entry.call
  }
  if (!latest) return null
  const stats: CallCharStats = { request: 0, tools: 0, response: 0, total: 0 }
  for (const entry of entries) {
    if (!entry.call || entry.call.turnId !== latest.turnId) continue
    const item = callCharStats(entry.call)
    stats.request += item.request
    stats.tools += item.tools
    stats.response += item.response
    stats.total += item.total
  }
  return { turnId: latest.turnId, stats }
}

function canReveal(entry: ProcessEntry, ended: boolean): boolean {
  if (!entry.call) return false
  // 终局裁决在玩家确认前绝不能把 verdict / reason / 证据判定展示出来。
  if (entry.stage === 'accuse' && !ended) return false
  return true
}

export function ProcessPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const process = useV4Store((s) => s.process)
  const session = useV4Store((s) => s.session)
  const streamText = useV4Store((s) => s.streamText)
  const thinkingStream = useV4Store((s) => s.thinkingStream)
  const toolStream = useV4Store((s) => s.toolStream)
  const streamStage = useV4Store((s) => s.streamStage)
  const busy = useV4Store((s) => s.busy)
  const scrollRef = useRef<HTMLDivElement>(null)
  const entries = useMemo(() => process.slice().sort((a, b) => a.startedAt - b.startedAt), [process])
  const turnStats = useMemo(() => latestTurnStats(entries), [entries])
  const running = entries.find((entry) => entry.status === 'running')
  const ended = !!session.state.ending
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
    <div className="fixed inset-0 z-[58] flex justify-end bg-black/35 backdrop-blur-[2px]" onClick={onClose}>
      <aside className="flex h-full w-full max-w-[480px] flex-col border-l border-slate-700/80 bg-slate-950/95 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-100"><Icon name="scroll" size={16} className="text-violet-300" />推理过程</h2>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">按发生顺序展示阶段；点击左侧节点或标题可收起整轮。失败调用会保留为独立条目，重试不会覆盖。发送给模型的输入、工具 Schema、模型思考、工具调用、模型回复分别是独立条目，默认折叠，展开可能剧透。</p>
            {turnStats && (
              <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-[10px] leading-5 text-slate-400">
                本轮请求+输出 <span className="font-semibold text-slate-200">{turnStats.stats.total} 字符</span>
                <span className="ml-1 text-slate-600">（消息 {turnStats.stats.request} · 工具Schema {turnStats.stats.tools} · 输出 {turnStats.stats.response}）</span>
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-slate-800 px-2 py-1 text-[10px] text-slate-400 hover:text-slate-200">关闭</button>
        </header>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {entries.length === 0 && <div className="rounded-xl border border-dashed border-slate-800 px-4 py-8 text-center text-xs leading-6 text-slate-500">还没有过程记录。开始生成案件或行动后，这里会按阶段显示。</div>}
          <ol className="relative space-y-3 before:absolute before:bottom-2 before:left-[15px] before:top-2 before:w-px before:bg-slate-800">
            {entries.map((entry) => {
              const meta = statusMeta(entry)
              const isRunning = entry.status === 'running'
              const call = entry.call
              const stats = call ? callCharStats(call) : null
              const requestText = call ? formatRequestForDisplay(call) : ''
              const reasoningText = call ? formatReasoningForDisplay(call) : ''
              const outputText = call ? formatOutputForDisplay(call) : ''
              const toolCallsText = call ? formatToolCallsForDisplay(call) : ''
              const metadata = call ? callMetaLabel(call) : ''
              const isOpen = expanded[entry.id] ?? isRunning
              return (
                <li key={entry.id} className="relative pl-9">
                  <button
                    type="button"
                    onClick={() => toggle(entry.id, isOpen)}
                    aria-expanded={isOpen}
                    title={isOpen ? '收起本轮' : '展开本轮'}
                    className={cx('absolute left-1.5 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border bg-slate-950 transition hover:scale-105', isRunning ? 'border-violet-400/60 text-violet-200' : entry.status === 'failed' ? 'border-red-400/50 text-red-300' : 'border-slate-700 text-slate-400')}
                  >
                    <Icon name={STAGE_ICON[entry.stage] ?? 'sparkles'} size={13} />
                  </button>
                  <div className={cx('rounded-xl border bg-slate-900/50', isRunning ? 'border-violet-500/30' : 'border-slate-800/80')}>
                    <div className="flex items-start gap-2 px-3 pt-2.5">
                      <button type="button" onClick={() => toggle(entry.id, isOpen)} className="min-w-0 flex-1 text-left">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[12px] font-medium text-slate-200">{labelOf(entry)}</span>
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
                      {entry.status === 'failed' && (
                        <div className="mb-2 rounded-lg border border-red-500/25 bg-red-500/5 px-2.5 py-2 text-[10px] leading-5 text-red-200">
                          <div className="font-semibold text-red-300">调用失败</div>
                          <div className="mt-0.5 break-words text-red-200/90">{entry.error ?? call?.response?.error ?? '模型调用失败，未返回错误详情'}</div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            {entry.retry && <button type="button" disabled={busy} onClick={() => { void entry.retry?.() }} className="rounded border border-red-400/40 px-2 py-1 text-[10px] text-red-200 hover:bg-red-500/15 disabled:cursor-not-allowed disabled:opacity-40">重试</button>}
                            {call && <span className="text-[9px] text-red-300/60">模型：{call.model || '未记录'} · prompt：{call.promptId || '未记录'} · 耗时 {durationLabel(entry) || '未知'}</span>}
                          </div>
                        </div>
                      )}

                      {call && canReveal(entry, ended) && (
                        <div className="space-y-1.5">
                          <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-1.5 text-[9px] leading-5 text-slate-500">
                            调用信息（不发给模型）：{metadata}
                          </div>
                          <TraceItem title="发送给模型" meta={'消息 ' + (stats?.request ?? 0) + ' 字符'} text={requestText} />
                          {entry.tools?.length ? (
                            <TraceItem title="工具 Schema" meta={entry.tools.join(' / ') + ' · ' + (stats?.tools ?? 0) + ' 字符'} text={toolSchemaText(entry.tools)} />
                          ) : null}
                          {isRunning ? (
                            entry.stage === streamStage ? (
                              <>
                                {thinkingStream ? <TraceItem title="模型思考（生成中）" meta={thinkingStream.length + ' 字符'} text={thinkingStream} /> : null}
                                {toolStream ? <TraceItem title="工具参数（生成中）" meta={toolStream.length + ' 字符'} text={toolStream} /> : null}
                                {streamText ? <TraceItem title="模型回复（生成中）" meta={streamText.length + ' 字符'} text={streamText} defaultOpen /> : null}
                                <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">等待模型返回；输入内容已经可以展开查看。</div>
                              </>
                            ) : (
                              <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">等待模型返回；输入内容已经可以展开查看。</div>
                            )
                          ) : (
                            <>
                              {reasoningText.trim() ? <TraceItem title="模型思考" meta={reasoningText.length + ' 字符'} text={reasoningText} /> : null}
                              {toolCallsText.trim() ? <TraceItem title="工具调用" meta={entry.tools?.join(' / ') || ''} text={toolCallsText} /> : null}
                              {outputText.trim() ? <TraceItem title="模型回复" meta={outputText.length + ' 字符'} text={outputText} /> : null}
                              {!outputText.trim() && !toolCallsText.trim() && !reasoningText.trim() && call.ok ? <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-2 text-[10px] text-slate-500">模型没有返回正文、思考或工具调用。</div> : null}
                            </>
                          )}
                        </div>
                      )}

                      {!call && isRunning && <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">请求正在构造，稍后可以展开查看。</div>}
                      {!isRunning && call && !canReveal(entry, ended) && <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2 text-[10px] leading-5 text-amber-200/80">裁决已返回，等待你在确认卡确认；判定内容在结算前不会展示。</p>}
                      {!isRunning && !call && <p className="text-[10px] text-slate-600">未保留该阶段的调用明细。</p>}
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
