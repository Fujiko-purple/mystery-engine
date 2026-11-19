import { lazy, Suspense, useEffect, useState } from 'react'
import { useGameStore } from '../store'
import { useShellStore } from './shell-store'
import { ModelSwitcher } from './ModelSwitcher'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { loadSettingsModal } from './lazy-ui'
import { ConfirmDialog } from './ConfirmDialog'
import { RepairFailureDialog } from './RepairFailureDialog'
import type { SettingsTab } from './SettingsModal'

const SettingsModal = lazy(() => loadSettingsModal().then((module) => ({ default: module.SettingsModal })))


/** 全屏唯一的警戒数字：HUD 常驻；右侧「现场」只给原因，不再重复数字。 */
function RiskMeter({ risk, maxRisk }: { risk: number; maxRisk: number }) {
  const tone = risk <= 0
    ? 'border-emerald-400/25 bg-emerald-400/5 text-emerald-300'
    : risk >= maxRisk
      ? 'border-red-400/35 bg-red-500/10 text-red-300'
      : 'border-amber-400/30 bg-amber-400/10 text-amber-300'
  return (
    <span
      title="警戒/鲁莽值：常规探索不增加；无据污蔑、威胁、破坏现场才会升高"
      className={cx('inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-[10px]', tone)}
    >
      警戒 <span className="tabular-nums">{risk}/{maxRisk}</span>
      <span className="flex gap-0.5">
        {Array.from({ length: Math.max(0, maxRisk) }, (_, index) => (
          <span key={index} className={cx('h-[3px] w-2.5 rounded-full', index < risk ? (risk >= maxRisk ? 'bg-red-400' : 'bg-amber-400') : 'bg-slate-700')} />
        ))}
      </span>
    </span>
  )
}

