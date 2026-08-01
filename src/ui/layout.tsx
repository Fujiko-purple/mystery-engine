/**
 * 布局框架:全局背景 + HUD 顶栏 + 主内容区
 * 视觉基调:暗色氛围(slate-950)+ 紫色点缀(violet)+ 琥珀强调(amber),
 * 对应原前端需求文档的暗色氛围配色。
 */

import type { ReactNode } from 'react'
import { useGameStore, selectState } from '../store'
import { ApiSettings } from './ApiSettings'

/** 全局背景(渐变 + 暗角) */
export function GameBackground({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* 氛围渐变层 */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.06),transparent_50%)]" />
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(2,6,23,0.75))]" />
      <div className="relative z-10 mx-auto max-w-4xl px-4 py-6">{children}</div>
    </div>
  )
}

/** HUD 顶栏:场景/难度/回合 + AP 条 + 负面影响 */
export function Hud() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 text-sm text-slate-300">
        <span className="text-lg">🔍</span>
        <span className="font-semibold">{state.sceneName || '推理游戏引擎'}</span>
        {state.difficulty && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs ${
              state.difficulty === '简单'
                ? 'bg-green-500/15 text-green-300'
                : state.difficulty === '标准'
                  ? 'bg-yellow-500/15 text-yellow-300'
                  : 'bg-red-500/15 text-red-300'
            }`}
          >
            ⚙️ {state.difficulty}
          </span>
        )}
        {state.turnCount > 0 && <span className="text-xs text-slate-500">回合 {state.turnCount}</span>}
      </div>

      <div className="flex items-center gap-4">
        {busy && <span className="animate-pulse text-xs text-violet-300">AI 思考中...</span>}
        {/* AP 条:5 格电池 */}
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
        {/* 负面影响 */}
        <div className="flex items-center gap-1.5" title="负面影响">
          <span className="text-xs text-slate-500">⚠️</span>
          {Array.from({ length: state.maxNegativeImpacts }, (_, i) => (
            <div
              key={i}
              className={`h-3.5 w-3.5 rounded-full ${
                i < state.negativeImpacts ? 'bg-red-500' : 'bg-slate-800'
              }`}
            />
          ))}
        </div>
        {/* API 设置入口 */}
        <ApiSettings />
      </div>
    </div>
  )
}

/** 错误横幅 */
export function ErrorBanner() {
  const error = useGameStore((s) => s.error)
  const clearError = useGameStore((s) => s.clearError)
  if (!error) return null
  return (
    <div className="mb-4 flex items-center justify-between rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
      <span>⚠️ {error}</span>
      <button onClick={clearError} className="text-xs text-red-400 underline">
        关闭
      </button>
    </div>
  )
}
