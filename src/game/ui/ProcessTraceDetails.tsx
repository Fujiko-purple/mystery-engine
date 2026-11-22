import type { ProcessEntry } from '../store'
import type { JournalCall } from '../governance/journal'
import { formatDuration, formatOutputForDisplay, formatReasoningForDisplay, formatRequestForDisplay, formatToolCallsForDisplay } from '../governance/journal'
import { TOOL_DEFS } from '../engine/tool-defs'
import { PROCESS_STATUS, processStatusOf } from './process-appearance'
import { callCharStats, truncatedNotice } from './call-stats'
import { stageContainsTruth, stageOutputIsTruth } from './spoiler-stages'

/** 把持久化 JournalCall 转成阶段详情需要的运行时条目；复盘面板也复用这套渲染。 */
export function processEntryFromCall(call: JournalCall): ProcessEntry {
  const started = Date.parse(call.startedAt)
  const startedAt = Number.isFinite(started) ? started : Date.now()
  return {
    id: 'journal-' + call.turnId + '-' + call.stage + '-' + call.startedAt,
    stage: call.stage,
    label: call.stage,
    status: call.ok ? 'done' : (call.response?.error?.includes('已取消') ? 'stopped' : 'failed'),
    startedAt,
    endedAt: startedAt + (call.durationMs ?? 0),
    durationMs: call.durationMs,
    tools: call.tools,
    call,
    error: call.ok ? undefined : call.response?.error,
  }
}

/** 一条可折叠的"输入/思考/工具调用/输出"记录；每条独立，不混在一起。 */
export function TraceItem({ title, meta, note, text, defaultOpen = false }: { title: string; meta?: string; note?: string; text: string; defaultOpen?: boolean }) {
  return (
    <details className="rounded-lg border border-slate-800 bg-slate-950/60" open={defaultOpen || undefined}>
      <summary className="cursor-pointer list-none px-2.5 py-2 text-[10px] text-slate-400 transition hover:text-violet-200">
        <span className="font-semibold text-slate-300">{title}</span>
        {meta ? <span className="ml-2 text-[9px] text-slate-600">{meta}</span> : null}
      </summary>
      {note ? <p className="border-t border-slate-800/70 px-2.5 py-1.5 text-[9px] leading-4 text-slate-500">{note}</p> : null}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-slate-800/70 px-2.5 py-2 font-mono text-[10px] leading-5 text-slate-400">{text}</pre>
    </details>
  )
}

/** 流式区间：第一条增量到最后一条增量；0ms 表示只有一个分片，显示为 <0.1s。 */
function durationShort(ms: number): string {
  return ms > 0 ? formatDuration(ms) : '<0.1s'
}

function timingText(ms: number | undefined, label: string): string {
  if (ms === undefined) return ''
  return ' · ' + label + ' ' + durationShort(ms)
}

export function callMetaLabel(call: NonNullable<ProcessEntry['call']>): string {
  const params = call.request?.params
  const model = call.profileName ? call.profileName + ' / ' + (call.model || '—') : (call.model || '—')
  return [model, 'prompt ' + (call.promptId || '—'), params ? '参数 ' + JSON.stringify(params) : '', tokenUsageLabel(call)].filter(Boolean).join(' · ')
}

/** 服务商返回了用量才显示；旧记录写死的全 0 不显示（不冒充「用了 0 token」）。 */
export function tokenUsageLabel(call: NonNullable<ProcessEntry['call']>): string {
  const usage = call.tokenUsage
  const prompt = Number(usage?.promptTokens ?? 0)
  const completion = Number(usage?.completionTokens ?? 0)
  if (!usage || !(prompt + completion > 0)) return ''
  const cached = Number(usage.cachedTokens ?? 0)
  return 'Token 输入 ' + prompt + ' / 输出 ' + completion + (cached > 0 ? ' / 缓存命中 ' + cached : '')
}

/** 旧记录兼容：按工具名还原本轮 Schema（新记录会直接带 toolSchema）。 */
export function toolSchemaText(names: readonly string[] | undefined): string {
  const defs = (names ?? [])
    .map((name) => TOOL_DEFS.find((item) => item.function.name === name))
    .filter((item): item is NonNullable<typeof item> => !!item)
  return defs.map((item) => JSON.stringify(item.function, null, 2)).join('\n\n')
}

