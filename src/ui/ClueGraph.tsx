/**
 * 线索关系图 —— 由引擎的线索/关系结构化数据自动渲染
 * 布局:环形(节点=线索,边=关系),下方附关系列表与图例。
 * 彻底解决原纯文本方案的「线索关系不清晰混乱」问题:图形由代码生成,永不乱。
 */

import { useMemo, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS, type Clue, type ClueLink, type LinkRelation } from '../engine/types'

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
  const [highlight, setHighlight] = useState<string | null>(null)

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

  /** 某线索参与的所有关系(用于高亮) */
  const relatedOf = (id: string) =>
    links.filter((l) => l.fromId === id || l.toId === id).map((l) => l.fromId === id ? l.toId : l.fromId)

  const connectedIds = new Set(links.flatMap((l) => [l.fromId, l.toId]))

  return (
    <div className="space-y-4">
      {/* SVG 关系图 */}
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
          const active = highlight === null || highlight === l.fromId || highlight === l.toId
          return (
            <g key={i} opacity={active ? 1 : 0.15} className="transition-opacity">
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
          const dimmed = highlight !== null && !relatedOf(c.id).includes(c.id) && highlight !== c.id
          return (
            <g
              key={c.id}
              transform={`translate(${p.x},${p.y})`}
              opacity={dimmed ? 0.2 : 1}
              className="cursor-pointer transition-opacity"
              onMouseEnter={() => setHighlight(c.id)}
              onMouseLeave={() => setHighlight(null)}
            >
              <circle
                r={NODE_R}
                className={c.isKey ? 'fill-amber-500/20' : 'fill-slate-800'}
                stroke={c.isKey ? '#f59e0b' : connectedIds.has(c.id) ? '#8b5cf6' : '#475569'}
                strokeWidth={1.5}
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

      {/* 关系列表(按线索分组) */}
      {links.length > 0 && (
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-sm">
          {clues.map((c) => {
            const out = links.filter((l) => l.fromId === c.id)
            if (out.length === 0) return null
            return (
              <div key={c.id}>
                <div className="text-slate-300">
                  {CLUE_ICONS[c.category]} {c.text}
                </div>
                <ul className="mt-0.5 space-y-0.5 pl-4">
                  {out.map((l, i) => {
                    const target = byId.get(l.toId)
                    if (!target) return null
                    return (
                      <li key={i} className="text-slate-500">
                        <span className="text-violet-400">{l.relation}</span> {target.text}
                        {l.note && <span className="italic text-slate-600"> ({l.note})</span>}
                      </li>
                    )
                  })}
                </ul>
              </div>
            )
          })}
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
        <span className="ml-2">(悬停节点可聚焦其关系)</span>
      </div>
    </div>
  )
}
