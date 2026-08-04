/**
 * 游戏大厅(主菜单)——固定 B 风格:二次元轻快·动漫感
 * 半透明圆角玻璃卡 + 金线 + 淡樱粉弹动按钮 + 樱瓣飘落
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)
  /** 樱瓣飘落(大厅氛围,契合二次元壁纸) */
  const petals = [
    { left: '8%', dur: 9, delay: 0, size: 14 },
    { left: '25%', dur: 12, delay: 3, size: 11 },
    { left: '45%', dur: 10, delay: 1.5, size: 13 },
    { left: '62%', dur: 14, delay: 5, size: 10 },
    { left: '80%', dur: 11, delay: 2.5, size: 12 },
    { left: '92%', dur: 13, delay: 4, size: 9 },
  ]

  return (
    <div className="relative flex min-h-[60vh] flex-col items-center justify-center px-4">
      {petals.map((p, i) => (
        <span
          key={i}
          className="petal"
          style={{ left: p.left, animationDuration: `${p.dur}s`, animationDelay: `${p.delay}s`, fontSize: p.size }}
        >
          ❀
        </span>
      ))}

      <div className="relative w-full max-w-lg">
        <div
          className="relative rounded-2xl border border-amber-200/25 bg-slate-900/50 shadow-xl backdrop-blur-md"
          style={{ animation: 'lobby-rise 0.6s ease-out both' }}
        >
          <span className="pointer-events-none absolute -right-2 -top-3 text-xl text-amber-200/30">💬</span>

          {/* 刊头 */}
          <div className="flex items-baseline justify-between border-b border-amber-200/15 px-8 pb-3.5 pt-6">
            <span className="text-xs font-semibold tracking-widest text-amber-200/90">卷宗编号 · 未登记</span>
            <span className="text-[9px] uppercase tracking-[0.35em] text-slate-400/80">Mystery File</span>
          </div>

          {/* 标题区 */}
          <div className="px-8 pb-7 pt-10 text-center">
            <h1 className="text-4xl font-extrabold tracking-[0.12em] text-amber-50">推理游戏引擎</h1>
            <div className="mt-5 flex items-center justify-center gap-2">
              <span className="h-px w-12 bg-amber-100/25" />
              <span className="h-1.5 w-1.5 rotate-45 bg-red-700/80" />
              <span className="h-px w-12 bg-amber-100/25" />
            </div>
            <p className="mt-5 text-sm tracking-widest text-slate-300/80">
              AI 驱动的沉浸式文字推理 · 每个案件都是全新的
            </p>
          </div>

          {/* 按钮区 */}
          <div className="border-t border-white/10 px-8 py-7 text-center">
            <button
              disabled={busy}
              onClick={() => void init()}
              className="btn-bounce rounded-full bg-gradient-to-r from-rose-300 to-pink-400 px-14 py-3.5 text-lg font-bold tracking-[0.2em] text-rose-950 shadow-lg transition-colors duration-200 hover:brightness-95 disabled:opacity-50"
            >
              {busy ? '正在生成案件...' : '开 始 游 戏'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
