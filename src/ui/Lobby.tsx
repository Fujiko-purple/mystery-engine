/**
 * 游戏大厅(主菜单)——「灯下案卷」
 * 设计隐喻:全界面沉在暗处(未知/神秘),只有一束暖光落在案卷上(祛魅/理性)。
 * - 纸页:米色纸底 + 墨字(宋体标题)+ 卷宗编号刊头 + 印章红点缀
 * - 按钮:墨色细框印章式(楷体),悬停墨底反色、按压下沉
 * - 光外:暗处留白,无霓虹无光晕动画,只有极淡灯影呼吸(减弱动效时静止)
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)

  return (
    <div className="relative flex min-h-[70vh] flex-col items-center justify-center px-4">
      {/* 灯下光晕:从顶部中央洒下的暖光(极淡,非霓虹) */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(245,229,194,0.08),transparent_58%)]" />

      {/* 案卷纸页(物件):米色纸 + 墨字 */}
      <div className="relative w-full max-w-lg">
        {/* 纸页本体 */}
        <div className="relative bg-[#f2ead9] shadow-[0_30px_60px_-15px_rgba(0,0,0,0.8)]">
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

          {/* 按钮区(纸页页脚) */}
          <div className="border-t border-stone-400/60 px-8 py-6 text-center">
            <button
              disabled={busy}
              onClick={() => void init()}
              className="rounded-none border border-stone-800 px-12 py-3.5 font-['KaiTi'] text-lg tracking-[0.3em] text-stone-800 transition-colors duration-200 hover:bg-stone-800 hover:text-[#f2ead9] active:translate-y-px disabled:opacity-50"
            >
              {busy ? '正在生成案件...' : '开 始 游 戏'}
            </button>
          </div>
        </div>
        {/* 纸页暗影(物体感) */}
        <div className="absolute inset-x-6 -bottom-3 h-5 rounded-full bg-black/50 blur-lg" />
      </div>

      {/* 暗处提示(光外留白,极淡) */}
      <div className="mt-14 space-y-1 text-center text-xs text-stone-600">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
