/**
 * v2 调查板(左栏)
 * - 只读 store:线索/疑点/线索关系,不修改任何游戏状态
 * - 线索支持关键词搜索 + 分类/关键过滤;点击线索在底部展开全文与关联关系
 * - 疑点支持「只看未解 / 显示已解」切换
 * - 移动端由 GameShell 折叠为单栏,本组件只负责内容
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS, type ClueCategory, type LinkRelation } from '../engine/types'
import { Icon } from './Icon'
import { cx } from './cx'

type ClueFilter = 'all' | 'key' | ClueCategory

const FILTERS: Array<{ id: ClueFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'key', label: '关键' },
  { id: '物证', label: '物证' },
  { id: '证言', label: '证言' },
  { id: '时间线', label: '时间线' },
  { id: '技术数据', label: '技术' },
  { id: '推理', label: '推理' },
  { id: '关键发现', label: '突破' },
]

const RELATION_LABEL: Record<LinkRelation, string> = {
  '→': '指向',
  '←': '来源于',
  '↔': '关联',
  '✓': '印证',
  '⊗': '矛盾',
  '@': '位于',
  '🗣️': '提及',
  '❓': '疑问',
}

export function InvestigationBoard() {
  const state = useGameStore(selectState)
  const [tab, setTab] = useState<'clues' | 'suspicions'>('clues')
  const [filter, setFilter] = useState<ClueFilter>('all')
  const [query, setQuery] = useState('')
  const [showResolved, setShowResolved] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  /** 每条线索被多少条关系连接(用于列表上的「关联 N」提示) */
  const linkedCount = useMemo(() => {
    const map = new Map<string, number>()
    for (const link of state.clueLinks) {
      map.set(link.fromId, (map.get(link.fromId) ?? 0) + 1)
      map.set(link.toId, (map.get(link.toId) ?? 0) + 1)
    }
    return map
  }, [state.clueLinks])

  const filteredClues = useMemo(() => {
    const q = query.trim()
    return state.clues.filter((clue) => {
      if (filter === 'key' && !clue.isKey) return false
      if (filter !== 'all' && filter !== 'key' && clue.category !== filter) return false
      if (q && !clue.text.includes(q)) return false
      return true
    })
  }, [state.clues, filter, query])

  const filteredSuspicions = useMemo(
    () => state.suspicions.filter((s) => showResolved || !s.resolved),
    [state.suspicions, showResolved],
  )

  const selectedClue = selectedId ? state.clues.find((c) => c.id === selectedId) : undefined
  const selectedLinks = selectedClue
    ? state.clueLinks.filter((l) => l.fromId === selectedClue.id || l.toId === selectedClue.id)
    : []
  const unresolvedCount = state.suspicions.filter((s) => !s.resolved).length

  // 新线索出现时滚到底部;玩家正在看详情时不打扰
  useEffect(() => {
    if (tab !== 'clues' || selectedId) return
    const el = listRef.current
    if (el && state.clues.some((c) => c.isNew)) el.scrollTop = el.scrollHeight
  }, [state.clues, tab, selectedId])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b border-slate-800/80 px-3 pb-2.5 pt-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90">
            <Icon name="search" size={13} className="text-amber-400/80" />
            调查板
          </h2>
          <span className="text-[10px] tabular-nums text-slate-500">
            {state.clues.length} 线索 · {unresolvedCount} 疑点
          </span>
        </div>

        {/* 线索 / 疑点切换 */}
        <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-lg border border-slate-800/70 bg-slate-950/70 p-1">
          <button
            type="button"
            onClick={() => { setTab('clues'); setSelectedId(null) }}
            className={cx(
              'rounded-md px-2 py-1 text-[11px] font-medium transition',
              tab === 'clues'
                ? 'bg-amber-400/15 text-amber-200 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.3)]'
                : 'text-slate-500 hover:text-slate-300',
            )}
          >
            <Icon name="key" size={11} className="mr-1 inline-block" />
            线索
          </button>
          <button
            type="button"
            onClick={() => { setTab('suspicions'); setSelectedId(null) }}
            className={cx(
              'rounded-md px-2 py-1 text-[11px] font-medium transition',
              tab === 'suspicions'
                ? 'bg-violet-500/15 text-violet-200 shadow-[inset_0_0_0_1px_rgba(139,92,246,0.3)]'
                : 'text-slate-500 hover:text-slate-300',
            )}
          >
            <Icon name="help" size={11} className="mr-1 inline-block" />
            疑点
          </button>
        </div>

        {tab === 'clues' && (
          <>
            <div className="relative mt-2">
              <Icon name="search" size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-600" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索线索文本…"
                className="w-full rounded-md border border-slate-800 bg-slate-950/80 py-1.5 pl-7 pr-2 text-[11px] text-slate-200 outline-none transition placeholder:text-slate-600 focus:border-amber-400/50"
              />
            </div>
            <div className="mt-2 flex gap-1 overflow-x-auto pb-0.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={cx(
                    'shrink-0 rounded-full border px-2 py-0.5 text-[10px] transition',
                    filter === f.id
                      ? 'border-amber-400/50 bg-amber-400/10 text-amber-200'
                      : 'border-slate-800 bg-slate-900/40 text-slate-500 hover:border-slate-700 hover:text-slate-300',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </>
        )}

        {tab === 'suspicions' && (
          <button
            type="button"
            onClick={() => setShowResolved((v) => !v)}
            className="mt-2 inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900/40 px-2 py-1 text-[10px] text-slate-500 transition hover:border-slate-700 hover:text-slate-300"
          >
            <Icon name="check" size={10} />
            {showResolved ? '隐藏已解决' : '显示已解决'}
          </button>
        )}
      </header>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {tab === 'clues' ? (
          filteredClues.length === 0 ? (
            <p className="px-2 py-10 text-center text-xs leading-relaxed text-slate-500">
              {state.clues.length === 0 ? '尚未发现任何线索。调查现场,或向人物提问。' : '没有符合当前筛选条件的线索。'}
            </p>
          ) : (
            <ul className="space-y-1">
              {filteredClues.map((clue) => {
                const links = linkedCount.get(clue.id) ?? 0
                return (
                  <li key={clue.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId((cur) => (cur === clue.id ? null : clue.id))}
                      className={cx(
                        'w-full rounded-lg border px-2.5 py-2 text-left transition',
                        clue.isNew && 'is-new-flash',
                        selectedId === clue.id
                          ? 'border-amber-400/60 bg-amber-400/10'
                          : 'border-slate-800/70 bg-slate-950/50 hover:border-slate-600/80 hover:bg-slate-900/70',
                      )}
                    >
                      <div className="flex items-start gap-2">
                        <span className="mt-0.5 shrink-0 text-[12px]">{CLUE_ICONS[clue.category]}</span>
                        <span className={cx('min-w-0 flex-1 text-[12px] leading-relaxed', clue.isKey ? 'text-amber-100' : 'text-slate-300')}>
                          {clue.text}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 pl-5 text-[9px] text-slate-500">
                        <span className="rounded bg-slate-800/70 px-1 py-0.5">{clue.category}</span>
                        {clue.isKey && (
                          <span className="rounded bg-amber-500/15 px-1 py-0.5 text-amber-300">关键</span>
                        )}
                        {clue.isNew && (
                          <span className="rounded bg-amber-500 px-1 py-0.5 font-bold text-slate-900">新</span>
                        )}
                        {links > 0 && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/10 px-1 py-0.5 text-violet-300">
                            <Icon name="network" size={8} />
                            {links} 关联
                          </span>
                        )}
                      </div>
                    </button>
                  </li>
                )
              })}
            </ul>
          )
        ) : filteredSuspicions.length === 0 ? (
          <p className="px-2 py-10 text-center text-xs leading-relaxed text-slate-500">
            {state.suspicions.length === 0 ? '暂无明确疑点。' : '没有符合当前条件的疑点。'}
          </p>
        ) : (
          <ul className="space-y-1">
            {filteredSuspicions.map((suspicion, index) => (
              <li
                key={suspicion.id}
                className={cx(
                  'rounded-lg border px-2.5 py-2 text-[12px] leading-relaxed',
                  suspicion.isNew && !suspicion.resolved && 'is-new-flash',
                  suspicion.resolved
                    ? 'border-slate-800/50 bg-slate-950/30 text-slate-600 line-through'
                    : 'border-violet-500/20 bg-violet-500/5 text-slate-300',
                )}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0 text-[10px] font-bold tabular-nums text-slate-600">{index + 1}.</span>
                  <span className="min-w-0 flex-1">{suspicion.text}</span>
                </div>
                <div className="mt-1 flex items-center gap-1 pl-4 text-[9px]">
                  {suspicion.resolved ? (
                    <span className="inline-flex items-center gap-0.5 text-green-500">
                      <Icon name="check" size={9} />
                      已解决
                    </span>
                  ) : (
                    <span className="text-violet-400/80">待查</span>
                  )}
                  {suspicion.isNew && !suspicion.resolved && (
                    <span className="rounded bg-amber-500 px-1 font-bold text-slate-900">新</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selectedClue && (
        <div className="max-h-56 shrink-0 overflow-y-auto border-t border-amber-500/20 bg-slate-950/85 px-3 py-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold tracking-[0.12em] text-amber-200">
              <Icon name="search" size={11} />
              线索详情
            </span>
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="rounded px-1 text-[10px] text-slate-500 transition hover:text-slate-300"
              title="关闭详情"
            >
              ✕
            </button>
          </div>
          <p className="text-[12px] leading-relaxed text-slate-200">{selectedClue.text}</p>
          <div className="mt-1.5 flex flex-wrap gap-1 text-[9px] text-slate-500">
            <span>{selectedClue.category}</span>
            {selectedClue.isKey && <span className="text-amber-400">关键线索</span>}
          </div>
          {selectedLinks.length > 0 && (
            <ul className="mt-2 space-y-1">
              {selectedLinks.map((link, i) => {
                const otherId = link.fromId === selectedClue.id ? link.toId : link.fromId
                const other = state.clues.find((c) => c.id === otherId)
                if (!other) return null
                return (
                  <li key={i} className="rounded border border-slate-800/70 bg-slate-900/50 px-2 py-1 text-[10px] leading-relaxed">
                    <span className="text-violet-300">{RELATION_LABEL[link.relation] ?? link.relation}</span>
                    <span className="mx-1 text-slate-600">·</span>
                    <span className="text-slate-400">{other.text}</span>
                    {link.note && <span className="mt-0.5 block italic text-slate-500">({link.note})</span>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
