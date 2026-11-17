import { lazy, Suspense, useState } from 'react'
import { useV4Store } from '../store'
import { useShellStore } from './shell-store'
import { ModelSwitcher } from './ModelSwitcher'
import { Icon } from '../../ui/Icon'
import type { SettingsTab } from './SettingsModal'
import { ElapsedTime } from './ElapsedTime'

const SettingsModal = lazy(() => import('./SettingsModal').then((module) => ({ default: module.SettingsModal })))

function DifficultyBadge({ difficulty }: { difficulty: string }) {
  const color = difficulty === '简单' ? 'bg-green-500/15 text-green-300' : difficulty === '困难' ? 'bg-red-500/15 text-red-300' : 'bg-yellow-500/15 text-yellow-300'
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${color}`}><Icon name="cog" size={10} />{difficulty}</span>
}

export function Hud({ onArchive, onProcess }: { onArchive: () => void; onProcess: () => void }) {
  const view = useV4Store((s) => s.view)
  const session = useV4Store((s) => s.session)
  const busy = useV4Store((s) => s.busy)
  const stageLabel = useV4Store((s) => s.stageLabel)
  const theme = useShellStore((s) => s.theme)
  const setTheme = useShellStore((s) => s.setTheme)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('overview')
  const caseName = view?.caseName || session.selectedCaseName || (session.state.phase === 'lobby' ? '推理游戏引擎' : '')
  const sceneName = view?.premise.sceneName || session.state.sceneName
  const difficulty = session.state.difficulty
  const turnCount = view?.turnCount ?? session.state.turnCount
  return (
    <div data-v4-busy={busy ? '1' : undefined} className="sticky top-2 z-40 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/60 bg-slate-950/85 px-3 py-2 shadow-lg backdrop-blur sm:mb-6 sm:gap-3 sm:px-4 sm:py-2.5">
      <div className="flex min-w-0 items-center gap-2 text-sm text-slate-300 sm:gap-3">
        <Icon name="search" size={18} className="shrink-0 text-amber-400/70" />
        <span className="truncate font-semibold">{caseName || '推理游戏引擎'}</span>
        {caseName && sceneName && sceneName !== caseName && <span className="hidden text-[11px] text-slate-500 sm:inline">{sceneName}</span>}
        {difficulty && <DifficultyBadge difficulty={difficulty} />}
        {turnCount > 0 && <span className="hidden shrink-0 text-[11px] text-slate-500 sm:inline">回合 {turnCount}</span>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
        {busy && <span className="hidden animate-pulse text-[11px] text-violet-300 sm:inline">{stageLabel || 'AI 思考中…'}</span>}
        <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title={theme === 'dark' ? '日间模式' : '夜间模式'}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">{theme === 'dark' ? '日间' : '夜间'}</span>
        </button>
        <ModelSwitcher busy={busy} />
        <button type="button" onClick={onProcess} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="推理过程 / 模型阶段">
          <Icon name="scroll" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">过程</span>
        </button>
        <button type="button" onClick={onArchive} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="案件版本 / 档案">
          <Icon name="archive" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">案件版本</span>
        </button>
        <button type="button" onClick={() => { setSettingsTab('overview'); setSettingsOpen(true) }} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="设置 / 治理中心">
          <Icon name="cog" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">设置</span>
        </button>
      </div>
      {settingsOpen && (
        <Suspense fallback={<div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/50 text-xs text-slate-400">正在打开设置…</div>}>
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} initialTab={settingsTab} />
        </Suspense>
      )}
    </div>
  )
}

export function ErrorBanner() {
  const error = useV4Store((s) => s.error)
  const process = useV4Store((s) => s.process)
  const lastOperation = useV4Store((s) => s.lastOperation)
  const replayLastOperation = useV4Store((s) => s.replayLastOperation)
  const clear = useV4Store((s) => s.clearError)
  const processRetry = [...process].reverse().find((entry) => entry.status === 'failed' && entry.retry)?.retry
  // 有些失败发生在工具已返回、程序校验阶段（例如场景候选数量不对），
  // 此时 process 里没有带 retry 的 failed entry；回退到 lastOperation.retry。
  const retry = processRetry ?? (lastOperation?.retry ? () => replayLastOperation('retry') : undefined)
  if (!error) return null
  return (
    <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
      <span className="inline-flex min-w-0 items-start gap-1.5"><Icon name="alert" size={15} className="mt-0.5 shrink-0" /><span className="min-w-0 break-words">{error}</span></span>
      <div className="flex shrink-0 items-center gap-2">
        {retry && <button type="button" onClick={() => { void retry() }} className="rounded border border-red-400/40 px-2 py-1 text-xs text-red-200 hover:bg-red-500/15">重试</button>}
        <button type="button" onClick={clear} className="text-xs text-red-400 underline">关闭</button>
      </div>
    </div>
  )
}

export function Thinking() {
  const busy = useV4Store((s) => s.busy)
  const stageLabel = useV4Store((s) => s.stageLabel)
  const thinking = useV4Store((s) => s.thinkingStream)
  const process = useV4Store((s) => s.process)
  const [open, setOpen] = useState(false)
  if (!busy) return null
  const running = [...process].reverse().find((entry) => entry.status === 'running') ?? null
  return (
    <div data-v4-busy="1" className="mb-4 rounded-xl bg-gradient-to-r from-violet-500/40 via-slate-700/20 to-amber-500/20 p-px">
      <div className="rounded-[11px] bg-slate-950/95 p-3">
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex w-full items-center gap-2 text-left text-xs text-violet-300 transition hover:text-violet-200">
          <span className="relative flex h-2 w-2 shrink-0"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400 opacity-60" /><span className="relative inline-flex h-2 w-2 rounded-full bg-violet-400" /></span>
          <Icon name="brain" size={14} className="shrink-0 text-violet-400" />{stageLabel || '正在推演…'}
          <ElapsedTime startedAt={running?.startedAt} className="rounded bg-violet-500/10 px-1 text-[10px] text-violet-300/80" />
          <span className="ml-auto shrink-0 text-violet-400/60">{open ? '▴ 收起' : '▾ 查看推理'}</span>
        </button>
        {open && <div className="paper-texture mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg border border-violet-500/20 bg-slate-900/60 p-3 text-xs leading-relaxed text-slate-400">{thinking}</div>}
      </div>
    </div>
  )
}
