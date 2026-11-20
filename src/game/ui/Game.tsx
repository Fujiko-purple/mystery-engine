import { useEffect, useRef, useState } from 'react'
import { useGameStore, type ProcessEntry } from '../store'
import { formatDuration } from '../governance/journal'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { ElapsedTime } from './ElapsedTime'
import { LoadingSpinner } from './LoadingSpinner'
import { ConfirmDialog } from './ConfirmDialog'
import { useComposerStore } from './composer-store'
import { useShellStore } from './shell-store'
import { PROCESS_STATUS } from './process-appearance'
import type { PlayerProtagonistView, PlayerView } from '../domain/views'

/** 故事流用叙事化称谓（序章/调查/终章）；档案与时间线共用 step-display 的步骤名。 */
const STEP_LABEL: Record<string, string> = {
  opening: '序章',
  action: '调查',
  reasoning: '推理',
  failed_accusation: '指认失败',
  epilogue: '终章',
}

/**
 * 一个回合「这一次」主模型调用的耗时：取该 turnId 最后一次主调用，不累计格式修复/State-Sync。
 * 重新生成后 turnId 对应的主调用就是新的那一次，显示的是它自己的耗时。
 */
function turnModelMs(turnId: string, process: readonly ProcessEntry[]): number | null {
  for (let index = process.length - 1; index >= 0; index--) {
    const entry = process[index]
    if (entry.call?.turnId !== turnId) continue
    if (entry.call.kind === 'format-repair' || entry.call.kind === 'tool-repair') continue
    if (entry.call.stage === 'state_sync') continue
    const duration = Number(entry.durationMs ?? entry.call.durationMs)
    return Number.isFinite(duration) && duration > 0 ? duration : null
  }
  return null
}

function TurnElapsed({ turnId }: { turnId: string }) {
  const process = useGameStore((s) => s.process)
  const elapsed = turnModelMs(turnId, process)
  if (elapsed == null) return null
  return (
    <span
      title="本回合这一次主模型调用的耗时；不含格式修复、State-Sync 与等待玩家操作的时间"
      className="text-[9px] tabular-nums text-slate-600"
    >
      · 模型耗时 {formatDuration(elapsed)}
    </span>
  )
}

/** 回合主模型（格式修复的模型单独在过程条目里看，不在这里重复）。 */
function TurnModel({ turnId }: { turnId: string }) {
  const process = useGameStore((s) => s.process)
  const call = [...process].reverse().find((entry) =>
    entry.call?.turnId === turnId
    && entry.call.kind !== 'format-repair'
    && entry.call.kind !== 'tool-repair'
    && entry.call.stage !== 'state_sync',
  )?.call
  if (!call) return null
  const label = (call.profileName ? call.profileName + ' / ' : '') + (call.model || '—')
  return (
    <span className="max-w-[220px] truncate text-[9px] text-slate-500" title={'本回合主模型：' + label}>
      · {label}
    </span>
  )
}

