/**
 * 线索关系图 —— 由引擎的线索/关系结构化数据自动渲染
 * 环形图:节点=线索(图标),边=关系(符号标注中点)。
 * 交互:悬停高亮关联;点击节点聚焦——右侧详情只显示该线索的关系,
 * 成对关系合并显示,消除「按线索分组列表」的重复冗余。
 */

import { useMemo, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS, type LinkRelation } from '../engine/types'

/** 关系符号含义(图例) */
const RELATION_MEANING: Record<LinkRelation, string> = {
  '→': '指向 / 导致',
  '←': '来源于',
  '↔': '关联',
  '✓': '支持 / 印证',
  '⊗': '矛盾',
  '@': '位于 / 发现于',
  '🗣️': '提及',
  '❓': '可能 / 疑问',
}

/** 环形布局参数 */
const SIZE = 340
const CX = SIZE / 2
const CY = SIZE / 2
const R = 125
const NODE_R = 19

export function ClueGraph() {
  const state = useGameStore(selectState)
  /** 当前聚焦的线索 id(点击节点;再次点击取消) */
  const [selected, setSelected] = useState<string | null>(null)

  const clues = state.clues
  const links = state.clueLinks

  const byId = useMemo(() => new Map(clues.map((c) => [c.id, c])), [clues])

  // 只有一条线索时展示简单提示
  if (clues.length < 1) {
    return <p className="py-6 text-center text-sm text-slate-600">尚未发现线索,关系图空空如也</p>
  }

  /** 节点 i 的位置(环形均匀分布,起点 12 点方向) */
  const pos = (i: number) => {
    const a = (i / clues.length) * 2 * Math.PI - Math.PI / 2
    return { x: CX + R * Math.cos(a), y: CY + R * Math.sin(a) }
  }

  /** 某线索参与的所有关系(悬停高亮用) */
  const relatedOf = (id: string) =>
    links.filter((l) => l.fromId === id || l.toId === id).map((l) => (l.fromId === id ? l.toId : l.fromId))

  /** 某线索的成对关系(双向合并,消除重复) */
  const pairsOf = (id: string) => {
    const seen = new Set<string>()
    const pairs: Array<{ other: string; rel: string; note?: string }> = []
    for (const l of links) {
      if (l.fromId !== id && l.toId !== id) continue
      const other = l.fromId === id ? l.toId : l.fromId
      if (seen.has(other)) continue
      seen.add(other)
      pairs.push({ other, rel: l.relation, note: l.note })
    }
    return pairs
  }

  const connectedIds = new Set(links.flatMap((l) => [l.fromId, l.toId]))
  const selectedClue = selected ? byId.get(selected) : null
  const selectedPairs = selected ? pairsOf(selected) : []

  return (
    <div className="space-y-3">
      {/* SVG 环形关系图 */}
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="mx-auto w-full max-w-sm">
        {/* 连线 */}
        {links.map((l, i) => {
          const a = clues.findIndex((c) => c.id === l.fromId)
          const b = clues.findIndex((c) => c.id === l.toId)
          if (a < 0 || b < 0) return null
          const p1 = pos(a)
          const p2 = pos(b)
          const mx = (p1.x + p2.x) / 2
          const my = (p1.y + p2.y) / 2
          const active = selected === null || selected === l.fromId || selected === l.toId
          return (
            <g key={i} opacity={active ? 1 : 0.12} className="transition-opacity">
              <line
                x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y}
                stroke={l.relation === '⊗' ? '#f87171' : '#64748b'}
                strokeWidth={1.5}
                strokeDasharray={l.relation === '❓' ? '4 3' : undefined}
              />
              {/* 关系中点:关系符号 */}
              <g transform={`translate(${mx},${my})`}>
                <rect x={-11} y={-10} width={22} height={20} rx={6} className="fill-slate-800" stroke="#475569" strokeWidth={1} />
                <text textAnchor="middle" dy="4" fontSize={12} fill="#cbd5e1">
                  {l.relation}
                </text>
              </g>
            </g>
          )
        })}
        {/* 节点 */}
        {clues.map((c, i) => {
          const p = pos(i)
          const isSelected = selected === c.id
          const dimmed = selected !== null && !isSelected && !relatedOf(c.id).includes(c.id)
          return (
            <g
              key={c.id}
              transform={`translate(${p.x},${p.y})`}
              opacity={dimmed ? 0.2 : 1}
              className="cursor-pointer transition-opacity"
              onMouseEnter={() => setSelected((cur) => cur ?? c.id)}
              onMouseLeave={() => setSelected((cur) => cur)}
              onClick={() => setSelected(isSelected ? null : c.id)}
            >
              <circle
                r={isSelected ? NODE_R + 3 : NODE_R}
                className={c.isKey ? 'fill-amber-500/20' : 'fill-slate-800'}
                stroke={isSelected ? '#f59e0b' : c.isKey ? '#f59e0b' : connectedIds.has(c.id) ? '#8b5cf6' : '#475569'}
                strokeWidth={isSelected ? 2 : 1.5}
              />
              <text textAnchor="middle" dy="5" fontSize={16}>
                {CLUE_ICONS[c.category]}
              </text>
              <title>
                {c.text}
                {c.isKey ? ' (关键线索)' : ''}
              </title>
            </g>
          )
        })}
      </svg>

      {/* 聚焦线索的关系详情(点击节点;成对合并,不重复) */}
      {selectedClue && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
          <div className={`font-semibold ${selectedClue.isKey ? 'text-amber-200' : 'text-slate-300'}`}>
            {CLUE_ICONS[selectedClue.category]} {selectedClue.text}
            {selectedClue.isKey && <span className="ml-1 text-[9px] text-amber-500">关键</span>}
          </div>
          {selectedPairs.length === 0 ? (
            <p className="mt-1 text-slate-600">此线索暂无关联关系</p>
          ) : (
            <ul className="mt-1 space-y-0.5 pl-1">
              {selectedPairs.map((p, i) => {
                const other = byId.get(p.other)
                if (!other) return null
                return (
                  <li key={i} className="text-slate-500">
                    <span className="text-violet-400">{p.rel}</span>{' '}
                    {CLUE_ICONS[other.category]} {other.text}
                    {p.note && <span className="italic text-slate-600"> ({p.note})</span>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* 图例:仅展示实际使用的符号 */}
      <div className="text-xs text-slate-500">
        <span className="mr-2 text-slate-400">图例:</span>
        {[...new Set(links.map((l) => l.relation))].map((r) => (
          <span key={r} className="mr-3">
            {r} {RELATION_MEANING[r]}
          </span>
        ))}
        <span className="ml-2">(点击节点查看其关系)</span>
      </div>
    </div>
  )
}
