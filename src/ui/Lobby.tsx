/**
 * 游戏大厅(主菜单)
 * 启动后停留在此,不触发任何 AI 调用;
 * 玩家可先切换 API / 浏览档案库,点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'
import { Icon } from './Icon'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center text-center">
      {/* 标题区:发光圆环 + 渐变标题 + 金线装饰 */}
      <div className="relative mb-7">
        {/* 背景光晕 */}
        <div className="absolute inset-0 animate-pulse rounded-full bg-violet-500/15 blur-2xl" />
        <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-violet-500/30 bg-slate-900/80 shadow-[0_0_60px_rgba(139,92,246,0.25)]">
          <Icon name="search" size={38} strokeWidth={1.3} className="text-amber-400" />
        </div>
      </div>
      <h1 className="mb-2 bg-gradient-to-b from-slate-100 to-slate-500 bg-clip-text text-4xl font-bold tracking-[0.3em] text-transparent">
        推理游戏引擎
      </h1>
      <p className="mb-9 text-sm text-slate-500">AI 驱动的沉浸式文字推理 · 每个案件都是全新的</p>

      {/* 金线分隔 */}
      <div className="mb-9 flex items-center gap-3">
        <span className="h-px w-16 bg-gradient-to-r from-transparent to-amber-400/50" />
        <span className="h-1.5 w-1.5 rotate-45 bg-amber-400/60" />
        <span className="h-px w-16 bg-gradient-to-l from-transparent to-amber-400/50" />
      </div>

      {/* 开始按钮 */}
      <button
        disabled={busy}
        onClick={() => void init()}
        className="group rounded-2xl border border-violet-500/50 bg-violet-600/20 px-16 py-5 text-xl font-bold text-violet-200 transition-all hover:scale-105 hover:bg-violet-600/30 hover:shadow-[0_0_40px_rgba(139,92,246,0.3)] disabled:opacity-50"
      >
        {busy ? '正在生成案件...' : (
          <span className="inline-flex items-center gap-2">
            <Icon name="send" size={20} />
            开始游戏
          </span>
        )}
      </button>

      {/* 提示 */}
      <div className="mt-10 space-y-1 text-xs text-slate-600">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
