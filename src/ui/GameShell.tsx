/**
 * v2 游戏壳(Game Shell)
 * - 三栏:调查板(左) / 故事流(中) / 线索图(右),底部行动 Dock
 * - 暗色电影感:cinema-panel + 衬线故事字体 + 细颗粒/暗角(CSS 见 style.css)
 * - 移动端折叠为单栏:顶部页签在 调查板/故事流/线索图 间切换,Dock 常驻底部
 * - 只复用 store 与 ClueGraphPanel;不改 MainPlay,经典界面通过 HUD「v2 调查板」按钮随时切回
 */

import { useState, type ReactNode } from 'react'
import { useGameStore, selectState } from '../store'
import { InvestigationBoard } from './InvestigationBoard'
import { StoryStream } from './StoryStream'
import { ActionDock } from './ActionDock'
import { ClueGraphPanel } from './ClueGraphPanel'
import { Icon } from './Icon'
import { cx } from './cx'

type Pane = 'board' | 'story' | 'graph'

const PANES: Array<{ id: Pane; label: string; icon: 'key' | 'scroll' | 'network' }> = [
  { id: 'board', label: '调查板', icon: 'key' },
  { id: 'story', label: '故事流', icon: 'scroll' },
  { id: 'graph', label: '线索图', icon: 'network' },
]

function ShellPanel({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('cinema-panel relative flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-700/60', className)}>
      {children}
    </div>
  )
}

export function GameShell() {
  const state = useGameStore(selectState)
  const [pane, setPane] = useState<Pane>('story')
  const ended = state.phase === 'ended'
  const finalCall = state.phase === 'final-call'

  return (
    <div className="flex h-[calc(100dvh-10rem)] min-h-[520px] flex-col gap-2.5 lg:h-[calc(100dvh-8.5rem)]">
      {/* 移动端页签:三栏折叠为单栏,故事流默认 */}
      <div className="flex items-center gap-2 lg:hidden">
        <div className="flex flex-1 items-center gap-1 rounded-xl border border-slate-800/80 bg-slate-950/85 p-1 backdrop-blur">
          {PANES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setPane(item.id)}
              aria-pressed={pane === item.id}
              className={cx(
                'flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition',
                pane === item.id
                  ? 'bg-amber-400/10 text-amber-200 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.25)]'
                  : 'text-slate-500 hover:text-slate-300',
              )}
            >
              <Icon name={item.icon} size={12} />
              {item.label}
            </button>
          ))}
        </div>
        <span className={cx('shrink-0 rounded-full border px-2 py-1 text-[9px]', ended ? 'border-amber-500/30 bg-amber-500/10 text-amber-300' : finalCall ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-violet-500/30 bg-violet-500/10 text-violet-300')}>
          {ended ? '已完结' : '调查中'}
        </span>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2.5 lg:grid-cols-[260px_minmax(0,1fr)_340px] xl:grid-cols-[280px_minmax(0,1fr)_400px]">
        {/* 左栏:调查板 */}
        <aside className={cx('min-h-0', pane === 'board' ? 'flex' : 'hidden', 'lg:flex')}>
          <ShellPanel className="w-full">
            <InvestigationBoard />
          </ShellPanel>
        </aside>

        {/* 中栏:故事流 */}
        <main className={cx('min-h-0', pane === 'story' ? 'flex' : 'hidden', 'lg:flex')}>
          <ShellPanel className="w-full">
            <StoryStream />
          </ShellPanel>
        </main>

        {/* 右栏:线索图(复用 ClueGraphPanel / Graph Artist 产物) */}
        <aside className={cx('min-h-0', pane === 'graph' ? 'flex' : 'hidden', 'lg:flex')}>
          <ShellPanel className="w-full">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-3 py-2.5">
              <h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90">
                <Icon name="network" size={13} className="text-amber-400/80" />
                线索图
              </h2>
              <span className="text-[10px] tabular-nums text-slate-500">{state.clues.length} 节点 · {state.clueLinks.length} 关系</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
              <ClueGraphPanel />
            </div>
          </ShellPanel>
        </aside>
      </div>

      <ActionDock />
    </div>
  )
}