function Notebook({ view }: { view: PlayerView }) {
  const [tab, setTab] = useState<'evidence' | 'notes' | 'suspicions' | 'npcs'>('evidence')
  const fill = useComposerStore((s) => s.fill)
  const unresolved = view.suspicions.filter((item) => !item.resolved).length
  // 新内容圆点只提示「本回合新增」；点开对应 tab 或进入下一回合后消失。
  const [ack, setAck] = useState<Record<string, boolean>>({})
  useEffect(() => { setAck({}) }, [view.turnCount])
  const newFlags: Record<string, boolean> = {
    evidence: view.discoveredEvidence.some((item) => item.isNew),
    notes: view.notes.some((item) => item.isNew),
    suspicions: view.suspicions.some((item) => !item.resolved && item.isNew),
  }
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
            <button key={id} type="button" onClick={() => { setTab(id); setAck((previous) => ({ ...previous, [id]: true })) }}
              className={cx('relative rounded-md px-1.5 py-1 text-[10px] transition', tab === id ? 'bg-amber-400/15 text-amber-200' : 'text-slate-500 hover:text-slate-300')}>
              {label}
              {newFlags[id] && !ack[id] && <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-amber-400" />}
            </button>
          ))}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {tab === 'evidence' && (view.discoveredEvidence.length === 0 ? <Empty text="尚未发现核心证据。去现场看看，或向人物提问。" /> : (
          <ul className="space-y-1.5">
            {view.discoveredEvidence.map((item) => (
              <li key={item.evidenceId} title={'证据 ID：' + item.evidenceId} className={cx('rounded-lg border px-2.5 py-2', item.isNew ? 'border-amber-400/50 bg-amber-400/10' : 'border-slate-800/70 bg-slate-950/50')}>
                <div className="flex items-center justify-between gap-1.5 text-[9px] text-slate-500">
                  <span className="rounded bg-slate-800 px-1 py-0.5">{item.category}</span>
                  <button type="button" onClick={() => fill('出示「' + item.title + '」并追问：')}
                    className="rounded border border-violet-400/20 bg-violet-500/10 px-1.5 py-0.5 text-[9px] text-violet-200 transition hover:bg-violet-500/20">
                    引用
                  </button>
                </div>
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

/**
 * 玩家身份卡：和 NPC 卡一样是「名字 + 一行描述」，只显示 protagonist.role。
 * connection/stake/access/limits 是模型用的边界，不在 UI 展开成分段说明。
 * 旧案件没有 protagonist 时只显示「未记录身份」，不补写、不伪造。
 */
function MissingIdentity() {
  return (
    <div data-player-identity className="rounded-lg border border-slate-800/70 bg-slate-950/50 px-2.5 py-2">
      <span className="text-[12px] font-medium text-slate-200">你</span>
      <p className="mt-1 text-[10px] leading-5 text-slate-600">本案未记录玩家身份。</p>
    </div>
  )
}

function PlayerIdentityCard({ protagonist }: { protagonist?: PlayerProtagonistView }) {
  const role = (protagonist?.role ?? '').trim()
  if (!role) return <MissingIdentity />
  return (
    <div data-player-identity className="rounded-lg border border-violet-400/25 bg-violet-500/10 px-2.5 py-2">
      <span className="text-[12px] font-medium text-slate-200">你</span>
      <p className="mt-1 text-[10px] leading-5 text-slate-400">{role}</p>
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
  const pendingTurn = useGameStore((s) => s.pendingTurn)
  const cancelCurrentRequest = useGameStore((s) => s.cancelCurrentRequest)
  const streamStage = useGameStore((s) => s.streamStage)
  const branch = useGameStore((s) => s.branch)
  const reviseTurn = useGameStore((s) => s.reviseTurn)
  const regenerateOpening = useGameStore((s) => s.regenerateOpening)
  const regenerateTurn = useGameStore((s) => s.regenerateTurn)
  const regenerateReasoning = useGameStore((s) => s.regenerateReasoning)
  const scrollRef = useRef<HTMLDivElement>(null)
  const entryRefs = useRef(new Map<string, HTMLElement>())
  const stickRef = useRef(true)
  const [follow, setFollow] = useState(true)
  interface PendingAction { kind: 'branch' | 'regenerate'; turnId: string; stepType: string; turnSeq: number }
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  // 就地改写某条已发送输入：保存 turnId 与草稿，确认后从上一检查点新建分支重发。
  const [revising, setRevising] = useState<{ turnId: string; text: string } | null>(null)
  const actionEntries = history.filter((entry) => entry.stepType === 'action' && entry.playerInput)
  // 终局结算/回弹阶段不允许中途停止，和 HUD 的取消边界保持一致。
  const cancelLocked = streamStage === 'epilogue' || streamStage === 'accusation_rebound'
  const pendingAppearance = pendingTurn ? PROCESS_STATUS[pendingTurn.status] : null
  // transcript 的 turnSeq 从开场开始计数（开场=1，第一条行动=2），分支标题要显示玩家回合数。
  const branchTitleFor = (action: PendingAction): string =>
    action.stepType === 'opening'
      ? '开场分支'
      : action.stepType === 'reasoning'
        ? '第 ' + Math.max(1, action.turnSeq - 2) + ' 轮推理分支'
        : '第 ' + Math.max(1, action.turnSeq - 1) + ' 轮分支'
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
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
        <div className="mx-auto w-full max-w-[860px]">
        {view.premise.openingHook && history.length === 0 && (
          <div className="mb-5 rounded-xl border border-amber-500/15 bg-amber-500/5 px-3 py-2 text-[11px] leading-relaxed text-amber-100/70">◆ {view.premise.openingHook}</div>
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
                <span className={cx('shrink-0 font-semibold', entry.stepType === 'opening' ? 'text-violet-300/80' : 'text-amber-300/70')}>{STEP_LABEL[entry.stepType] ?? entry.stepType}{entry.stepType === 'action' ? ' · 第 ' + Math.max(1, entry.turnSeq - 1) + ' 回合' : ''}</span>
                <TurnElapsed turnId={entry.turnId} />
                <TurnModel turnId={entry.turnId} />
              </div>
              {entry.playerInput && (
                revising?.turnId === entry.turnId ? (
                  <div className="mb-3 flex justify-end" data-story-user-edit={entry.turnId}>
                    <div className="w-full max-w-[88%] rounded-2xl border border-violet-500/40 bg-slate-900/70 px-3 py-2.5 shadow-sm">
                      <textarea
                        autoFocus
                        rows={3}
                        value={revising.text}
                        onChange={(event) => setRevising({ turnId: entry.turnId, text: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') setRevising(null)
                          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && revising.text.trim() && !busy) {
                            const text = revising.text
                            setRevising(null)
                            void reviseTurn(entry.turnId, text)
                          }
                        }}
                        className="w-full resize-y bg-transparent text-[13px] leading-6 text-slate-100 outline-none"
                      />
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] text-slate-500">会从上一回合新建分支后重发，原分支保留</span>
                        <div className="flex items-center gap-1.5">
                          <button type="button" onClick={() => setRevising(null)} className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200">取消</button>
                          <button
                            type="button"
                            data-story-revise-send
                            disabled={busy || !revising.text.trim()}
                            onClick={() => { const text = revising.text; setRevising(null); void reviseTurn(entry.turnId, text) }}
                            className="rounded-md border border-emerald-400/40 bg-emerald-500/10 px-2 py-1 text-[10px] font-semibold text-emerald-200 transition hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            重发
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="group mb-3 flex items-center justify-end gap-1" data-story-user={entry.turnId}>
                    {entry.stepType === 'action' && !busy && !view.ending && (
                      <button
                        type="button"
                        data-message-action="revise"
                        title="改写这句话并重发（从上一回合新建分支，原分支保留）"
                        aria-label="改写并重发"
                        onClick={() => setRevising({ turnId: entry.turnId, text: entry.playerInput })}
                        className="rounded-md p-1.5 text-slate-600 opacity-0 transition group-hover:opacity-100 hover:bg-slate-800/60 hover:text-slate-300 focus:opacity-100"
                      >
                        <Icon name="pencil" size={13} />
                      </button>
                    )}
                    <div className="max-w-[88%] rounded-2xl border border-slate-700/70 bg-slate-800/60 px-3.5 py-2.5 shadow-sm">
                      <p className="whitespace-pre-wrap text-[13px] leading-6 text-slate-100/90">{entry.playerInput}</p>
                    </div>
                  </div>
                )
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
          {(pendingTurn || busy) && (
            <article data-action-loading={pendingTurn ? 'pending' : 'busy'} className="relative pl-5">
              <span className={cx('absolute left-0 top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-950', pendingAppearance?.dot)} />
              {pendingTurn && (
                <div className="mb-3 flex justify-end" data-story-user="pending">
                  <div className="max-w-[88%] rounded-2xl border border-slate-700/70 bg-slate-800/60 px-3.5 py-2.5 shadow-sm">
                    <p className="whitespace-pre-wrap text-[13px] leading-6 text-slate-100/90">{pendingTurn.text}</p>
                  </div>
                </div>
              )}
              {pendingTurn && pendingTurn.status !== 'running' ? (
                <>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]" title={pendingTurn.error || undefined}>
                    <span className={pendingAppearance?.text}>
                      {pendingAppearance?.pendingLabel}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => { void pendingTurn.retry() }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-[10px] text-slate-300 transition hover:border-amber-400/40 hover:text-amber-200 disabled:opacity-40"
                    >
                      <Icon name="refresh" size={11} />重新生成
                    </button>
                  </div>
                  {pendingTurn.status === 'failed' && pendingTurn.error && (
                    <p className="mt-1.5 max-w-[88%] whitespace-pre-wrap break-words text-[11px] leading-5 text-red-300/80">
                      {pendingTurn.error}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[10px] text-violet-300/80">
                    <LoadingSpinner size={16} icon="brain" />
                    <span>{stageLabel || (streamText ? '正在书写…' : '正在推演…')}</span>
                    {busyStartedAt != null && <><span className="text-slate-600">·</span><ElapsedTime startedAt={busyStartedAt} /></>}
                  </div>
                  {streamText ? <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(streamText)}<span className="stream-cursor" aria-hidden="true" /></div> : <div className="space-y-2 py-1"><div className="h-3 w-11/12 animate-pulse rounded bg-slate-800/70" /><div className="h-3 w-4/5 animate-pulse rounded bg-slate-800/50" /><div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/40" /></div>}
                </>
              )}
              {busy && !cancelLocked && (
                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    data-game-cancel
                    onClick={cancelCurrentRequest}
                    title="停止本次生成；已提交的回合不会丢失"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-[10px] text-slate-400 transition hover:border-red-400/40 hover:text-red-200"
                  >
                    <Icon name="x" size={11} />停止生成
                  </button>
                </div>
              )}
            </article>
          )}
        </div>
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
              data-label={'R' + entry.turnSeq + ' · ' + entry.playerInput.slice(0, 18)}
              onClick={() => jumpToTurn(entry.turnId)}
              className="group relative flex h-3 w-4 items-center justify-center"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-slate-600/80 transition group-hover:scale-125 group-hover:bg-amber-300" />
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
  const draft = useComposerStore((s) => s.draft)
  const setDraft = useComposerStore((s) => s.setDraft)
  const clearDraft = useComposerStore((s) => s.clear)
  const fillDraft = useComposerStore((s) => s.fill)
  const focusSignal = useComposerStore((s) => s.focusSignal)
  const regenerateEpilogue = useGameStore((s) => s.regenerateEpilogue)
  const acceptEndingSummary = useGameStore((s) => s.acceptEndingSummary)
  const [selected, setSelected] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const caseKey = view?.caseName ?? ''

  // 换案 / 回大厅时清空草稿，避免上一局的话跟到下一局输入框。
  useEffect(() => { clearDraft() }, [caseKey, clearDraft])

  // 引用 / ✎ 填入后清掉旧选项：否则输入框里有字，执行却会发旧选项。
  useEffect(() => {
    if (focusSignal <= 0) return
    setSelected(null)
    inputRef.current?.focus()
  }, [focusSignal])

  if (!view) return null
  const ended = view.phase === 'ended' || !!view.ending
  const epilogueMissing = !!view.ending && !view.ending.epilogueText.trim()
  const options = view.options.slice(0, 4)

  function submit() {
    if (ended || busy) return
    const text = selected ?? draft.trim()
    if (!text) return
    setSelected(null)
    clearDraft()
    void act(text)
  }

  return (
    <section className="cinema-panel shrink-0 overflow-hidden rounded-2xl border border-slate-700/70 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90">
          <Icon name="gamepad" size={13} className="text-amber-400/80" />行动
        </span>
        <div className="flex items-center gap-1.5">
          {!ended && <DockButton onClick={onReasoning} icon="brain" label="推理" />}
          {!ended && <DockButton onClick={onVerdict} icon="scale" label={view.uiTerminology.actionLabel} accent />}
          <DockButton onClick={onTimeline} icon="network" label="时间线" />
          <DockButton onClick={onLog} icon="scroll" label="复盘" />
          {ended && <DockButton onClick={onEnding} icon="trophy" label={epilogueMissing ? '查看结局 · 待收尾' : '查看结局'} accent={epilogueMissing} />}
        </div>
      </div>
      <div className="px-3 pb-2.5 pt-2">
        {ended ? (
          <div data-game-ended className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800/80 bg-slate-950/50 px-3 py-2.5">
            <Icon name="trophy" size={13} className="shrink-0 text-amber-300/90" />
            <span className="min-w-0 flex-1 text-[11px] text-slate-400">
              {epilogueMissing ? '本局已结束 · 后日谈还没生成' : '本局已结束 · 可以查看结局，或从时间线分支重探'}
            </span>
            {epilogueMissing && (
              <>
                <button type="button" disabled={busy} onClick={() => { void regenerateEpilogue() }} className="shrink-0 rounded-lg border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-[11px] text-amber-100 transition hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50">
                  {busy ? '生成中…' : '重新生成后日谈'}
                </button>
                <button type="button" disabled={busy} onClick={acceptEndingSummary} className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 transition hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50">
                  使用结局摘要
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0">
              {options.map((option, index) => (
                <div
                  key={option + index}
                  role="button"
                  tabIndex={0}
                  aria-pressed={selected === option}
                  aria-disabled={busy}
                  onClick={() => { if (!busy) setSelected((current) => current === option ? null : option) }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    if (!busy) setSelected((current) => current === option ? null : option)
                  }}
                  className={cx(
                    'rise-in flex min-h-[44px] min-w-[240px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-2 py-1.5 text-left text-[12px] leading-snug transition sm:min-w-0 sm:shrink',
                    selected === option ? 'border-violet-400 bg-violet-500/15 text-slate-100' : 'border-slate-700/70 bg-slate-950/50 text-slate-300 hover:border-amber-400/50 hover:bg-slate-900/80',
                    busy && 'cursor-not-allowed opacity-50',
                  )}
                >
                  <span className={cx('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold', selected === option ? 'border-violet-300 bg-violet-500/25 text-violet-100' : 'border-slate-700 text-violet-300/90')}>{index + 1}</span>
                  <span className="line-clamp-2 min-w-0 flex-1">{option}</span>
                  <button
                    type="button"
                    title="填入输入框，补充细节后执行"
                    aria-label={'把选项 ' + (index + 1) + ' 填入输入框'}
                    onClick={(event) => { event.stopPropagation(); fillDraft(option) }}
                    className="shrink-0 rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                  >
                    <Icon name="pencil" size={12} />
                  </button>
                </div>
              ))}
            </div>
            {options.length === 0 && <p className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-3 text-center text-[11px] text-slate-500">这一回合没有推荐行动；直接输入你想做的事。</p>}
            <div className="mt-2 flex items-center gap-2">
              <input
                ref={inputRef}
                value={draft}
                onChange={(event) => { setDraft(event.target.value); if (selected) setSelected(null) }}
                onKeyDown={(event) => { if (event.key === 'Enter') submit() }}
                disabled={busy}
                placeholder="自由行动：描述你想做的事（检查、追问、移动、对峙……）"
                title="常规探索不消耗资源；无据污蔑、威胁、破坏现场才会提高警戒"
                className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50"
              />
              <button type="button" onClick={submit} disabled={busy || (!selected && !draft.trim())} className="shrink-0 rounded-lg bg-violet-600 px-4 py-2 text-[11px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">
                {busy ? '等待…' : '执行'}
              </button>
            </div>
          </>
        )}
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
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const session = useGameStore((s) => s.session)
  const streamText = useGameStore((s) => s.streamText)
  const readingFocus = useShellStore((s) => s.readingFocus)
  const fillDraft = useComposerStore((s) => s.fill)
  const [pane, setPane] = useState<'story' | 'notebook'>('story')
  if (!view) return <div className="rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">案件状态载入失败：请打开设置查看错误，或返回大厅重开。</div>
  // 生成可能发生在别的分支上：那种情况下故事流不该显示加载块。
  const busyHere = busy && (!busyBranchId || busyBranchId === session.branchId)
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
      </div>
      <div className={cx(
        'grid min-h-0 flex-1 grid-cols-1 gap-2.5',
        readingFocus ? 'lg:grid-cols-[0_minmax(0,1fr)_0]' : 'lg:grid-cols-[260px_minmax(0,1fr)_290px] xl:grid-cols-[290px_minmax(0,1fr)_320px]',
      )}>
        <aside className={cx('min-h-0', pane === 'notebook' ? 'flex' : 'hidden', 'lg:flex', readingFocus && 'lg:overflow-hidden lg:opacity-0 lg:pointer-events-none')}>
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60"><Notebook view={view} /></div>
        </aside>
        <main className={cx('min-h-0', pane === 'story' ? 'flex' : 'hidden', 'lg:flex')}>
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60"><Story view={view} busy={busyHere} streamText={streamText} /></div>
        </main>
        <aside className={cx('hidden min-h-0 lg:flex', readingFocus && 'lg:overflow-hidden lg:opacity-0 lg:pointer-events-none')}>
          <div className="cinema-panel flex w-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60">
            <header className="shrink-0 border-b border-slate-800/80 px-3 py-2.5"><h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90"><Icon name="search" size={13} className="text-amber-400/80" />现场</h2></header>
            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              <div className="rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="text-[10px] text-slate-500">当前位置</div>
                <div className="mt-1 text-sm font-medium text-slate-200">{current?.name ?? view.premise.sceneName}</div>
                <p className="mt-1 text-[11px] leading-5 text-slate-500">{current?.publicDesc ?? view.premise.sceneDesc}</p>
              </div>
              <div className="mt-3 rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="text-[10px] text-slate-500">风险记录</div>
                <p className="mt-1 text-[10px] leading-4 text-slate-600">{view.lastRiskReason || '目前没有触发警戒。常规探索不增加警戒。'}</p>
              </div>
              <div className="mt-3 rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
                <div className="text-[10px] text-slate-500">在场人物</div>
                {view.npcs.filter((npc) => npc.attitude !== 'fled').length === 0 ? <p className="mt-2 text-[11px] text-slate-600">暂无人物。</p> : (
                  <ul className="mt-2 space-y-1.5">
                    {view.npcs.filter((npc) => npc.attitude !== 'fled').map((npc) => (
                      <li key={npc.id} className="flex items-center justify-between gap-2">
                        <button type="button" onClick={() => fillDraft('询问 ' + npc.name + '：')} title="填入输入框，向这个人提问" className="min-w-0 flex-1 text-left">
                          <span className="block truncate text-[11px] text-slate-300 transition hover:text-amber-200">{npc.name}</span>
                          <span className="mt-0.5 block truncate text-[9px] text-slate-600">{npc.publicIdentity}</span>
                        </button>
                        <AttitudeBadge attitude={npc.attitude} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </aside>
      </div>
      <Dock onReasoning={onReasoning} onVerdict={onVerdict} onTimeline={onTimeline} onEnding={onEnding} onLog={onLog} />
    </div>
  )
}