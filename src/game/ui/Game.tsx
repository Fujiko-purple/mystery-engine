import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../store'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { ElapsedTime } from './ElapsedTime'
import { LoadingSpinner } from './LoadingSpinner'
import { ConfirmDialog } from './ConfirmDialog'
import { PROTAGONIST_FIELDS, type Protagonist } from '../domain/blueprint'
import type { PlayerView } from '../domain/views'

/** 故事流用叙事化称谓（序章/调查/终章）；档案与时间线共用 step-display 的步骤名。 */
const STEP_LABEL: Record<string, string> = {
  opening: '序章',
  action: '调查',
  reasoning: '推理',
  epilogue: '终章',
}

function RiskBar({ risk, maxRisk }: { risk: number; maxRisk: number }) {
  const tone = risk <= 0 ? 'text-emerald-300' : risk >= maxRisk ? 'text-red-300' : 'text-amber-300'
  return (
    <div className="flex items-center gap-2" title="警戒/鲁莽值：常规探索不增加；无据污蔑、威胁、破坏现场才会升高">
      <span className={cx('text-[10px] tabular-nums', tone)}>警戒 {risk}/{maxRisk}</span>
      <div className="flex gap-1">
        {Array.from({ length: Math.max(0, maxRisk) }, (_, index) => (
          <span key={index} className={cx('h-1.5 w-5 rounded-full transition', index < risk ? (risk >= maxRisk ? 'bg-red-400' : 'bg-amber-400') : 'bg-slate-800')} />
        ))}
      </div>
    </div>
  )
}