function DifficultyBadge({ difficulty }: { difficulty: string }) {
  const color = difficulty === '简单' ? 'bg-green-500/15 text-green-300' : difficulty === '困难' ? 'bg-red-500/15 text-red-300' : 'bg-yellow-500/15 text-yellow-300'
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${color}`}><Icon name="cog" size={10} />{difficulty}</span>
}

export function Hud({ onArchive, onProcess }: { onArchive: () => void; onProcess: () => void }) {
  const view = useGameStore((s) => s.view)
  const session = useGameStore((s) => s.session)
  const busy = useGameStore((s) => s.busy)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const busyBranchTitle = useGameStore((s) => s.busyBranchTitle)
  const stageLabel = useGameStore((s) => s.stageLabel)
  const streamStage = useGameStore((s) => s.streamStage)
  const cancelCurrentRequest = useGameStore((s) => s.cancelCurrentRequest)
  const theme = useShellStore((s) => s.theme)
  const setTheme = useShellStore((s) => s.setTheme)
  const readingFocus = useShellStore((s) => s.readingFocus)
  const toggleReadingFocus = useShellStore((s) => s.toggleReadingFocus)
  const settingsRequest = useShellStore((s) => s.settingsRequest)
  const consumeSettingsRequest = useShellStore((s) => s.consumeSettingsRequest)
  const init = useGameStore((s) => s.init)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('overview')

  // 大厅核验面板/其它入口通过 shell store 申请打开某一页设置，HUD 是唯一持有弹窗的地方。
  useEffect(() => {
    if (!settingsRequest) return
    setSettingsTab(settingsRequest.tab)
    setSettingsOpen(true)
    consumeSettingsRequest()
  }, [settingsRequest, consumeSettingsRequest])
  const [lobbyConfirmOpen, setLobbyConfirmOpen] = useState(false)
  const caseName = view?.caseName || session.selectedCaseName || (session.state.phase === 'lobby' ? '推理游戏引擎' : '')
  const sceneName = view?.premise.sceneName || session.state.sceneName
  const difficulty = session.state.difficulty
  const turnCount = view?.turnCount ?? session.state.turnCount
  // 裁决确认后，无论结算还是回弹都不允许中途取消：否则玩家一试就知道自己指错了，等于零代价悔棋。
  const cancelLocked = streamStage === 'epilogue' || streamStage === 'accusation_rebound'
  // 生成可能发生在别的分支上：那种情况下进度与取消按钮不属于当前界面，只留一行提示。
  const busyHere = busy && (!busyBranchId || busyBranchId === session.branchId)
  return (
    <div data-game-busy={busy ? '1' : undefined} className="sticky top-2 z-40 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-700/60 bg-slate-950 px-3 py-2 shadow-lg sm:mb-6 sm:gap-3 sm:px-4 sm:py-2.5">
      <div className="flex min-w-0 items-center gap-2 text-sm text-slate-300 sm:gap-3">
        <Icon name="search" size={18} className="shrink-0 text-amber-400/70" />
        <span className="truncate font-semibold">{caseName || '推理游戏引擎'}</span>
        {caseName && sceneName && sceneName !== caseName && <span className="hidden text-[11px] text-slate-500 sm:inline">{sceneName}</span>}
        {difficulty && <DifficultyBadge difficulty={difficulty} />}
        {view && <RiskMeter risk={view.risk} maxRisk={view.maxRisk} />}
        {turnCount > 0 && <span className="hidden shrink-0 text-[11px] text-slate-500 sm:inline">回合 {turnCount}</span>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1 sm:gap-2">
        {busyHere && !(view && view.phase === 'playing') && <span className="hidden animate-pulse text-[11px] text-violet-300 sm:inline">{stageLabel || 'AI 思考中…'}</span>}
        {!busyHere && busy && (
          <span data-busy-elsewhere className="hidden text-[11px] text-slate-500 sm:inline">
            「{busyBranchTitle || '其他分支'}」正在生成，完成前不能再发言
          </span>
        )}
        {busyHere && !(view && view.phase === 'playing') && (
          <button
            type="button"
            data-game-cancel
            disabled={cancelLocked}
            onClick={cancelCurrentRequest}
            title={cancelLocked ? '裁决已确认，正在生成结果，不能中途中止；如需修改请从失败卡返回' : '中止本次生成；已完成的回合不会丢失'}
            className="rounded-lg border border-red-400/40 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-200 transition hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {cancelLocked ? '生成中…' : '取消'}
          </button>
        )}
        {view && (
          <button
            type="button"
            onClick={toggleReadingFocus}
            className="hidden rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200 lg:inline-flex lg:items-center"
            title={readingFocus ? '退出专注阅读，恢复左右两栏' : '专注阅读：收起左右两栏，把故事流放到最大'}
          >
            <Icon name={readingFocus ? 'minimize' : 'maximize'} size={14} className="sm:mr-1.5 inline-block" />
            <span className="hidden sm:inline">{readingFocus ? '分栏' : '专注'}</span>
          </button>
        )}
        <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title={theme === 'dark' ? '日间模式' : '夜间模式'}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">{theme === 'dark' ? '日间' : '夜间'}</span>
        </button>
        <ModelSwitcher busy={busy} />
        <button type="button" onClick={onProcess} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="推理过程 / 模型阶段">
          <Icon name="scroll" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">过程</span>
        </button>
        <button type="button" onClick={onArchive} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="案件档案 / 分支 / 导入导出">
          <Icon name="archive" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">档案</span>
        </button>
        {view && (
          <button type="button" disabled={busy} onClick={() => setLobbyConfirmOpen(true)} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40" title={busy ? '当前正在生成，完成后可返回大厅' : '返回大厅 / 重新开一局'}>
            <Icon name="door" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">大厅</span>
          </button>
        )}
        <button type="button" onClick={() => { setSettingsTab('overview'); setSettingsOpen(true) }} className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200" title="设置 / 治理中心">
          <Icon name="cog" size={14} className="sm:mr-1.5 inline-block" /><span className="hidden sm:inline">设置</span>
        </button>
      </div>
      <Suspense fallback={null}>
        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} initialTab={settingsTab} />
      </Suspense>
      <ConfirmDialog
        open={lobbyConfirmOpen}
        title="返回大厅？"
        message="当前案件进度已经保存在「档案」中，返回大厅后仍可从档案继续。也可以直接开始新一局。"
        confirmLabel="返回大厅"
        tone="primary"
        onConfirm={() => { setLobbyConfirmOpen(false); init() }}
        onCancel={() => setLobbyConfirmOpen(false)}
      />
    </div>
  )
}

export function ErrorBanner() {
  const error = useGameStore((s) => s.error)
  const notice = useGameStore((s) => s.notice)
  const process = useGameStore((s) => s.process)
  const lastOperation = useGameStore((s) => s.lastOperation)
  const replayLastOperation = useGameStore((s) => s.replayLastOperation)
  const clear = useGameStore((s) => s.clearError)
  const clearNotice = useGameStore((s) => s.clearNotice)
  const pendingRepair = useGameStore((s) => s.pendingRepair)
  const processRetry = [...process].reverse().find((entry) => entry.status === 'failed' && entry.retry)?.retry
  // 有些失败发生在工具已返回、程序校验阶段（例如场景候选数量不对），
  // 此时 process 里没有带 retry 的 failed entry；回退到 lastOperation.retry。
  const retry = processRetry ?? (lastOperation?.retry ? () => replayLastOperation('retry') : undefined)

  // 提示类消息不再占一整行：右上角小 toast，自动消失，不推挤正文。
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => clearNotice(), 5000)
    return () => clearTimeout(timer)
  }, [notice, clearNotice])

  if (pendingRepair) return <RepairFailureDialog />
  if (!error && !notice) return null

  return (
    <div className="pointer-events-none fixed right-4 top-24 z-[70] flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
      {notice && (
        <div
          data-game-notice
          role="status"
          className="pointer-events-auto flex items-start justify-between gap-2 rounded-xl border border-amber-500/35 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-amber-200 shadow-2xl backdrop-blur"
        >
          <span className="inline-flex min-w-0 items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="min-w-0 break-words">{notice}</span>
          </span>
          <button type="button" onClick={clearNotice} className="shrink-0 text-[10px] text-amber-300/80 hover:text-amber-100">关闭</button>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="pointer-events-auto rounded-xl border border-red-500/35 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-red-200 shadow-2xl backdrop-blur"
        >
          <div className="flex items-start gap-1.5">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="min-h-0 max-h-40 min-w-0 flex-1 overflow-y-auto break-words">{error}</span>
          </div>
          <div className="mt-2 flex justify-end gap-2">
            {retry && <button type="button" onClick={() => { void retry() }} className="rounded border border-red-400/40 px-2 py-1 text-[10px] text-red-200 hover:bg-red-500/15">重试</button>}
            <button type="button" onClick={clear} className="text-[10px] text-red-300/80 underline">关闭</button>
          </div>
        </div>
      )}
    </div>
  )
}
