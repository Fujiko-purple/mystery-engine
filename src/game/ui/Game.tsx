import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../store'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import type { PlayerView } from '../domain/views'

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
        {tab === 'npcs' && (view.npcs.length === 0 ? <Empty text="这个案件没有需要交涉的人物，焦点在环境与记录。" /> : (
          <ul className="space-y-1.5">{view.npcs.map((npc) => (
            <li key={npc.id} className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-slate-200">{npc.name}</span>
                <AttitudeBadge attitude={npc.attitude} />
              </div>
              <p className="mt-1 text-[10px] text-slate-500">{npc.publicIdentity}</p>
            </li>
          ))}</ul>
        ))}
      </div>
    </div>
  )
}

function Empty({ text }: { text: string }) {
  return <p className="px-3 py-10 text-center text-[11px] leading-6 text-slate-500">{text}</p>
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
  const replay = useGameStore((s) => s.replayLastOperation)
  const canRegenerate = useGameStore((s) => !!s.lastOperation?.regenerate)
  const scrollRef = useRef<HTMLDivElement>(null)
  const entryRefs = useRef(new Map<string, HTMLElement>())
  const stickRef = useRef(true)
  const [follow, setFollow] = useState(true)
  const [turnNavOpen, setTurnNavOpen] = useState(false)
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null)
  const lastActionTurnId = [...history].reverse().find((entry) => entry.stepType === 'action')?.turnId ?? null
  const actionEntries = history.filter((entry) => entry.stepType === 'action' && entry.playerInput)

  function jumpToTurn(turnId: string): void {
    const container = scrollRef.current
    const node = entryRefs.current.get(turnId)
    if (!container || !node) return
    stickRef.current = false
    setFollow(false)
    const top = node.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 16
    container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    setTurnNavOpen(false)
    setActiveTurnId(turnId)
    window.setTimeout(() => setActiveTurnId((current) => current === turnId ? null : current), 1600)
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
          {actionEntries.length > 0 && (
            <div className="relative">
              <button
                type="button"
                data-turn-nav
                aria-expanded={turnNavOpen}
                aria-label="我的发言记录"
                onClick={() => setTurnNavOpen((value) => !value)}
                className={cx('inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] transition', turnNavOpen ? 'border-amber-400/40 bg-amber-400/10 text-amber-200' : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:text-slate-200')}
              >
                <Icon name="scroll" size={11} />我的发言 {actionEntries.length}
              </button>
              {turnNavOpen && (
                <div className="absolute right-0 top-full z-30 mt-1 w-72 overflow-hidden rounded-xl border border-slate-700 bg-slate-950/95 shadow-2xl backdrop-blur">
                  <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-slate-500">点击跳转到你的发言</div>
                  <div className="max-h-72 overflow-y-auto p-1.5">
                    {[...actionEntries].reverse().map((entry) => (
                      <button
                        key={entry.turnId}
                        type="button"
                        data-turn-nav-item
                        onClick={() => jumpToTurn(entry.turnId)}
                        className="block w-full rounded-lg px-2.5 py-2 text-left transition hover:bg-slate-800/70"
                      >
                        <span className="text-[9px] tabular-nums text-amber-300/70">调查 #{entry.turnSeq}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-300">{entry.playerInput}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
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
              className={cx('relative rounded-xl pl-5 transition', activeTurnId === entry.turnId && 'bg-amber-400/5 ring-1 ring-amber-300/20')}
            >
              <span className={cx('absolute left-0 top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-950', entry.stepType === 'opening' ? 'bg-violet-400/80' : entry.stepType === 'reasoning' ? 'bg-sky-400/70' : 'bg-amber-400/70')} />
              <div className="mb-1.5 flex min-w-0 items-center gap-2 text-[10px] text-slate-500">
                <span className={cx('shrink-0 font-semibold', entry.stepType === 'opening' ? 'text-violet-300/80' : 'text-amber-300/70')}>{STEP_LABEL[entry.stepType] ?? entry.stepType}{entry.stepType === 'action' ? ' · 第 ' + entry.turnSeq + ' 回合' : ''}</span>
              </div>
              {entry.playerInput && (
                <div className="mb-3 flex justify-end" data-story-user={entry.turnId}>
                  <div className={cx('max-w-[88%] rounded-2xl border px-3.5 py-2.5 shadow-sm', entry.stepType === 'reasoning' ? 'border-sky-400/25 bg-sky-400/10' : 'border-amber-400/20 bg-amber-400/10')}>
                    <div className={cx('mb-1 flex items-center justify-end gap-2 text-[9px] tracking-[0.12em]', entry.stepType === 'reasoning' ? 'text-sky-200/70' : 'text-amber-200/70')}>
                      <span>{entry.stepType === 'reasoning' ? '你的推理' : '你'}</span>
                    </div>
                    <p className="whitespace-pre-wrap text-[13px] leading-6 text-slate-100/90">{entry.playerInput}</p>
                  </div>
                </div>
              )}
              {entry.narratorBody && <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>}
              {entry.turnId === lastActionTurnId && !busy && !view.ending && canRegenerate && (
                <button type="button" onClick={() => { void replay('regenerate') }} className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1 text-[10px] text-slate-500 transition hover:border-violet-400/40 hover:text-violet-200"><Icon name="refresh" size={11} />重新生成（新分支）</button>
              )}
            </article>
          ))}
          {busy && (
            <article className="relative pl-5">
              <span className="absolute left-0 top-1.5 h-2 w-2 animate-pulse rounded-full bg-violet-400 ring-2 ring-slate-950" />
              <div className="mb-1.5 flex items-center gap-2 text-[10px] text-violet-300/80"><Icon name="brain" size={11} />{streamText ? '正在书写…' : '正在推演…'}</div>
              {streamText ? <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(streamText)}<span className="stream-cursor" aria-hidden="true" /></div> : <div className="space-y-2 py-1"><div className="h-3 w-11/12 animate-pulse rounded bg-slate-800/70" /><div className="h-3 w-4/5 animate-pulse rounded bg-slate-800/50" /><div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/40" /></div>}
            </article>
          )}
        </div>
      </div>
      {!follow && <button type="button" onClick={() => { stickRef.current = true; setFollow(true); const el = scrollRef.current; if (el) el.scrollTop = el.scrollHeight }} className="absolute bottom-3 right-3 z-10 rounded-full border border-amber-400/40 bg-slate-950/90 px-3 py-1.5 text-[11px] text-amber-200 shadow-lg backdrop-blur">↓ 回到最新</button>}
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
        <div className="flex flex-1 items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-950/85 p-1 backdrop-blur">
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
