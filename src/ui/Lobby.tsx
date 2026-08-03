/**
 * 游戏大厅(主菜单)——「灯下案卷」
 * 场景一体化:背景就是一张延伸到页面底部的木桌(暗墙面+桌沿光线),
 * 案卷「躺」在桌上(轻旋转+方向性投影),不再是悬浮卡片。
 * 灯开关在 HUD 顶栏(全局可见):关灯=场景沉入黑暗只剩案卷在光下;
 * 开灯=满屋暖光、木纹显现。
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useGameStore } from '../store'

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)
  const lightOn = useGameStore((s) => s.lightOn)

  return (
    <div className="relative flex min-h-[calc(100vh-5rem)] flex-col items-center justify-center px-4">
      {/* 背景:一体化桌面场景(墙面 + 桌沿光线 + 木纹桌面) */}
      <div className="table-scene pointer-events-none absolute inset-0" />
      <div className="table-edge pointer-events-none absolute inset-x-0 top-[14%] h-1" />

      {/* 关灯暗罩(保留环境微光轮廓) */}
      <div
        className={`pointer-events-none absolute inset-0 bg-[#0b0908]/85 transition-opacity duration-700 ${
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

      {/* 案卷纸页(躺在桌上的物件):轻旋转 + 方向性投影(光源左上→阴影右下) */}
      <div className="relative w-full max-w-lg rotate-[0.6deg]">
        <div
          className={`relative transition-shadow duration-700 ${
            lightOn
              ? 'shadow-[10px_18px_35px_rgba(0,0,0,0.55),-4px_-4px_18px_rgba(0,0,0,0.15)]'
              : 'shadow-[0_0_45px_rgba(245,229,194,0.07),10px_18px_35px_rgba(0,0,0,0.7)]'
          }`}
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

      {/* 暗处提示 */}
      <div className="mt-10 space-y-1 text-center text-xs text-stone-500">
        <p>右上角可切换 AI 提供商(DeepSeek / GPT / Kimi / Claude...)</p>
        <p>右上角可浏览已归档的完结案件 · 灯开关在右上角</p>
        <p>每个案件:选择场景 → 选择难度 → 调查取证 → 推理复盘 → 指认凶手</p>
      </div>
    </div>
  )
}
