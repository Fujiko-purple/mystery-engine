/**
 * 游戏大厅(主菜单)——「灯下案卷」
 * 设计隐喻:一束灯光落在案卷上(祛魅与神秘的平衡)。
 * - 环境:实体木桌(非抽象黑)——关灯时沉入黑暗只剩案卷在光下,
 *   开灯时满屋暖光、木桌纹理显现
 * - 纸页:米色纸底 + 墨字(宋体标题)+ 卷宗编号刊头 + 印章红点缀
 * - 按钮:墨色细框印章式(楷体),悬停墨底反色、按压下沉
 * - 灯开关:案卷下方暗处(开灯/关灯,700ms 过渡)
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useState } from 'react'
import { useGameStore } from '../store'
import { Icon } from './Icon'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)
  /** 环境灯光:默认开灯(实体环境不抽象);关灯=黑暗中的案卷(沉浸氛围) */
  const [lightOn, setLightOn] = useState(true)

  return (
    <div className="relative flex min-h-[70vh] flex-col items-center justify-center px-4">
      {/* 环境层 1:木桌纹理(开灯时显现) */}
      <div
        className={`wood-table pointer-events-none absolute inset-0 transition-opacity duration-700 ${
          lightOn ? 'opacity-100' : 'opacity-0'
        }`}
      />
      {/* 环境层 2:暗色罩(关灯时覆盖房间,保留环境微光轮廓不清零) */}
      <div
        className={`pointer-events-none absolute inset-0 bg-[#0b0908]/90 transition-opacity duration-700 ${
          lightOn ? 'opacity-0' : 'opacity-100'
        }`}
      />
      {/* 灯光层:开灯=满屋暖光;关灯=收束的一束光 */}
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${
          lightOn
            ? 'bg-[radial-gradient(ellipse_at_center,rgba(245,229,194,0.13),transparent_70%)]'
            : 'bg-[radial-gradient(ellipse_at_top,rgba(245,229,194,0.09),transparent_58%)]'
        }`}
      />

      {/* 案卷纸页(物件):米色纸 + 墨字;关灯时被暖光微晕包裹 */}
      <div className="relative w-full max-w-lg">
        <div
          className={`relative bg-[#f2ead9] transition-shadow duration-700 ${
            lightOn
              ? 'shadow-[0_30px_60px_-15px_rgba(0,0,0,0.7)]'
              : 'shadow-[0_0_45px_rgba(245,229,194,0.08),0_30px_60px_-15px_rgba(0,0,0,0.85)]'
          }`}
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

          {/* 按钮区(纸页页脚):墨色实底印章,存在感强 */}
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
        {/* 纸页暗影(物体感) */}
        <div className="absolute inset-x-6 -bottom-3 h-5 rounded-full bg-black/50 blur-lg" />
      </div>

      {/* 灯开关(实底,两种状态都可见) */}
      <button
        onClick={() => setLightOn((v) => !v)}
        className={`mt-7 flex items-center gap-2 rounded-none border px-5 py-2.5 text-xs tracking-widest transition-colors duration-300 ${
          lightOn
            ? 'border-amber-700/60 bg-stone-900/80 text-amber-600 hover:bg-stone-800 hover:text-amber-500'
            : 'border-amber-700/60 bg-amber-700/15 text-amber-500 hover:bg-amber-700/25 hover:text-amber-400'
        }`}
        title={lightOn ? '关灯:让房间回到黑暗,只剩案卷在灯下' : '开灯:点亮房间'}
      >
        <Icon name="lightbulb" size={14} className={lightOn ? 'text-amber-600' : 'text-amber-400'} />
        {lightOn ? '关 灯' : '开 灯'}
      </button>

      {/* 暗处提示 */}
      <div className="mt-8 space-y-1 text-center text-xs text-stone-500">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