/**
 * 本条调用真正下发的 Schema。
 * 阶段专属契约（accusation_rebound 的 submit_turn）必须看记录，不能按工具名反推。
 */
export function callToolSchemaText(call: NonNullable<ProcessEntry['call']>): string {
  if (call.toolSchema && call.toolSchema.trim()) return call.toolSchema
  return toolSchemaText(call.tools)
}

interface StageTraceDetailsProps {
  entry: ProcessEntry
  busy: boolean
  ended: boolean
  /** 真相是否已揭晓给玩家；省略时按 ended 处理（旧调用方行为不变）。揭晓后不再显示剧透提示。 */
  truthRevealed?: boolean
  /** 裁决已返回、玩家还没点「确认主张」：这之前不摊开模型回复 / 思考 / 工具参数，避免看答案再改口。 */
  accusePending?: boolean
  streamText: string
  thinkingStream: string
  toolStream: string
  streamStage: string | null
}

/**
 * 单个阶段的展开内容：失败原因 / 调用元信息 / 发给模型的消息 / 工具 Schema /
 * 思考 / 工具参数 / 工具调用 / 回复。过程抽屉、生成进度卡、运行记录复盘共用这一份。
 */
export function StageTraceDetails({ entry, busy, ended, truthRevealed, accusePending, streamText, thinkingStream, toolStream, streamStage }: StageTraceDetailsProps) {
  const call = entry.call
  const stats = call ? callCharStats(call) : null
  const timing = call?.timing
  const timingSummary = [
    timing?.thinkingMs !== undefined ? '思考 ' + durationShort(timing.thinkingMs) : '',
    timing?.textMs !== undefined ? '正文 ' + durationShort(timing.textMs) : '',
    timing?.toolArgsMs !== undefined ? '参数流 ' + durationShort(timing.toolArgsMs) : '',
  ].filter(Boolean).join(' · ')
  const requestText = call ? formatRequestForDisplay(call) : ''
  const reasoningText = call ? formatReasoningForDisplay(call) : ''
  const outputText = call ? formatOutputForDisplay(call) : ''
  // 叙事阶段常把正文放进工具参数的 body；没有 content 时把 body 当作模型回复展示，
  // 完整工具参数仍在「工具调用」里，避免用户以为模型没有回复。
  const toolBody = call?.response?.toolCalls
    ?.map((tool) => (tool.args && typeof tool.args.body === 'string' ? tool.args.body : ''))
    .find((body) => body.trim().length > 0) ?? ''
  const replyFromToolBody = !outputText.trim() && !!toolBody.trim()
  const replyText = outputText.trim() ? outputText : toolBody
  const toolCallsText = call ? formatToolCallsForDisplay(call) : ''
  const metadata = call ? callMetaLabel(call) : ''
  const status = processStatusOf(entry)
  const appearance = PROCESS_STATUS[status]
  const isRunning = status === 'running'
  const trace = appearance.trace
  const toolNames = entry.tools?.join(' / ') || '工具调用'
  const revealed = truthRevealed ?? ended
  // P0-3a：裁决结果在玩家点「确认主张」之前不给看。整条记录仍保留（透明的输入、Schema 照旧），
  // 只挡住带答案的三块：模型思考、模型回复、工具调用参数——否则「先看答案再返回修改」等于免费预检。
  const hideAccuseAnswer = entry.stage === 'accuse' && accusePending === true && !revealed
  const spoilerStage = stageContainsTruth(entry.stage)
  // 真相三阶段 / State-Sync / 裁决的「生成中回复」就是真相本身：不自动摊开，等玩家自己点
  const openStreamReply = revealed || !stageOutputIsTruth(entry.stage)

  return (
    <div className="space-y-2">
      {(status === 'failed' || status === 'stopped') && trace && (
        <div className={'rounded-lg border px-2.5 py-2 text-[10px] leading-5 ' + trace.box}>
          <div className={'font-semibold ' + trace.title}>{trace.label}</div>
          <div className={'mt-0.5 break-words ' + trace.text}>{entry.error ?? call?.response?.error ?? '模型调用失败，未返回错误详情'}</div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {entry.retry && <button type="button" disabled={busy} onClick={() => { void entry.retry?.() }} className={'rounded border px-2 py-1 text-[10px] disabled:cursor-not-allowed disabled:opacity-40 ' + trace.retry}>重试</button>}
            {call && <span className={'text-[9px] ' + trace.meta}>模型：{call.model || '未记录'} · prompt：{call.promptId || '未记录'} · 耗时 {entry.durationMs != null ? (entry.durationMs < 1000 ? entry.durationMs + 'ms' : (entry.durationMs / 1000).toFixed(1) + 's') : '未知'}</span>}
          </div>
        </div>
      )}

      {call && (
        <div className="space-y-1.5">
          <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-1.5 text-[9px] leading-5 text-slate-500">
            调用信息（不发给模型）：{metadata}
          </div>
          {timingSummary && (
            <div
              title="各段为第一条到最后一条流式增量的区间，可能互相重叠；总耗时见阶段标题"
              className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-1.5 text-[9px] leading-5 text-slate-500"
            >
              本次调用 {durationShort(call.durationMs)} · {timingSummary}
            </div>
          )}
          {entry.stage === 'accuse' ? (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[9px] leading-5 text-amber-200/80">
              {revealed
                ? '本局已结束：这是当时的裁决调用记录。'
                : hideAccuseAnswer
                  ? '裁决已返回但主张还没确认：确认前不显示模型思考、回复与工具参数，确认后可在本条记录里查看。'
                  : '含裁决结果（verdict / reason / missingEvidenceIds），展开即剧透。'}
            </div>
          ) : spoilerStage && !revealed ? (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[9px] leading-5 text-amber-200/80">
              剧透提示：这一阶段的记录带着真相（世界真相、人物秘密、证据指向等），下面的条目展开即剧透，结局揭晓后再看更好。
            </div>
          ) : null}
          <TraceItem title="发送给模型" meta={'消息 ' + (stats?.request ?? 0) + ' 字符'} note={truncatedNotice(call)} text={requestText} />
          {entry.tools?.length ? (
            <TraceItem title="工具 Schema" meta={entry.tools.join(' / ') + ' · ' + (stats?.tools ?? 0) + ' 字符'} text={callToolSchemaText(call)} />
          ) : null}
          {isRunning ? (
            entry.stage === streamStage ? (
              <>
                {thinkingStream ? <TraceItem title="模型思考（生成中）" meta={thinkingStream.length + ' 字符'} text={thinkingStream} /> : null}
                {toolStream ? <TraceItem title="工具参数（生成中）" meta={toolStream.length + ' 字符'} text={toolStream} /> : null}
                {streamText ? <TraceItem title="模型回复（生成中）" meta={streamText.length + ' 字符'} text={streamText} defaultOpen={openStreamReply} /> : null}
                <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">等待模型返回；输入内容已经可以展开查看。</div>
              </>
            ) : (
              <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">等待模型返回；输入内容已经可以展开查看。</div>
            )
          ) : (
            <>
              {!hideAccuseAnswer && reasoningText.trim() ? <TraceItem title="模型思考" meta={reasoningText.length + ' 字符' + timingText(timing?.thinkingMs, '思考')} text={reasoningText} /> : null}
              {!hideAccuseAnswer && replyText.trim() ? (
                <TraceItem
                  title={replyFromToolBody ? '模型回复（正文，来自工具参数 body）' : '模型回复'}
                  meta={replyText.length + ' 字符' + timingText(timing?.textMs, '正文')}
                  text={replyText}
                />
              ) : null}
              {!hideAccuseAnswer && toolCallsText.trim() ? (
                <TraceItem
                  title="工具调用（模型输出）"
                  meta={toolNames + ' · ' + toolCallsText.length + ' 字符' + timingText(timing?.toolArgsMs, '参数流')}
                  note={'这是模型本轮输出的一部分：模型选择了 ' + toolNames + '，并给出结构化参数；不是程序另起一次模型调用。各条目字数为分项展示，不要求相加等于头部输出总数。'}
                  text={toolCallsText}
                />
              ) : null}
              {!hideAccuseAnswer && !replyText.trim() && !toolCallsText.trim() && !reasoningText.trim() && call.ok ? <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-2 text-[10px] text-slate-500">模型没有返回正文、思考或工具调用。</div> : null}
            </>
          )}
        </div>
      )}

      {!call && isRunning && <div className="rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-2 text-[10px] text-violet-300">请求正在构造，稍后可以展开查看。</div>}
      {!isRunning && !call && <p className="text-[10px] text-slate-600">未保留该阶段的调用明细。</p>}
    </div>
  )
}
