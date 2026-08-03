/**
 * 游戏大厅(主菜单)——「案卷」
 * 当前简化版:只保留案卷纸页(米色纸+墨字),背景为全局默认深色。
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)

  return (
    <div className="relative flex min-h-[calc(100vh-5rem)] flex-col items-center justify-center px-4">
      {/* 案卷纸页:轻旋转 + 方向性投影 */}
      <div className="relative w-full max-w-lg rotate-[0.6deg]">
        <div
          className="relative shadow-[10px_18px_35px_rgba(0,0,0,0.55),-4px_-4px_18px_rgba(0,0,0,0.15)]"
          style={{ background: 'linear-gradient(160deg, rgba(255,252,240,0.55), transparent 35%), #f2ead9' }}
        >
          {/* 纸页顶部:卷宗编号刊头 */}
          <div className="flex items-baseline justify-between border-b border-stone-400/60 px-8 pb-3.5 pt-6">
            <span className="font-['KaiTi'] text-xs tracking-widest text-stone-500">卷宗编号 · 未登记</span>
            <span className="text-[9px] uppercase tracking-[0.35em] text-stone-400">Mystery File</span>
          </div>

          {/* 标题区 */}
          <div className="px-8 pb-7 pt-9 text-center">
            <h1 className="font-['SimSun'] text-4xl font-bold tracking-[0.2em] text-stone-900">
              推理游戏引擎
            </h1>
            <div className="mt-5 flex items-center justify-center gap-2">
              <span className="h-px w-12 bg-stone-500/60" />
              <span className="h-1 w-1 rotate-45 bg-red-800/70" />
              <span className="h-px w-12 bg-stone-500/60" />
            </div>
            <p className="mt-5 text-sm tracking-widest text-stone-600">
              AI 驱动的沉浸式文字推理 · 每个案件都是全新的
            </p>
          </div>

          {/* 按钮区(纸页页脚):墨色实底印章 */}
          <div className="border-t border-stone-400/60 px-8 py-6 text-center">
            <button
              disabled={busy}
              onClick={() => void init()}
              className="rounded-none bg-stone-800 px-14 py-3.5 font-['KaiTi'] text-lg tracking-[0.3em] text-[#f2ead9] shadow-[0_2px_8px_rgba(28,25,23,0.35)] transition-colors duration-200 hover:bg-red-900 active:translate-y-px disabled:opacity-50"
            >
              {busy ? '正在生成案件...' : '开 始 游 戏'}
            </button>
          </div>
        </div>
        {/* 桌面上的投影(案卷下方) */}
        <div className="absolute inset-x-10 -bottom-4 h-6 rounded-full bg-black/55 blur-lg" />
      </div>

      {/* 提示 */}
      <div className="mt-10 space-y-1 text-center text-xs text-stone-500">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
