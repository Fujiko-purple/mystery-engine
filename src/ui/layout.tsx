/**
 * 布局框架:全局背景 + HUD 顶栏 + 主内容区
 * 视觉基调:暗色氛围(slate-950)+ 紫色点缀(violet)+ 琥珀强调(amber),
 * 对应原前端需求文档的暗色氛围配色。
 */

import { useEffect, useState, type ReactNode } from 'react'
import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { ApiSettings } from './ApiSettings'
import { PromptEditor } from './PromptEditor'
import { ArchiveModal } from './ArchiveModal'

/** 全局背景(渐变 + 暗角) */
export function GameBackground({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* 氛围渐变层 */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.06),transparent_50%)]" />
      {/* 漂浮光斑(缓慢位移,营造雾气浮动感;低饱和去霓虹,减弱动效时静止) */}
      <div className="atmo-drift-a pointer-events-none fixed -left-32 -top-32 h-96 w-96 animate-[drift-a_26s_ease-in-out_infinite] rounded-full bg-stone-400/4 blur-3xl" />
      <div className="atmo-drift-b pointer-events-none fixed -bottom-40 -right-32 h-[28rem] w-[28rem] animate-[drift-b_32s_ease-in-out_infinite] rounded-full bg-amber-900/6 blur-3xl" />
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(2,6,23,0.75))]" />
      <div className="relative z-10 mx-auto max-w-4xl px-4 py-6">{children}</div>
    </div>
  )
}

/** 难度徽章(简单=绿/标准=黄/困难=红),HUD 与场景卡共用 */
export function DifficultyBadge({ difficulty }: { difficulty: string }) {
  const color =
    difficulty === '简单'
      ? 'bg-green-500/15 text-green-300'
      : difficulty === '标准'
        ? 'bg-yellow-500/15 text-yellow-300'
        : 'bg-red-500/15 text-red-300'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ${color}`}>
      <Icon name="cog" size={11} />
      {difficulty}
    </span>
  )
}

/** HUD 顶栏:场景/难度/回合 + AP 条 + 负面影响 + 档案库/API 入口 */
export function Hud() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const lightOn = useGameStore((s) => s.lightOn)
  const setLightOn = useGameStore((s) => s.setLightOn)
  const [archiveOpen, setArchiveOpen] = useState(false)

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 text-sm text-slate-300">
        <Icon name="search" size={18} className="text-amber-400/70" />
        <span className="font-semibold">{state.sceneName || '推理游戏引擎'}</span>
        {state.difficulty && <DifficultyBadge difficulty={state.difficulty} />}
        {state.turnCount > 0 && <span className="text-xs text-slate-500">回合 {state.turnCount}</span>}
      </div>

      <div className="flex items-center gap-4">
        {busy && <span className="animate-pulse text-xs text-violet-300">AI 思考中...</span>}
        {/* AP 条与负面影响:大厅阶段不显示 */}
        {state.phase !== 'lobby' && (
          <>
            <div className="flex items-center gap-1.5" title="行动点">
              <span className="text-xs text-slate-500">⏳ AP</span>
              {Array.from({ length: state.maxAp }, (_, i) => (
                <div
                  key={i}
                  className={`h-3.5 w-4 rounded-sm ${
                    i < state.ap
                      ? state.ap <= 1
                        ? 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.6)]'
                        : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.4)]'
                      : 'bg-slate-800'
                  }`}
                />
              ))}
              <span className={`ml-1 text-xs ${state.ap <= 1 ? 'font-bold text-red-400' : 'text-slate-400'}`}>
                {state.ap}/{state.maxAp}
              </span>
            </div>
            <div className="flex items-center gap-1.5" title="负面影响">
              <Icon name="alert" size={14} className="text-slate-500" />
              {Array.from({ length: state.maxNegativeImpacts }, (_, i) => (
                <div
                  key={i}
                  className={`h-3.5 w-3.5 rounded-full ${
                    i < state.negativeImpacts ? 'bg-red-500' : 'bg-slate-800'
                  }`}
                />
              ))}
            </div>
          </>
        )}
        {/* 灯开关(全局,所有界面可见) */}
        <button
          onClick={() => setLightOn(!lightOn)}
          className={`rounded-lg border px-3 py-1.5 text-xs transition ${
            lightOn
              ? 'border-amber-700/50 bg-slate-900/70 text-amber-600 hover:border-amber-600 hover:text-amber-500'
              : 'border-amber-700/60 bg-amber-700/15 text-amber-400 hover:bg-amber-700/25'
          }`}
          title={lightOn ? '关灯:场景沉入黑暗,只剩案卷在灯下' : '开灯:点亮场景'}
        >
          <Icon name="lightbulb" size={13} className="mr-1 inline-block" />
          {lightOn ? '关灯' : '开灯'}
        </button>
        {/* 档案库入口 */}
        <button
          onClick={() => setArchiveOpen(true)}
          className="rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-400 transition hover:text-slate-200"
          title="查看已归档的完结案件"
        >
          <Icon name="book" size={14} className="mr-1.5 inline-block" />
          档案库
        </button>
        {/* 游戏规则编辑入口 */}
        <PromptEditor />
        {/* API 设置入口 */}
        <ApiSettings />
      </div>

      {/* 档案库弹窗 */}
      {archiveOpen && <ArchiveModal onClose={() => setArchiveOpen(false)} />}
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
