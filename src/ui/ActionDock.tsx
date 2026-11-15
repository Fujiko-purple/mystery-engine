/**
 * v2 行动 Dock(底部)
 * - 行动页:1-4 行动卡片(点选 → 执行)+ 自由行动输入 + 状态值(AP/负面影响)
 * - 推理页:复用现有 ReasoningPanel(提交推理 / 最终指控,0 AP)
 * - 所有按钮只调用 store 既有动作,不直接改引擎状态
 * - 数字键 1-4 可快速选中行动(输入框聚焦时不拦截)
 */

import { useEffect, useMemo, useState } from 'react'
import { useGameStore, selectState } from '../store'
import type { GameOption } from '../engine/types'
import { Icon } from './Icon'
import { ReasoningPanel } from './ReasoningPanel'
import { cx } from './cx'

type DockTab = 'actions' | 'reasoning'

export function ActionDock() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const act = useGameStore((s) => s.act)
  const doSwitchScene = useGameStore((s) => s.doSwitchScene)
  const [tab, setTab] = useState<DockTab>('actions')
  const [selected, setSelected] = useState<string | null>(null)
  const [freeInput, setFreeInput] = useState('')
  /** 移动端默认折叠 Dock(把屏幕留给故事流),桌面端始终展开 */
  const [dockOpen, setDockOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1024)

  const ended = state.phase === 'ended'
  const apExhausted = state.ap <= 0
  const actionOptions = useMemo(() => state.options.filter((o) => o.kind === 'action'), [state.options])
  const switchOption = state.options.find((o) => o.kind === 'switch-scene')
  const mindOption = state.options.find((o) => o.kind === 'mind-palace')
  const canAccuse = state.mindPalace.accuseAvailable || state.ap <= 0

  // 新回合选项更新后,清掉上一轮可能已失效的选中项
  useEffect(() => {
    setSelected(null)
  }, [state.options])

  // 数字键 1-4 选中行动(文本框聚焦时让位给输入)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return
      const index = Number(event.key) - 1
      if (!Number.isInteger(index) || index < 0 || index >= actionOptions.length) return
      const option = actionOptions[index]
      if (!option || busy || ended || option.cost > state.ap) return
      event.preventDefault()
      setTab('actions')
      setSelected((cur) => (cur === option.text ? null : option.text))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [actionOptions, busy, ended, state.ap])

  function handleOption(option: GameOption) {
    if (busy) return
    if (option.kind === 'switch-scene') {
      handleSwitchScene()
      return
    }
    if (option.kind === 'free') {
      document.getElementById('free-input')?.focus()
      return
    }
    if (option.kind === 'mind-palace') {
      setTab('reasoning')
      return
    }
    setSelected((cur) => (cur === option.text ? null : option.text))
  }

  function sendSelected() {
    if (busy || ended || !selected) return
    const text = selected
    setSelected(null)
    void act(text)
  }

  function sendFree() {
    if (busy || ended) return
    const text = freeInput.trim()
    if (!text) return
    setFreeInput('')
    void act('自由行动:' + text)
  }

  function handleSwitchScene() {
    if (busy || ended) return
    if (!window.confirm('确定切换场景吗?当前案件进度将被重置,无法恢复。')) return
    setSelected(null)
    void doSwitchScene()
  }

  return (
    <section className="cinema-panel shrink-0 overflow-hidden rounded-2xl border border-slate-700/70 shadow-2xl">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-800/80 px-3 py-2">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90">
            <Icon name="gamepad" size={13} className="text-amber-400/80" />
            行动 Dock
          </span>
          <div className="flex items-center gap-1.5" title="行动点">
            <Icon name="clock" size={11} className="mr-0.5 text-slate-500" />
            {Array.from({ length: state.maxAp }, (_, i) => (
              <span
                key={i}
                className={cx(
                  'h-2.5 w-4 rounded-sm transition',
                  i < state.ap ? (state.ap <= 1 ? 'bg-red-400 shadow-[0_0_6px_rgba(248,113,113,0.6)]' : 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.35)]') : 'bg-slate-800',
                )}
              />
            ))}
            <span className={cx('ml-1 text-[10px] tabular-nums', state.ap <= 1 ? 'font-bold text-red-400' : 'text-slate-400')}>
              {state.ap}/{state.maxAp}
            </span>
          </div>
          <div className="flex items-center gap-1" title="负面影响">
            <Icon name="alert" size={11} className="mr-0.5 text-slate-500" />
            {Array.from({ length: state.maxNegativeImpacts }, (_, i) => (
              <span key={i} className={cx('h-2.5 w-2.5 rounded-full', i < state.negativeImpacts ? 'bg-red-500' : 'bg-slate-800')} />
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-slate-800/70 bg-slate-950/70 p-0.5">
          <button
            type="button"
            onClick={() => { setTab('actions'); setDockOpen(true) }}
            className={cx(
              'rounded-md px-2.5 py-1 text-[11px] font-medium transition',
              tab === 'actions' ? 'bg-amber-400/15 text-amber-200' : 'text-slate-500 hover:text-slate-300',
            )}
          >
            行动
          </button>
          <button
            type="button"
            onClick={() => { setTab('reasoning'); setDockOpen(true) }}
            className={cx(
              'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition',
              tab === 'reasoning' ? 'bg-violet-500/15 text-violet-200' : 'text-slate-500 hover:text-slate-300',
            )}
          >
            <Icon name="brain" size={11} />
            推理 / 指控
            {canAccuse && <span className="ml-0.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-red-400" />}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="rounded-md border border-slate-800 bg-slate-950/60 px-2 py-1 text-[10px] text-slate-500 transition hover:text-slate-300 lg:hidden"
          title="收起 / 展开行动 Dock"
        >
          {dockOpen ? '收起 ▾' : '展开 ▸'}
        </button>
      </div>

      <div className={cx('px-3 py-2.5', dockOpen ? 'block' : 'hidden', 'lg:block')}>
        {tab === 'actions' ? (
          <>
            {actionOptions.length > 0 ? (
              <div className="flex gap-2 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:overflow-visible sm:pb-0">
                {actionOptions.map((option, index) => {
                  const disabled = busy || ended || apExhausted || option.cost > state.ap
                  const isSelected = selected === option.text
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => handleOption(option)}
                      style={{ animationDelay: index * 60 + 'ms' }}
                      className={cx(
                        'rise-in group flex min-h-[52px] min-w-[240px] shrink-0 items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left text-[12px] leading-snug transition-all sm:min-w-0 sm:shrink',
                        disabled
                          ? 'cursor-not-allowed border-slate-800/60 text-slate-600'
                          : isSelected
                            ? 'translate-x-0.5 border-violet-400 bg-violet-500/15 text-slate-100 shadow-[0_0_16px_rgba(139,92,246,0.25)]'
                            : 'border-slate-700/70 bg-slate-950/50 text-slate-300 hover:translate-x-0.5 hover:border-amber-400/50 hover:bg-slate-900/80',
                      )}
                    >
                      <span
                        className={cx(
                          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold',
                          disabled
                            ? 'border-slate-800 text-slate-700'
                            : isSelected
                              ? 'border-violet-300 bg-violet-500/25 text-violet-100'
                              : 'border-slate-700 text-violet-300/90',
                        )}
                      >
                        {option.id}
                      </span>
                      <span className="min-w-0 flex-1">{option.text}</span>
                      {option.cost > 0 && (
                        <span className={cx('shrink-0 rounded-full px-1.5 py-0.5 text-[9px]', disabled ? 'bg-slate-800/60 text-slate-700' : 'bg-slate-800 text-slate-500')}>
                          {option.cost} AP
                        </span>
                      )}
                      {isSelected && <Icon name="check" size={13} className="shrink-0 text-violet-300" />}
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-slate-800/70 bg-slate-950/40 px-3 py-3 text-center text-[11px] text-slate-500">
                {ended ? '本局已完结,无可用行动。' : '等待 AI 给出本轮行动选项…'}
              </div>
            )}

            {selected ? (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-violet-500/30 bg-violet-500/5 px-2.5 py-2">
                <Icon name="check" size={13} className="shrink-0 text-violet-300" />
                <span className="min-w-0 flex-1 truncate text-[12px] text-violet-200">已选择:{selected}</span>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="shrink-0 rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={sendSelected}
                  disabled={busy || ended}
                  className="shrink-0 rounded-md bg-violet-600 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
                >
                  {busy ? '等待 AI...' : '执行'}
                </button>
              </div>
            ) : (
              <div className="mt-2 flex items-center gap-2">
                <input
                  id="free-input"
                  value={freeInput}
                  onChange={(e) => setFreeInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') sendFree() }}
                  disabled={busy || ended}
                  placeholder="自由行动:描述你想做的事(如:仔细检查柜台下的污渍)"
                  className="min-w-0 flex-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 text-[12px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-violet-500 disabled:opacity-50"
                />
                <button
                  type="button"
                  onClick={sendFree}
                  disabled={busy || ended || apExhausted || !freeInput.trim()}
                  className="shrink-0 rounded-lg bg-violet-600 px-3.5 py-2 text-[11px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
                >
                  {busy ? '等待 AI...' : (
                    <span className="inline-flex items-center gap-1">
                      <Icon name="send" size={11} />
                      发送
                    </span>
                  )}
                </button>
              </div>
            )}

            <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
              {mindOption && (
                <button
                  type="button"
                  onClick={() => setTab('reasoning')}
                  disabled={busy || ended}
                  className="inline-flex items-center gap-1 rounded-md border border-violet-500/30 bg-violet-500/5 px-2 py-1 text-violet-300/90 transition hover:bg-violet-500/10 disabled:opacity-40"
                >
                  <Icon name="brain" size={10} />
                  整理思路(0 AP)
                </button>
              )}
              {switchOption && (
                <button
                  type="button"
                  onClick={handleSwitchScene}
                  disabled={busy || ended}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950/50 px-2 py-1 text-slate-500 transition hover:text-slate-300 disabled:opacity-40"
                >
                  <Icon name="refresh" size={10} />
                  切换场景
                </button>
              )}
              <span className="ml-auto hidden text-slate-600 sm:inline">数字键 1-4 选择</span>
            </div>
          </>
        ) : (
          <div className="max-h-[32vh] overflow-y-auto pr-0.5">
            <ReasoningPanel />
          </div>
        )}
      </div>
    </section>
  )
}
