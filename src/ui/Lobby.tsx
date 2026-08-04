/**
 * 游戏大厅(主菜单)——三套风格可切换(临时对比用,选定后固定并移除切换按钮)
 * A 和风案卷·日式悬疑 | B 二次元轻快·动漫感 | C 日系极简·视觉小说
 * 启动后停留在此,不触发任何 AI 调用;点「开始游戏」后才进入场景选择。
 */

import { useState, type CSSProperties, type ReactNode } from 'react'
import { useGameStore } from '../store'

type LobbyStyle = 'A' | 'B' | 'C'

const STYLES: Record<
  LobbyStyle,
  {
    card: string
    cardStyle: CSSProperties
    header: string
    headerLeft: string
    headerRight: string
    title: string
    sub: string
    btn: string
    decor: ReactNode
  }
> = {
  /* A:和风案卷——半透明墨黑玻璃 + 金线 + 朱红印章,和纸纹理 */
  A: {
    card: 'relative rounded-sm border border-amber-100/20 bg-slate-950/55 shadow-2xl backdrop-blur-md',
    cardStyle: {
      boxShadow:
        'inset 0 0 0 1px rgba(245,230,190,0.06), 0 18px 45px rgba(0,0,0,0.55), 0 0 40px rgba(251,191,36,0.05)',
    },
    header: 'flex items-baseline justify-between border-b border-amber-100/15 px-8 pb-3.5 pt-6',
    headerLeft: "font-['KaiTi'] text-xs tracking-widest text-amber-200/80",
    headerRight: 'text-[9px] uppercase tracking-[0.35em] text-amber-100/40',
    title: "font-['KaiTi'] text-4xl font-bold tracking-[0.25em] text-amber-50",
    sub: 'text-sm tracking-[0.25em] text-amber-100/60',
    btn: 'rounded-sm border border-red-700/60 bg-red-800/90 px-14 py-3.5 font-[\'KaiTi\'] text-lg tracking-[0.3em] text-amber-50 shadow-[0_2px_10px_rgba(127,29,29,0.4),inset_0_1px_0_rgba(255,255,255,0.1)] transition-colors duration-200 hover:bg-red-700 active:translate-y-px disabled:opacity-50',
    decor: (
      <span className="pointer-events-none absolute -left-2 -top-2 text-2xl text-amber-200/25">❀</span>
    ),
  },
  /* B:二次元轻快——圆角玻璃浮层 + 金线 + 渐变按钮,圆润明快 */
  B: {
    card: 'relative rounded-2xl border border-amber-200/25 bg-slate-900/50 shadow-xl backdrop-blur-md',
    cardStyle: {},
    header: 'flex items-baseline justify-between border-b border-amber-200/15 px-8 pb-3.5 pt-6',
    headerLeft: 'text-xs font-semibold tracking-widest text-amber-200/90',
    headerRight: 'text-[9px] uppercase tracking-[0.35em] text-slate-400/80',
    title: 'text-4xl font-extrabold tracking-[0.12em] text-amber-50',
    sub: 'text-sm tracking-widest text-slate-300/80',
    btn: 'btn-bounce rounded-full bg-gradient-to-r from-rose-300 to-pink-400 px-14 py-3.5 text-lg font-bold tracking-[0.2em] text-rose-950 shadow-lg transition-colors duration-200 hover:brightness-95 active:translate-y-px disabled:opacity-50',
    decor: (
      <span className="pointer-events-none absolute -right-2 -top-3 text-xl text-amber-200/30">💬</span>
    ),
  },
  /* C:日系极简——极简半透明 + 细线框 + 大留白,背景当主角 */
  C: {
    card: 'relative rounded-md border border-white/15 bg-slate-950/35 backdrop-blur-sm',
    cardStyle: {},
    header: 'flex items-baseline justify-between border-b border-white/10 px-10 pb-3.5 pt-8',
    headerLeft: 'text-[10px] tracking-[0.5em] text-slate-400/80',
    headerRight: 'text-[9px] uppercase tracking-[0.4em] text-slate-500',
    title: 'text-4xl font-medium tracking-[0.4em] text-white',
    sub: 'text-sm tracking-[0.3em] text-slate-400',
    btn: 'rounded-full border border-white/35 px-16 py-3 text-lg tracking-[0.3em] text-white transition-colors duration-200 hover:bg-white/10 active:translate-y-px disabled:opacity-50',
    decor: <span className="pointer-events-none absolute bottom-2 right-4 text-xs text-red-400/50">・</span>,
  },
}

const STYLE_NAMES: Record<LobbyStyle, string> = {
  A: 'A · 和风案卷',
  B: 'B · 二次元轻快',
  C: 'C · 日系极简',
}

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const init = useGameStore((s) => s.init)
  /** 临时风格切换:三套对比用,选定后移除按钮并固定 */
  const [style, setStyle] = useState<LobbyStyle>('A')
  const s = STYLES[style]
  const cycle = () => setStyle((cur) => (cur === 'A' ? 'B' : cur === 'B' ? 'C' : 'A'))
  /** 樱瓣飘落(大厅氛围,契合二次元) */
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
        <div key={style} className={s.card} style={{ ...s.cardStyle, animation: 'lobby-rise 0.6s ease-out both' }}>
          {s.decor}
          {/* 刊头 */}
          <div className={s.header}>
            <span className={s.headerLeft}>卷宗编号 · 未登记</span>
            <span className={s.headerRight}>Mystery File</span>
          </div>

          {/* 标题区 */}
          <div className="px-8 pb-7 pt-10 text-center">
            <h1 className={s.title}>推理游戏引擎</h1>
            <div className="mt-5 flex items-center justify-center gap-2">
              <span className="h-px w-12 bg-amber-100/25" />
              <span className="h-1.5 w-1.5 rotate-45 bg-red-700/80" />
              <span className="h-px w-12 bg-amber-100/25" />
            </div>
            <p className={s.sub + ' mt-5'}>AI 驱动的沉浸式文字推理 · 每个案件都是全新的</p>
          </div>

          {/* 按钮区 */}
          <div className="border-t border-white/10 px-8 py-7 text-center">
            <button disabled={busy} onClick={() => void init()} className={s.btn}>
              {busy ? '正在生成案件...' : '开 始 游 戏'}
            </button>
          </div>
        </div>
      </div>

      {/* 临时风格切换(对比用,选定后删除) */}
      <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2">
        <span className="text-[10px] text-slate-500/70">临时切换:</span>
        <button
          onClick={cycle}
          className="rounded-full border border-slate-600 bg-slate-900/80 px-3 py-1 text-xs text-slate-300 transition hover:border-amber-400/50 hover:text-amber-200"
        >
          {STYLE_NAMES[style]}
        </button>
      </div>
    </div>
  )
}