function Notebook({ view }: { view: PlayerView }) {
  const [tab, setTab] = useState<'evidence' | 'notes' | 'suspicions' | 'npcs'>('evidence')
  const unresolved = view.suspicions.filter((item) => !item.resolved).length
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-slate-800/80 px-3 pb-2 pt-3">
        <div className="flex items-center justify-between">
          <h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90"><Icon name="key" size={13} className="text-amber-400/80" />调查卷宗</h2>
          <span className="text-[10px] tabular-nums text-slate-500">{view.discoveredEvidence.length} 证据 · {unresolved} 疑点</span>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1 rounded-lg border border-slate-800/70 bg-slate-950/70 p-1">
          {([
            ['evidence', '证据'],
            ['notes', '笔记'],
            ['suspicions', '疑点'],
            ['npcs', '人物'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => setTab(id)}
              className={cx('rounded-md px-1.5 py-1 text-[10px] transition', tab === id ? 'bg-amber-400/15 text-amber-200' : 'text-slate-500 hover:text-slate-300')}>
              {label}
            </button>
          ))}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {tab === 'evidence' && (view.discoveredEvidence.length === 0 ? <Empty text="尚未发现核心证据。去现场看看，或向人物提问。" /> : (
          <ul className="space-y-1.5">
            {view.discoveredEvidence.map((item) => (
              <li key={item.evidenceId} className={cx('rounded-lg border px-2.5 py-2', item.isNew ? 'border-amber-400/50 bg-amber-400/10' : 'border-slate-800/70 bg-slate-950/50')}>
                <div className="flex items-center gap-1.5 text-[9px] text-slate-500"><span className="rounded bg-slate-800 px-1 py-0.5">{item.category}</span><span className="tabular-nums">{item.evidenceId}</span></div>
                <p className="mt-1 text-[12px] font-medium leading-5 text-amber-100">{item.title}</p>
                <p className="mt-0.5 text-[11px] leading-5 text-slate-400">{item.factText}</p>
                {item.sources.length > 0 && <p className="mt-1 text-[9px] text-slate-600">来源：{item.sources.join(' / ')}</p>}
              </li>
            ))}
          </ul>
        ))}
        {tab === 'notes' && (view.notes.length === 0 ? <Empty text="还没有随手笔记。" /> : (
          <ul className="space-y-1.5">{view.notes.map((note) => (
            <li key={note.id} className={cx('rounded-lg border px-2.5 py-2', note.isNew ? 'border-violet-400/40 bg-violet-500/10' : 'border-slate-800/70 bg-slate-950/50')}>
              <div className="text-[9px] text-slate-500">{note.category}</div>
              <p className="mt-1 text-[11px] leading-5 text-slate-300">{note.text}</p>
            </li>
          ))}</ul>
        ))}
        {tab === 'suspicions' && (view.suspicions.length === 0 ? <Empty text="还没有形成明确疑点。" /> : (
          <ul className="space-y-1.5">{view.suspicions.map((item) => (
            <li key={item.id} className={cx('rounded-lg border px-2.5 py-2', item.resolved ? 'border-slate-800/50 bg-slate-950/30' : item.isNew ? 'border-violet-400/40 bg-violet-500/10' : 'border-slate-800/70 bg-slate-950/50')}>
              <p className={cx('text-[11px] leading-5', item.resolved ? 'text-slate-600 line-through' : 'text-slate-300')}>{item.text}</p>
              {item.resolved && item.resolutionNote && <p className="mt-1 text-[10px] text-emerald-400/80">已解：{item.resolutionNote}</p>}
            </li>
          ))}</ul>
        ))}
        {tab === 'npcs' && (
          <div className="space-y-1.5">
            <PlayerIdentityCard protagonist={view.premise.protagonist} />
            {view.npcs.length === 0 ? <Empty text="这个案件没有需要交涉的人物，焦点在环境与记录。" /> : (
              <ul className="space-y-1.5">{view.npcs.map((npc) => (
                <li key={npc.id} className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-2.5 py-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-medium text-slate-200">{npc.name}</span>
                    <AttitudeBadge attitude={npc.attitude} />
                  </div>
                  <p className="mt-1 text-[10px] text-slate-500">{npc.publicIdentity}</p>
                </li>
              ))}</ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="px-3 py-10 text-center text-[11px] leading-6 text-slate-500">{text}</p>
}

/** 身份字段的中文标签；顺序统一取自 PROTAGONIST_FIELDS，避免 UI 与校验顺序漂移。 */
const PROTAGONIST_LABELS: Record<keyof Protagonist, string> = {
  role: '身份',
  connection: '与案件的关系',
  stake: '你为什么介入',
  access: '你能做什么',
  limits: '你不知道什么',
}
const PROTAGONIST_ROWS = PROTAGONIST_FIELDS.map((key) => ({ key, label: PROTAGONIST_LABELS[key] }))

/**
 * 玩家身份卡：新案件显示五字段；旧案件没有 protagonist 时只显示「未记录身份」，
 * 不补写、不伪造。
 */
function MissingIdentity() {
  return (
    <div data-player-identity className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-2.5 py-2">
      <div className="text-[9px] tracking-[0.16em] text-slate-500">你</div>
      <p className="mt-1 text-[10px] leading-5 text-slate-600">本案未记录玩家身份。</p>
    </div>
  )
}

function PlayerIdentityCard({ protagonist }: { protagonist?: Protagonist }) {
  if (!protagonist) return <MissingIdentity />
  const rows = PROTAGONIST_ROWS.filter((item) => (protagonist[item.key] ?? '').trim().length > 0)
  if (rows.length === 0) return <MissingIdentity />
  return (
    <div data-player-identity className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-2.5 py-2.5">
      <div className="inline-flex items-center gap-1 text-[9px] tracking-[0.16em] text-violet-200/80">
        <Icon name="users" size={10} />你
      </div>
      <dl className="mt-1.5 space-y-1.5">
        {rows.map((item) => (
          <div key={item.key}>
            <dt className="text-[9px] text-violet-300/60">{item.label}</dt>
            <dd className="mt-0.5 text-[11px] leading-5 text-slate-200">{protagonist[item.key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function AttitudeBadge({ attitude }: { attitude: string }) {
  const config: Record<string, { label: string; className: string }> = {
    cooperative: { label: '配合', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' },
    guarded: { label: '戒备', className: 'border-amber-500/30 bg-amber-500/10 text-amber-300' },
    hostile: { label: '敌对', className: 'border-red-500/30 bg-red-500/10 text-red-300' },
    fled: { label: '已离开', className: 'border-slate-600 bg-slate-800/60 text-slate-400' },
  }
  const item = config[attitude] ?? config.guarded
  return <span className={cx('rounded-full border px-1.5 py-0.5 text-[9px]', item.className)}>{item.label}</span>
}

function Story({ view, busy, streamText }: { view: PlayerView; busy: boolean; streamText: string }) {
  const history = useGameStore((s) => s.history)
  const busyStartedAt = useGameStore((s) => s.busyStartedAt)
  const stageLabel = useGameStore((s) => s.stageLabel)
  const branch = useGameStore((s) => s.branch)
  const regenerateOpening = useGameStore((s) => s.regenerateOpening)
  const regenerateTurn = useGameStore((s) => s.regenerateTurn)
  const regenerateReasoning = useGameStore((s) => s.regenerateReasoning)
  const scrollRef = useRef<HTMLDivElement>(null)
  const entryRefs = useRef(new Map<string, HTMLElement>())
  const stickRef = useRef(true)
  const [follow, setFollow] = useState(true)
  interface PendingAction { kind: 'branch' | 'regenerate'; turnId: string; stepType: string; turnSeq: number }
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const actionEntries = history.filter((entry) => entry.stepType === 'action' && entry.playerInput)
  const branchTitleFor = (action: PendingAction): string =>
    action.stepType === 'opening' ? '开场分支' : action.stepType === 'reasoning' ? '第' + action.turnSeq + '轮推理分支' : '第' + action.turnSeq + '轮分支'
  const pendingTitle = !pendingAction ? '' : pendingAction.kind === 'branch' ? '从这里新建分支？' : pendingAction.stepType === 'opening' ? '重新生成开场？' : pendingAction.stepType === 'reasoning' ? '重新生成这次复盘？' : '重新生成这条回复？'
  const pendingMessage = !pendingAction ? '' : pendingAction.kind === 'branch'
    ? '会从这条回复新建分支，当前分支完整保留；创建成功后会提示新分支名称。'
    : pendingAction.stepType === 'opening'
      ? '会从开场前新建分支并重新生成开场，当前分支和后续回合完整保留。'
      : '会从这条回复之前的检查点新建分支，并把同一段玩家输入重新发给 AI；当前分支完整保留。'
  function runPendingAction(): void {
    const action = pendingAction
    setPendingAction(null)
    if (!action) return
    if (action.kind === 'branch') { branch(action.turnId, branchTitleFor(action)); return }
    if (action.stepType === 'opening') void regenerateOpening()
    else if (action.stepType === 'reasoning') void regenerateReasoning(action.turnId)
    else void regenerateTurn(action.turnId)
  }

  function jumpToTurn(turnId: string): void {
    const container = scrollRef.current
    const node = entryRefs.current.get(turnId)
    if (!container || !node) return
    stickRef.current = false
    setFollow(false)
    const top = node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
  }
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (history.length <= 1) { el.scrollTop = 0; return }
    if (!stickRef.current) return
    el.scrollTop = el.scrollHeight
  }, [history.length, streamText, busy])
  function onScroll() {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96
    stickRef.current = atBottom
    setFollow(atBottom)
  }
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90"><Icon name="scroll" size={13} className="text-amber-400/80" />故事流</h2>
          <span className="truncate text-[10px] text-slate-500">{view.premise.sceneName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[10px] text-slate-500">
          <RiskBar risk={view.risk} maxRisk={view.maxRisk} />
          <span className="tabular-nums">第 {view.turnCount} 回合</span>
        </div>
      </header>
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        {view.premise.openingHook && history.length === 0 && (
          <div className="mb-5 rounded-xl border border-amber-500/15 bg-amber-500/5 px-3 py-2 text-[11px] italic leading-relaxed text-amber-100/70">◆ {view.premise.openingHook}</div>
        )}
        <div className="space-y-6">
          {history.map((entry, index) => (
            <article
              key={entry.turnId + index}
              ref={(node) => {
                if (node) entryRefs.current.set(entry.turnId, node)
                else entryRefs.current.delete(entry.turnId)
              }}
              className="relative rounded-xl pl-5"
            >
              <span className={cx('absolute left-0 top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-950', entry.stepType === 'opening' ? 'bg-violet-400/80' : entry.stepType === 'reasoning' ? 'bg-sky-400/70' : 'bg-amber-400/70')} />
              <div className="mb-1.5 flex min-w-0 items-center gap-2 text-[10px] text-slate-500">
                <span className={cx('shrink-0 font-semibold', entry.stepType === 'opening' ? 'text-violet-300/80' : 'text-amber-300/70')}>{STEP_LABEL[entry.stepType] ?? entry.stepType}{entry.stepType === 'action' ? ' · 第 ' + entry.turnSeq + ' 回合' : ''}</span>
              </div>
              {entry.playerInput && (
                <div className="mb-3 flex justify-end" data-story-user={entry.turnId}>
                  <div className="max-w-[88%] rounded-2xl border border-slate-700/70 bg-slate-800/60 px-3.5 py-2.5 shadow-sm">
                    <p className="whitespace-pre-wrap text-[13px] leading-6 text-slate-100/90">{entry.playerInput}</p>
                  </div>
                </div>
              )}
              {entry.narratorBody && <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>}
              {entry.narratorBody && !busy && !view.ending && (
                <div className="mt-1.5 flex items-center justify-end gap-1 text-slate-400">
                  <button
                    type="button"
                    data-message-action="branch"
                    title="从这里新建分支（当前分支保留）"
                    aria-label="从这里新建分支"
                    onClick={() => setPendingAction({ kind: 'branch', turnId: entry.turnId, stepType: entry.stepType, turnSeq: entry.turnSeq })}
                    className="rounded-md p-1.5 transition hover:bg-slate-800/60 hover:text-slate-300"
                  >
                    <Icon name="branch" size={14} />
                  </button>
                  <button
                    type="button"
                    data-message-action="regenerate"
                    title={entry.stepType === 'opening' ? '重新生成开场（新分支）' : entry.stepType === 'reasoning' ? '重新生成这次复盘（新分支）' : '重新生成这条回复（新分支）'}
                    aria-label="重新生成这条回复"
                    onClick={() => setPendingAction({ kind: 'regenerate', turnId: entry.turnId, stepType: entry.stepType, turnSeq: entry.turnSeq })}
                    className="rounded-md p-1.5 transition hover:bg-slate-800/60 hover:text-slate-300"
                  >
                    <Icon name="refresh" size={14} />
                  </button>
                </div>
              )}
            </article>
          ))}
          {busy && (
            <article data-action-loading className="relative pl-5">
              <span className="absolute left-0 top-1.5 h-2 w-2 animate-pulse rounded-full bg-violet-400 ring-2 ring-slate-950" />
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[10px] text-violet-300/80">
                <LoadingSpinner size={16} icon="brain" />
                <span>{stageLabel || (streamText ? '正在书写…' : '正在推演…')}</span>
                {busyStartedAt != null && <><span className="text-slate-600">·</span><ElapsedTime startedAt={busyStartedAt} /></>}
              </div>
              {streamText ? <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(streamText)}<span className="stream-cursor" aria-hidden="true" /></div> : <div className="space-y-2 py-1"><div className="h-3 w-11/12 animate-pulse rounded bg-slate-800/70" /><div className="h-3 w-4/5 animate-pulse rounded bg-slate-800/50" /><div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/40" /></div>}
            </article>
          )}
        </div>
      </div>
      {actionEntries.length > 0 && (
        <nav aria-label="玩家发言跳转" data-turn-rail className="absolute right-1.5 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center gap-0.5 sm:flex">
          {actionEntries.map((entry) => (
            <button
              key={entry.turnId}
              type="button"
              data-turn-rail-item
              title={'跳到第 ' + entry.turnSeq + ' 回合：' + entry.playerInput.slice(0, 32)}
              aria-label={'跳到第 ' + entry.turnSeq + ' 回合玩家发言'}
              onClick={() => jumpToTurn(entry.turnId)}
              className="group flex h-3 w-4 items-center justify-center"
            >
              <span className="h-1 w-1 rounded-full bg-slate-600/80 transition group-hover:scale-125 group-hover:bg-slate-300" />
            </button>
          ))}
        </nav>
      )}
      {!follow && <button type="button" onClick={() => { stickRef.current = true; setFollow(true); const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight }} className="absolute bottom-3 right-3 z-10 rounded-full border border-amber-400/40 bg-slate-950 px-3 py-1.5 text-[11px] text-amber-200 shadow-lg">↓ 回到最新</button>}
      <ConfirmDialog
        open={!!pendingAction}
        title={pendingTitle}
        message={pendingMessage}
        confirmLabel={pendingAction?.kind === 'branch' ? '新建分支' : '重新生成'}
        tone="primary"
        onConfirm={runPendingAction}
        onCancel={() => setPendingAction(null)}
      />
    </div>
  )
}

export function Dock({ onReasoning, onVerdict, onTimeline, onEnding, onLog }: { onReasoning: () => void; onVerdict: () => void; onTimeline: () => void; onEnding: () => void; onLog: () => void }) {
  const view = useGameStore((s) => s.view)
  const busy = useGameStore((s) => s.busy)
  const act = useGameStore((s) => s.act)
  const [selected, setSelected] = useState<string | null>(null)
  const [free, setFree] = useState('')
  if (!view) return null
  const ended = view.phase === 'ended' || !!view.ending
  const options = view.options.slice(0, 4)
  function submit() {
    if (ended) return
    if (busy) return
    if (selected) { const text = selected; setSelected(null); void act(text) }
    else if (free.trim()) { const text = free.trim(); setFree(''); void act(text) }
  }
  return (
    <section className="cinema-panel shrink-0 overflow-hidden rounded-2xl border border-slate-700/70 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90"><Icon name="gamepad" size={13} className="text-amber-400/80" />行动</span>
          <RiskBar risk={view.risk} maxRisk={view.maxRisk} />
        </div>
        <div className="flex items-center gap-1.5">
          <DockButton onClick={onReasoning} icon="brain" label="推理" />
          <DockButton onClick={onVerdict} icon="scale" label={view.uiTerminology.actionLabel} accent />
          <DockButton onClick={onTimeline} icon="network" label="时间线" />
          <DockButton onClick={onLog} icon="scroll" label="复盘" />
          {ended && <DockButton onClick={onEnding} icon="trophy" label="查看结局" />}
        </div>
      </div>
      <div className="px-3 py-2.5">
        <div className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0">
          {options.map((option, index) => (
            <button key={option + index} type="button" disabled={busy || ended} onClick={() => setSelected((current) => current === option ? null : option)}
              className={cx('rise-in flex min-h-[48px] min-w-[240px] shrink-0 items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left text-[12px] leading-snug transition sm:min-w-0 sm:shrink', selected === option ? 'border-violet-400 bg-violet-500/15 text-slate-100' : 'border-slate-700/70 bg-slate-950/50 text-slate-300 hover:border-amber-400/50 hover:bg-slate-900/80 disabled:opacity-50')}>
              <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold', selected === option ? 'border-violet-300 bg-violet-500/25 text-violet-100' : 'border-slate-700 text-violet-300/90')}>{index + 1}</span>
              <span className="min-w-0 flex-1">{option}</span>
              {selected === option && <Icon name="check" size={13} className="shrink-0 text-violet-300" />}
            </button>
          ))}
        </div>
        {options.length === 0 && <p className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-3 text-center text-[11px] text-slate-500">这一回合没有推荐行动；直接输入你想做的事。</p>}
        <div className="mt-2 flex items-center gap-2">
          <input value={free} onChange={(event) => setFree(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') submit() }} disabled={busy || ended}
            placeholder="自由行动：描述你想做的事（检查、追问、移动、对峙……）"
            className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50" />
          <button type="button" onClick={submit} disabled={busy || ended || (!selected && !free.trim())} className="shrink-0 rounded-lg bg-violet-600 px-4 py-2 text-[11px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">
            {ended ? '已结束' : busy ? '等待…' : '执行'}
          </button>
        </div>
        <p className="mt-2 text-[9px] text-slate-600">常规探索不消耗资源。无据污蔑、威胁、破坏现场才会提高警戒。</p>
      </div>
    </section>
  )
}

function DockButton({ onClick, icon, label, accent }: { onClick: () => void; icon: 'brain' | 'scale' | 'network' | 'trophy' | 'scroll'; label: string; accent?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cx('inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] transition', accent ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200')}>
      <Icon name={icon} size={11} />{label}
    </button>
  )
}

export function Game({ onReasoning, onVerdict, onTimeline, onEnding, onLog }: { onReasoning: () => void; onVerdict: () => void; onTimeline: () => void; onEnding: () => void; onLog: () => void }) {
  const view = useGameStore((s) => s.view)
  const busy = useGameStore((s) => s.busy)
  const streamText = useGameStore((s) => s.streamText)
  const [pane, setPane] = useState<'story' | 'notebook'>('story')
  if (!view) return <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">案件状态载入失败：请打开设置查看错误，或返回大厅重开。</div>
  const current = view.locations.find((item) => item.current)
  return (
    <div className="flex h-[calc(100dvh-10rem)] min-h-[520px] flex-col gap-2.5 lg:h-[calc(100dvh-8.5rem)]">
      <div className="flex items-center gap-2 lg:hidden">
        <div className="flex flex-1 items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-950 p-1">
          {(['story', 'notebook'] as const).map((id) => (
            <button key={id} type="button" onClick={() => setPane(id)} className={cx('flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition', pane === id ? 'bg-amber-400/10 text-amber-200' : 'text-slate-500 hover:text-slate-300')}>
              {id === 'story' ? '故事流' : '调查卷宗'}
            </button>
          ))}
        </div>
        <RiskBar risk={view.risk} maxRisk={view.maxRisk} />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[280px_minmax(0,1fr)_300px] xl:grid-cols-[320px_minmax(0,1fr)_340px]">
        <aside className={cx('min-h-0', pane === 'notebook' ? 'flex' : 'hidden', 'lg:flex')}>
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60"><Notebook view={view} /></div>
        </aside>
        <main className={cx('min-h-0', pane === 'story' ? 'flex' : 'hidden', 'lg:flex')}>
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60"><Story view={view} busy={busy} streamText={streamText} /></div>
        </main>
        <aside className="hidden min-h-0 lg:flex">
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60">
            <header className="shrink-0 border-b border-slate-800/80 px-3 py-2.5"><h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90"><Icon name="search" size={13} className="text-amber-400/80" />现场</h2></header>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              <div className="rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="text-[10px] text-slate-500">当前位置</div>
                <div className="mt-1 text-sm font-medium text-slate-200">{current?.name ?? view.premise.sceneName}</div>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">{current?.publicDesc ?? view.premise.sceneDesc}</p>
              </div>
              <div className="mt-3 rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="flex items-center justify-between text-[10px] text-slate-500"><span>警戒 / 鲁莽</span><span className="tabular-nums">{view.risk}/{view.maxRisk}</span></div>
                <div className="mt-2 flex gap-1">{Array.from({ length: Math.max(0, view.maxRisk) }, (_, index) => <span key={index} className={cx('h-2 flex-1 rounded-full', index < view.risk ? (view.risk >= view.maxRisk ? 'bg-red-400' : 'bg-amber-400') : 'bg-slate-800')} />)}</div>
                <p className="mt-2 text-[9px] leading-4 text-slate-600">{view.lastRiskReason || '目前没有触发警戒。'}</p>
              </div>
              <div className="mt-3 rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="text-[10px] text-slate-500">在场人物</div>
                {view.npcs.filter((npc) => npc.attitude !== 'fled').length === 0 ? <p className="mt-2 text-[11px] text-slate-600">暂无人物。</p> : <ul className="mt-2 space-y-2">{view.npcs.filter((npc) => npc.attitude !== 'fled').map((npc) => <li key={npc.id} className="flex items-center justify-between gap-2"><span className="text-[11px] text-slate-300">{npc.name}</span><AttitudeBadge attitude={npc.attitude} /></li>)}</ul>}
              </div>
            </div>
          </div>
        </aside>
      </div>
      <Dock onReasoning={onReasoning} onVerdict={onVerdict} onTimeline={onTimeline} onEnding={onEnding} onLog={onLog} />
    </div>
  )
}