/**
 * 布局框架:全局背景 + HUD 顶栏 + 主内容区
 * 视觉基调:暗色氛围(slate-950)+ 紫色点缀(violet)+ 琥珀强调(amber),
 * 对应原前端需求文档的暗色氛围配色。
 */

import { useEffect, useState, type ReactNode } from 'react'
import { useGameStore, selectState } from '../store'
import { getLlmConfig } from '../config'
import { Icon } from './Icon'
import { ModelSwitcher } from './ModelSwitcher'
import { SettingsModal, type TabId } from './SettingsModal'

/** 全局背景(渐变 + 暗角;可换用户壁纸,卡片透明度由外观设置控制) */
export function GameBackground({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const wallpaperUrl = useGameStore((s) => s.wallpaper.activeUrl)
  const wallpaperDarkness = useGameStore((s) => s.wallpaper.darkness)
  const cardAlpha = useGameStore((s) => s.wallpaper.cardAlpha)

  return (
    <div
      className="relative min-h-screen bg-slate-950 text-slate-100"
      style={
        {
          '--card-alpha': String(cardAlpha),
          '--card-alpha-strong': String(Math.min(1, cardAlpha + 0.2)),
        } as React.CSSProperties
      }
    >
      {wallpaperUrl ? (
        /* 有壁纸:壁纸 + 用户明暗遮罩(纯净,无暗角/氛围层干扰——暗角会把
           透出的壁纸压暗 75%,导致卡片透明度变化肉眼不可见) */
        <>
          <div
            className="pointer-events-none fixed inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${wallpaperUrl})` }}
          />
          <div
            className="pointer-events-none fixed inset-0 transition-colors duration-300"
            style={{ backgroundColor: `rgba(2, 6, 23, ${wallpaperDarkness})` }}
          />
        </>
      ) : (
        /* 无壁纸:默认深色氛围(渐变 + 光斑 + 暗角) */
        <>
          <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.06),transparent_50%)]" />
          <div className="atmo-drift-a pointer-events-none fixed -left-32 -top-32 h-96 w-96 animate-[drift-a_26s_ease-in-out_infinite] rounded-full bg-stone-400/4 blur-3xl" />
          <div className="atmo-drift-b pointer-events-none fixed -bottom-40 -right-32 h-[28rem] w-[28rem] animate-[drift-b_32s_ease-in-out_infinite] rounded-full bg-amber-900/6 blur-3xl" />
          <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(2,6,23,0.75))]" />
        </>
      )}
      <div className={wide ? 'relative z-10 mx-auto max-w-[92rem] px-4 py-5' : 'relative z-10 mx-auto max-w-6xl px-4 py-6'}>{children}</div>
    </div>
  )
}

