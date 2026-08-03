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
      {/* 标题区 */}
      <div className="mb-3 text-amber-400/80">
        <Icon name="search" size={64} strokeWidth={1.3} />
      </div>
      <h1 className="mb-2 text-4xl font-bold tracking-widest text-slate-100">推理游戏引擎</h1>
      <p className="mb-10 text-sm text-slate-500">AI 驱动的沉浸式文字推理 · 每个案件都是全新的</p>

      {/* 开始按钮 */}
      <button
        disabled={busy}
        onClick={() => void init()}
        className="group rounded-2xl border border-violet-500/50 bg-violet-600/20 px-16 py-5 text-xl font-bold text-violet-200 transition-all hover:scale-105 hover:bg-violet-600/30 hover:shadow-[0_0_40px_rgba(139,92,246,0.3)] disabled:opacity-50"
      >
        {busy ? '正在生成案件...' : '▶ 开始游戏'}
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
