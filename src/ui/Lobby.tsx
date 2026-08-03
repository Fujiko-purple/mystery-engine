/**
 * 游戏大厅(主菜单)——「推理档案」印刷风
 * 设计取向:去霓虹/去光晕(避免通用 AI 生成界面感),以旧式印刷物为基调:
 * - 宋体(SimSun)标题大字 + 字距,老式刊头双线分隔
 * - 方形细框「印章按钮」+ 楷体(KaiTi),悬停反色、按压下沉
 * - 全页低饱和(墨黑底 + 米白字 + 旧金点缀),无发光动画
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)

  return (
    <div className="flex min-h-[70vh] flex-col items-center justify-center text-center">
      {/* 刊头:卷宗编号 + 英文小字 + 双线(印刷式分隔) */}
      <div className="mb-16 w-full max-w-md">
        <div className="mb-3 flex items-end justify-between text-[10px] text-stone-500">
          <span className="font-['KaiTi'] tracking-widest">卷宗编号 · 未登记</span>
          <span className="uppercase tracking-[0.35em]">The Mystery Archive</span>
        </div>
        <div className="h-px bg-stone-600/70" />
        <div className="mt-[3px] h-px bg-stone-800" />
      </div>

      {/* 标题:宋体大字,无任何光效 */}
      <h1 className="mb-4 font-['SimSun'] text-5xl font-bold tracking-[0.25em] text-stone-100">
        推理游戏引擎
      </h1>
      <p className="mb-14 text-sm tracking-widest text-stone-500">
        AI 驱动的沉浸式文字推理 · 每个案件都是全新的
      </p>

      {/* 分隔:旧金点缀(低饱和) */}
      <div className="mb-14 flex items-center gap-3">
        <span className="h-px w-20 bg-stone-700" />
        <span className="h-1 w-1 rotate-45 bg-amber-700/80" />
        <span className="h-px w-20 bg-stone-700" />
      </div>

      {/* 印章按钮:方形细框 + 楷体,悬停反色、按压下沉 */}
      <button
        disabled={busy}
        onClick={() => void init()}
        className="rounded-none border border-stone-500/70 px-14 py-4 font-['KaiTi'] text-xl tracking-[0.3em] text-stone-200 transition-colors duration-200 hover:border-amber-700 hover:bg-amber-700/10 hover:text-amber-100 active:translate-y-px disabled:opacity-50"
      >
        {busy ? '正在生成案件...' : '开 始 游 戏'}
      </button>

      {/* 提示 */}
      <div className="mt-16 space-y-1 text-xs text-stone-600">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