/** 难度徽章(简单=绿/标准=黄/困难=红),供 HUD 使用 */
function DifficultyBadge({ difficulty, className = '' }: { difficulty: string; className?: string }) {
  const color =
    difficulty === '简单'
      ? 'bg-green-500/15 text-green-300'
      : difficulty === '标准'
        ? 'bg-yellow-500/15 text-yellow-300'
        : 'bg-red-500/15 text-red-300'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${color} ${className}`}>
      <Icon name="cog" size={11} />
      {difficulty}
    </span>
  )
}

function fmtToken(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (n >= 1000) return Math.round(n / 1000) + 'k'
  return String(Math.round(n))
}

/** HUD 顶栏:场景/难度/回合 + 档案库/API 入口(原版,双方案对比后保留) */
export function Hud() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const uiMode = useGameStore((s) => s.uiMode)
  const setUiMode = useGameStore((s) => s.setUiMode)
  const theme = useGameStore((s) => s.theme)
  const setTheme = useGameStore((s) => s.setTheme)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<TabId>('overview')
  const contextStats = useGameStore((s) => s.session.lastContextStats)
  const turnCfg = getLlmConfig('turn')
  const contextWindow = turnCfg.models.find((m) => m.id === turnCfg.model)?.contextWindow ?? 128_000
  const contextTokens = contextStats?.estimatedTokens ?? 0
  const contextPct = contextWindow > 0 ? Math.max(0, Math.round((contextTokens / contextWindow) * 100)) : null
  const inGame = state.phase === 'playing' || state.phase === 'final-call' || state.phase === 'ended'

  return (
    <div className="sticky top-2 z-40 mb-3 flex flex-nowrap items-center justify-between gap-2 rounded-xl border border-slate-700/60 bg-slate-950/85 px-3 py-2 shadow-lg backdrop-blur sm:mb-6 sm:flex-wrap sm:gap-3 sm:px-4 sm:py-2.5">
      <div className="flex min-w-0 items-center gap-2 text-sm text-slate-300 sm:gap-3">
        <Icon name="search" size={18} className="shrink-0 text-amber-400/70" />
        <span className="truncate font-semibold">{state.caseName || state.sceneName || '推理游戏引擎'}</span>
        {state.caseName && state.sceneName && state.sceneName !== state.caseName && (
          <span className="hidden text-xs text-slate-500 sm:inline">{state.sceneName}</span>
        )}
        {state.difficulty && <DifficultyBadge difficulty={state.difficulty} className="hidden sm:inline-flex" />}
        {state.turnCount > 0 && <span className="hidden shrink-0 text-xs text-slate-500 sm:inline">回合 {state.turnCount}</span>}
      </div>

      <div className="flex shrink-0 flex-nowrap items-center justify-end gap-1 sm:flex-wrap sm:gap-4">
        {busy && <span className="hidden animate-pulse text-xs text-violet-300 sm:inline">AI 思考中...</span>}
        {inGame && contextTokens > 0 && (
          <span className="hidden shrink-0 items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-[10px] tabular-nums text-slate-500 lg:inline-flex" title="按当前请求消息估算；仅展示占用，不限制输出">
            <Icon name="scroll" size={12} className="text-slate-600" />
            上下文 {fmtToken(contextTokens)} / {fmtToken(contextWindow)}
            {contextPct !== null ? <span className="text-slate-600">· {contextPct}%</span> : null}
          </span>
        )}
        <button
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 sm:px-3 text-xs text-slate-400 transition hover:text-slate-200"
          title={theme === 'dark' ? '切换到日间模式' : '切换到夜间模式'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} className="sm:mr-1.5 inline-block" />
          <span className="hidden sm:inline">{theme === 'dark' ? '日间' : '夜间'}</span>
        </button>
        {/* 游玩中切换模型(下一回合生效) */}
        <ModelSwitcher />
        {inGame && (
          <button
            onClick={() => setUiMode(uiMode === 'v2' ? 'classic' : 'v2')}
            className={`rounded-lg border px-2.5 py-1.5 text-xs transition sm:px-3 ${
              uiMode === 'v2'
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                : 'border-slate-700 surface text-slate-400 hover:text-slate-200'
            }`}
            title="切换界面:经典 MainPlay / v2 三栏调查板"
          >
            <Icon name={uiMode === 'v2' ? 'scroll' : 'gamepad'} size={14} className="sm:mr-1.5 inline-block" />
            <span className="hidden sm:inline">{uiMode === 'v2' ? '经典界面' : 'v2 调查板'}</span>
          </button>
        )}
        {inGame && (
          <button
            onClick={() => { setSettingsTab('trace'); setSettingsOpen(true) }}
            className="hidden rounded-lg border border-slate-700 surface px-2.5 py-1.5 text-xs text-slate-400 transition hover:text-slate-200 sm:inline-flex sm:items-center sm:px-3"
            title="复盘本局运行时间线"
          >
            <Icon name="scroll" size={14} className="sm:mr-1.5" />
            复盘
          </button>
        )}
        {/* 设置 / 治理中心:模型、提示词、流程、运行记录、外观、档案库 */}
        <button
          onClick={() => { setSettingsTab('overview'); setSettingsOpen(true) }}
          className="rounded-lg border border-slate-700 surface px-2.5 py-1.5 sm:px-3 text-xs text-slate-400 transition hover:text-slate-200"
          title="设置 / 治理中心"
        >
          <Icon name="cog" size={14} className="sm:mr-1.5 inline-block" />
          <span className="hidden sm:inline">设置</span>
        </button>
      </div>

      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} initialTab={settingsTab} />
    </div>
  )
}

/** 错误横幅 */
export function ErrorBanner() {
  const error = useGameStore((s) => s.error)
  const clearError = useGameStore((s) => s.clearError)
  const phase = useGameStore((s) => s.session.state.phase)
  const pendingDifficulty = useGameStore((s) => s.pendingDifficulty)
  const chooseDifficulty = useGameStore((s) => s.chooseDifficulty)
  if (!error) return null
  return (
    <div className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
      <span className="inline-flex items-center gap-1.5">
        <Icon name="alert" size={15} className="shrink-0" />
        {error}
      </span>
      <div className="flex shrink-0 items-center gap-3">
        {/* 真相生成失败时提供重试(重新走真相预生成 + 开局) */}
        {phase === 'difficulty-select' && pendingDifficulty && (
          <button
            onClick={() => void chooseDifficulty(pendingDifficulty)}
            className="rounded border border-red-400/50 px-2 py-0.5 text-xs text-red-200 transition hover:bg-red-500/20"
          >
            <Icon name="refresh" size={12} className="mr-1 inline-block" />
            重试
          </button>
        )}
        <button onClick={clearError} className="text-xs text-red-400 underline">
          关闭
        </button>
      </div>
    </div>
  )
}

/**
 * 深度思考指示器(全局,所有阶段可见)
 * AI 思考时显示按钮,点击展开流式思维链;平时不显示。
 */
export function ThinkingIndicator() {
  const busy = useGameStore((s) => s.busy)
  const thinkingStream = useGameStore((s) => s.thinkingStream)
  const [open, setOpen] = useState(false)

  // 新一轮思考开始时自动收起
  useEffect(() => {
    if (busy && !thinkingStream) setOpen(false)
  }, [busy, thinkingStream])

  if (!busy || !thinkingStream) return null
  return (
    /* 渐变描边(紫→琥珀)+ 内层深底:思考状态的氛围框 */
    <div className="mb-4 rounded-xl bg-gradient-to-r from-violet-500/40 via-slate-700/20 to-amber-500/20 p-px">
      <div className="rounded-[11px] bg-slate-950/95 p-3">
        <button
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 text-left text-xs text-violet-300 transition hover:text-violet-200"
        >
          {/* 呼吸指示灯(只动 opacity/scale,合成器友好) */}
          <span className="relative flex h-2 w-2 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-violet-400 opacity-60" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-violet-400" />
          </span>
          <Icon name="brain" size={14} className="shrink-0 text-violet-400" />
          正在推演…
          <span className="ml-auto shrink-0 text-violet-400/60">{open ? '▴ 收起' : '▾ 查看推理'}</span>
        </button>
        {open && (
          <div className="paper-texture mt-2 max-h-44 overflow-y-auto whitespace-pre-wrap rounded-lg border border-violet-500/20 bg-slate-900/60 p-3 text-xs leading-relaxed text-slate-400">
            {thinkingStream}
          </div>
        )}
      </div>
    </div>
  )
}
