import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useGameStore, type ProcessEntry } from '../store'
import { formatDuration } from '../governance/journal'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { ElapsedTime } from './ElapsedTime'
import { LoadingSpinner } from './LoadingSpinner'
import { ConfirmDialog } from './ConfirmDialog'
import { useComposerStore } from './composer-store'
import { ModelSwitcher } from './ModelSwitcher'
import { useShellStore } from './shell-store'
import { Suspense } from 'react'
import { loadProcessPanel } from './lazy-ui'
import { lazyWithRetry } from './lazy-boundary'
import { PROCESS_STATUS } from './process-appearance'
import { canBranchFromStep, playerRoundOf, storyScrollAction } from './story-helpers'
import { hasOpenModalLayer, isComposingKey } from '../../ui/interaction'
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
      <header className="shrink-0 px-2 pb-1 pt-2">
        <div className="grid grid-cols-4 gap-1 rounded-md bg-[var(--bg-hover)] p-1">
          {([
            ['evidence', '证据'],
            ['notes', '笔记'],
            ['suspicions', '疑点'],
            ['npcs', '人物'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" onClick={() => { setTab(id); setAck((previous) => ({ ...previous, [id]: true })) }}
              className={cx('relative rounded px-1.5 py-1 text-[11px] transition', tab === id ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:text-[var(--text)]')}>
              {label}
              {newFlags[id] && !ack[id] && <span className="absolute right-1 top-1 h-1 w-1 rounded-full bg-[var(--accent)]" />}
            </button>
          ))}
        </div>
        <div className="px-2 pb-1 pt-1.5 text-[10.5px] tabular-nums text-[var(--text-3)]">{view.discoveredEvidence.length} 证据 · {unresolved} 疑点</div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {tab === 'evidence' && (view.discoveredEvidence.length === 0 ? <Empty text="尚未发现核心证据。去现场看看，或向人物提问。" /> : (
          <ul className="space-y-1.5">
            {view.discoveredEvidence.map((item) => (
              <li key={item.evidenceId} title={'证据 ID：' + item.evidenceId} className={cx('border-t px-2.5 py-2.5 transition hover:bg-[var(--bg-hover)]', item.isNew ? 'border-[var(--line)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]' : 'border-[var(--line)]')}>
                <div className="flex items-center justify-between gap-1.5 text-[10px] text-[var(--text-3)]">
                  <span className="rounded bg-slate-800 px-1 py-0.5">{item.category}</span>
                  <button type="button" onClick={() => fill('出示「' + item.title + '」并追问：')}
                    className="rounded border border-violet-400/20 bg-violet-500/10 px-1.5 py-0.5 text-[9px] text-violet-200 transition hover:bg-violet-500/20">
                    引用
                  </button>
                </div>
                <p className="mt-1 text-[12.5px] font-medium leading-5 text-[var(--text)]">{item.title}</p>
                <p className="mt-0.5 text-[11.5px] leading-5 text-[var(--text-2)]">{item.factText}</p>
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
              {/* 「已解」备注由叙事 AI 写，可能直接写成作案人 / 手法 / 动机：结局前只标「已解开」，备注折叠，玩家主动点才看 */}
              {item.resolved && (view.phase === 'ended' ? (
                item.resolutionNote ? <p className="mt-1 text-[10px] text-emerald-400/80">已解：{item.resolutionNote}</p> : null
              ) : (
                <div className="mt-1 text-[10px] text-emerald-400/80">
                  <span>已解开</span>
                  {item.resolutionNote && (
                    <details className="mt-0.5">
                      <summary className="cursor-pointer select-none text-[var(--text-3)] hover:text-[var(--text-2)]">查看备注（可能剧透）</summary>
                      <p className="mt-0.5 leading-4">{item.resolutionNote}</p>
                    </details>
                  )}
                </div>
              ))}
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
  const fillDraft = useComposerStore((s) => s.fill)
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
  // 上一次滚动判断时的 history 长度：开场刚落地时回到开头只做一次（初值 -1 = 刚挂载）
  const lastHistoryLength = useRef(-1)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    // 第一回合生成时 history 仍只有开场一条：以前这里每来一段流式文本就 scrollTop = 0，把玩家拉回顶部
    const action = storyScrollAction({
      historyLength: history.length,
      previousHistoryLength: lastHistoryLength.current,
      generating: busy || !!pendingTurn,
      stickToBottom: stickRef.current,
    })
    lastHistoryLength.current = history.length
    if (action === 'top') el.scrollTop = 0
    else if (action === 'bottom') el.scrollTop = el.scrollHeight
  }, [history.length, streamText, busy, pendingTurn])
  function onScroll() {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96
    stickRef.current = atBottom
    setFollow(atBottom)
  }
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6">
        <div className="mx-auto w-full max-w-[760px]">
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
                <span className={cx('shrink-0 font-semibold', entry.stepType === 'opening' ? 'text-violet-300/80' : 'text-amber-300/70')}>{STEP_LABEL[entry.stepType] ?? entry.stepType}{entry.stepType === 'action' ? ' · 第 ' + playerRoundOf(entry.turnSeq) + ' 回合' : ''}</span>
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
                          if (isComposingKey(event)) return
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
                      <p className="story-bubble whitespace-pre-wrap leading-6 text-slate-100/90">{entry.playerInput}</p>
                    </div>
                  </div>
                )
              )}
              {entry.narratorBody && <div className="cinema-story story-body prose-indent leading-8 text-slate-200">{renderAiText(entry.narratorBody)}</div>}
              {/* 结局后也保留「从这里分支」（结局卡和时间线都在引导「从关键回合分支重探」）；「重新生成」只在对局中提供 */}
              {entry.narratorBody && !busy && (!view.ending || canBranchFromStep(entry.stepType)) && (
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
                  {!view.ending && (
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
                  )}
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
                    <p className="story-bubble whitespace-pre-wrap leading-6 text-slate-100/90">{pendingTurn.text}</p>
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
                  {streamText ? <div className="cinema-story story-body prose-indent leading-8 text-slate-200">{renderAiText(streamText)}<span className="stream-cursor" aria-hidden="true" /></div> : <div className="space-y-2 py-1"><div className="h-3 w-11/12 animate-pulse rounded bg-slate-800/70" /><div className="h-3 w-4/5 animate-pulse rounded bg-slate-800/50" /><div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/40" /></div>}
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
        {!busy && !view.ending && view.options.length > 0 && (
          <NextActions options={view.options.slice(0, 4)} onPick={(text) => fillDraft(text)} />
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
              title={'跳到第 ' + playerRoundOf(entry.turnSeq) + ' 回合：' + entry.playerInput.slice(0, 32)}
              aria-label={'跳到第 ' + playerRoundOf(entry.turnSeq) + ' 回合玩家发言'}
              data-label={'R' + playerRoundOf(entry.turnSeq) + ' · ' + entry.playerInput.slice(0, 18)}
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

/** 文档内行动列表（设计稿 §5.3）：只在最新一回合末尾，旧回合不渲染。 */
function NextActions({ options, onPick }: { options: string[]; onPick: (text: string) => void }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // 输入法选词常用数字键；弹窗（推理 / 主张 / 确认框 / 设置）开着时数字键属于弹窗，不能改写背后的输入框
      if (isComposingKey(event)) return
      if (hasOpenModalLayer()) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      const index = Number(event.key)
      if (!Number.isInteger(index) || index < 1 || index > options.length) return
      event.preventDefault()
      onPick(options[index - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [options, onPick])

  return (
    <div className="next-actions" data-next-actions>
      <div className="next-actions-head">
        <span>下一步行动</span>
        <span className="next-actions-hint">按 1–{options.length} 或点击</span>
      </div>
      {options.map((option, index) => (
        <button key={option + index} type="button" className="next-action" onClick={() => onPick(option)} title="填入输入框，可补充细节后执行">
          <kbd>{index + 1}</kbd>
          <span className="min-w-0 flex-1">{option}</span>
        </button>
      ))}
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
  const focusSignal = useComposerStore((s) => s.focusSignal)
  const regenerateEpilogue = useGameStore((s) => s.regenerateEpilogue)
  const acceptEndingSummary = useGameStore((s) => s.acceptEndingSummary)
  const reboundPending = useGameStore((s) => s.reboundPending)
  const confirmAccusation = useGameStore((s) => s.confirmAccusation)
  const switchScope = useComposerStore((s) => s.switchScope)
  const draftScope = useGameStore((s) => (s.session.caseInstanceId ?? '') + ':' + (s.session.branchId ?? ''))
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // 草稿按「案件:分支」分槽：换案 / 换分支时收起这边写了一半的话、换上那边的，不会带到别处。
  useEffect(() => { switchScope(draftScope) }, [draftScope, switchScope])
  useEffect(() => {
    if (focusSignal <= 0) return
    const input = inputRef.current
    if (!input) return
    input.focus()
    // 光标放到末尾：填入 / 追加的内容在最后，玩家接着补充细节
    const end = input.value.length
    try { input.setSelectionRange(end, end) } catch { /* 某些输入类型不支持选区，忽略 */ }
  }, [focusSignal])
  // 生成结束后把焦点还给输入框：执行时输入框被 disabled，浏览器把焦点移到了 body，以前每回合都要重新点一下。
  // 只在焦点确实「丢了」（停在 body）且没有弹窗开着时回焦，不抢玩家已经放到别处的焦点。
  const lockedNow = busy || !!reboundPending
  const endedNow = !!view && (view.phase === 'ended' || !!view.ending)
  const wasLocked = useRef(lockedNow)
  useEffect(() => {
    const was = wasLocked.current
    wasLocked.current = lockedNow
    if (!was || lockedNow || endedNow) return
    if (hasOpenModalLayer()) return
    const active = typeof document !== 'undefined' ? document.activeElement : null
    if (active && active !== document.body) return
    inputRef.current?.focus()
  }, [lockedNow, endedNow])

  // 输入框随内容长高（最多 6 行左右，再长就内部滚动）：
  // 以前是单行 input，长行动被挤成一行横向滚动，玩家看不见自己写了什么。
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [draft])

  if (!view) return null
  const ended = view.phase === 'ended' || !!view.ending
  const epilogueMissing = !!view.ending && !view.ending.epilogueText.trim()
  // 主张已确认、现场反应还没写完：补写之前不能继续行动 / 推理 / 再次指认（否则等于零代价撤回）
  const locked = busy || !!reboundPending

  function submit() {
    if (ended || locked) return
    const text = draft.trim()
    if (!text) return
    clearDraft()
    void act(text)
  }

  return (
    <section className="shrink-0">
      <div className="mx-auto w-full max-w-[760px] px-5 pb-4">
        {ended ? (
          <div data-game-ended className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_60%,transparent)] px-3 py-2.5">
            <Icon name="trophy" size={13} className="shrink-0 text-[var(--warm)]" />
            <span className="min-w-0 flex-1 text-[11px] text-[var(--text-2)]">
              {epilogueMissing ? '本局已结束 · 后日谈还没生成' : '本局已结束 · 可以查看结局，或从时间线分支重探'}
            </span>
            {epilogueMissing && (
              <>
                <button type="button" disabled={busy} onClick={() => { void regenerateEpilogue() }} className="shrink-0 rounded-md border border-[var(--warm)] px-2.5 py-1 text-[11px] text-[var(--warm)] transition disabled:opacity-50">
                  {busy ? '生成中…' : '重新生成后日谈'}
                </button>
                <button type="button" disabled={busy} onClick={acceptEndingSummary} className="shrink-0 rounded-md border border-[var(--line-strong)] px-2.5 py-1 text-[11px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:opacity-50">
                  使用结局摘要
                </button>
              </>
            )}
            <button type="button" onClick={onEnding} className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white">
              查看结局
            </button>
          </div>
        ) : (
          <>
            {reboundPending && (
              <div data-rebound-pending className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] leading-5 text-amber-100">
                <Icon name="alert" size={13} className="shrink-0 text-amber-300" />
                <span className="min-w-0 flex-1">上一次的终局主张已经确认，现场反应还没写完。补写之后才能继续行动、推理或再次提交主张。</span>
                <button
                  type="button"
                  data-rebound-retry
                  disabled={busy}
                  onClick={() => { void confirmAccusation() }}
                  className="shrink-0 rounded-md border border-amber-400/50 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition hover:bg-amber-400/20 disabled:opacity-50"
                >
                  {busy ? '正在写…' : '补写现场反应'}
                </button>
              </div>
            )}
            <div className="mb-2 flex flex-wrap items-center gap-1">
              {/* 正文还在生成时不能开新模型请求：推理与终局主张都要等这一回合结束 */}
              <ComposerAction onClick={onReasoning} label="推理" disabled={locked} title={busy ? '本回合还在生成，等它结束再推理' : reboundPending ? '先补写上一次主张的现场反应' : undefined} />
              <ComposerAction onClick={onVerdict} label={view.uiTerminology.actionLabel} primary disabled={locked} title={busy ? '本回合还在生成，等它结束再提交主张' : reboundPending ? '先补写上一次主张的现场反应' : undefined} />
              <ComposerAction onClick={onTimeline} label="时间线" />
              <ComposerAction onClick={onLog} label="复盘" />
              <span className="ml-auto flex items-center gap-1.5 text-[10.5px] text-[var(--text-3)]">
                警戒
                <b className="font-medium tabular-nums text-[var(--text-2)]">{view.risk}/{view.maxRisk}</b>
                <span className="flex gap-[2px]">
                  {Array.from({ length: Math.max(0, view.maxRisk) }, (_, index) => (
                    <i key={index} className={cx('h-[3px] w-2 rounded-full', index < view.risk ? 'bg-[var(--warm)]' : 'bg-[var(--line-strong)]')} />
                  ))}
                </span>
              </span>

            </div>
            <div className="composer-input">
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return
                  // Shift+Enter 换行；输入法选词中（isComposingKey）的回车交给输入法
                  if (event.shiftKey || isComposingKey(event)) return
                  event.preventDefault()
                  submit()
                }}
                disabled={locked}
                placeholder="自由行动：描述你想做的事（检查、追问、移动、对峙……）"
              />
              <div className="composer-bar">
                <ModelSwitcher busy={locked} />
                <span className="flex-1" />
                <button
                  type="button"
                  onClick={submit}
                  disabled={locked || !draft.trim()}
                  aria-label={busy ? '正在生成' : '发送行动'}
                  title={busy ? '本回合还在生成，等它结束再发下一条' : '发送（Enter）· 换行（Shift+Enter）'}
                  className="composer-send"
                >
                  <Icon name="arrow-up" size={15} strokeWidth={2} />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function ComposerAction({ onClick, label, primary, disabled, title }: { onClick: () => void; label: string; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cx(
        'rounded-md border border-[var(--line)] px-2 py-1 text-[11px] transition hover:border-[var(--line-strong)] hover:bg-[var(--bg-hover)]',
        primary ? 'text-[var(--text)]' : 'text-[var(--text-2)] hover:text-[var(--text)]',
        disabled && 'cursor-not-allowed opacity-40 hover:border-[var(--line)] hover:bg-transparent',
      )}
    >
      {label}
    </button>
  )
}

// 分包加载失败时只坏这一块（右下角给「重试」），不整页白屏
const ProcessPanel = lazyWithRetry(() => loadProcessPanel().then((m) => ({ default: m.ProcessPanel })), '过程')

function ScenePanel({ view, fillDraft }: { view: PlayerView; fillDraft: (text: string) => void }) {
  const current = view.locations.find((item) => item.current)
  return (
    <div className="px-3 py-3">
      <div className="pb-3">
        <div className="text-[10px] text-[var(--text-3)]">当前位置</div>
        <div className="mt-1 text-[13px] font-medium text-[var(--text)]">{current?.name ?? view.premise.sceneName}</div>
        <p className="mt-1 text-[11px] leading-5 text-[var(--text-3)]">{current?.publicDesc ?? view.premise.sceneDesc}</p>
      </div>
      <div className="border-t border-[var(--line)] py-3">
        <div className="text-[10px] text-[var(--text-3)]">风险记录</div>
        <p className="mt-1 text-[10px] leading-4 text-[var(--text-3)]">{view.lastRiskReason || '目前没有触发警戒。常规探索不增加警戒。'}</p>
      </div>
      <div className="border-t border-[var(--line)] py-3">
        <div className="text-[10px] text-[var(--text-3)]">在场人物</div>
        {view.npcs.filter((npc) => npc.attitude !== 'fled').length === 0 ? <p className="mt-2 text-[11px] text-[var(--text-3)]">暂无人物。</p> : (
          <ul className="mt-2 space-y-1.5">
            {view.npcs.filter((npc) => npc.attitude !== 'fled').map((npc) => (
              <li key={npc.id} className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => fillDraft('询问 ' + npc.name + '：')} title="填入输入框，向这个人提问" className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-[12px] text-[var(--text-2)] transition hover:text-[var(--text)]">{npc.name}</span>
                  <span className="mt-0.5 block truncate text-[10px] text-[var(--text-3)]">{npc.publicIdentity}</span>
                </button>
                <AttitudeBadge attitude={npc.attitude} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

export function Game({ onReasoning, onVerdict, onTimeline, onEnding, onLog }: { onReasoning: () => void; onVerdict: () => void; onTimeline: () => void; onEnding: () => void; onLog: () => void }) {
  const view = useGameStore((s) => s.view)
  const busy = useGameStore((s) => s.busy)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const session = useGameStore((s) => s.session)
  const streamText = useGameStore((s) => s.streamText)
  const dock = useShellStore((s) => s.dock)
  const setDock = useShellStore((s) => s.setDock)
  const dockWidth = useShellStore((s) => s.dockWidth)
  const setDockWidth = useShellStore((s) => s.setDockWidth)
  const fillDraft = useComposerStore((s) => s.fill)
  if (!view) return <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-300">案件状态载入失败：请打开设置查看错误，或返回大厅重开。</div>
  // 生成可能发生在别的分支上：那种情况下故事流不该显示加载块。
  const busyHere = busy && (!busyBranchId || busyBranchId === session.branchId)
  return (
    <div className="flex h-full min-h-0">
      {/* 左列：故事流 + 输入区；右侧 dock 独立成一列，和窗口一样高 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* 按「案件:分支」重挂故事流：「✎ 改写」框和待确认的分支 / 重新生成操作不能跟到别的分支上 */}
          <div className="flex w-full min-h-0 flex-col overflow-hidden"><Story key={(session.caseInstanceId ?? '') + ':' + (session.branchId ?? '')} view={view} busy={busyHere} streamText={streamText} /></div>
        </main>
        <Dock onReasoning={onReasoning} onVerdict={onVerdict} onTimeline={onTimeline} onEnding={onEnding} onLog={onLog} />
      </div>
      {dock && (
        <aside
          data-dock={dock}
          style={{ width: 'min(' + dockWidth + 'px, 92vw)' }}
          className={cx(
            'relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-l border-[var(--line)]',
            'max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:shadow-2xl',
          )}
        >
          <div
            onPointerDown={(event) => {
              event.preventDefault()
              const startX = event.clientX
              const startWidth = dockWidth
              const move = (moveEvent: PointerEvent) => setDockWidth(startWidth + (startX - moveEvent.clientX))
              const up = () => {
                window.removeEventListener('pointermove', move)
                window.removeEventListener('pointerup', up)
              }
              window.addEventListener('pointermove', move)
              window.addEventListener('pointerup', up)
            }}
            title="拖动调整面板宽度"
            className="absolute inset-y-0 left-0 z-10 w-1 cursor-col-resize bg-transparent hover:bg-[var(--accent)]/40"
          />
          <div className="flex h-[38px] shrink-0 items-center gap-1 border-b border-[var(--line)] px-2">
            <DockTab active={dock === 'case'} onClick={() => setDock('case')} label="卷宗" />
            <DockTab active={dock === 'scene'} onClick={() => setDock('scene')} label="现场" />
            <DockTab active={dock === 'proc'} onClick={() => setDock('proc')} label="过程" />
            <span className="flex-1" />
            <button type="button" onClick={() => setDock(null)} title="收起面板" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-3)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
              <Icon name="x" size={13} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {dock === 'case' && <Notebook view={view} />}
            {dock === 'scene' && <ScenePanel view={view} fillDraft={fillDraft} />}
            {dock === 'proc' && (
              <Suspense fallback={null}>
                <ProcessPanel open embedded onClose={() => setDock(null)} />
              </Suspense>
            )}
          </div>
        </aside>
      )}
    </div>
  )
}

function DockTab({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        'h-[26px] rounded-md px-2 text-[11.5px] transition',
        active ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
      )}
    >
      {label}
    </button>
  )
}
