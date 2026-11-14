/**
 * 线索关系图（Graph Artist 产物渲染）
 * - 只用程序布局 + SVG 边，不让叙事模型直接画 UI；
 * - 图是调查板，不改游戏状态；
 * - 生成失败回退到程序 fallback。
 */

import { useEffect, useMemo, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS } from '../engine/types'
import { generateClueGraph, fallbackClueGraph, type ClueGraph } from '../governance/clue-graph'
import { Icon } from './Icon'

const REL_COLOR: Record<string, string> = {
  '✓': 'rgb(74 222 128)',
  '⊗': 'rgb(248 113 113)',
  '→': 'rgb(167 139 250)',
  '←': 'rgb(167 139 250)',
  '↔': 'rgb(125 211 252)',
  '@': 'rgb(148 163 184)',
  '🗣️': 'rgb(148 163 184)',
  '❓': 'rgb(251 191 36)',
}

export function ClueGraphPanel() {
  const state = useGameStore(selectState)
  const [graph, setGraph] = useState<ClueGraph | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    setGraph(fallbackClueGraph(state.clues, state.clueLinks))
  }, [state.clues, state.clueLinks])

  const positions = useMemo(() => {
    if (!graph) return new Map<string, { x: number; y: number }>()
    const groups = graph.suggestedLayout.clusters.length ? graph.suggestedLayout.clusters : [...new Set(graph.nodes.map((n) => n.group))]
    const map = new Map<string, { x: number; y: number }>()
    groups.forEach((g, gi) => {
      const nodes = graph.nodes.filter((n) => n.group === g)
      nodes.forEach((n, ni) => map.set(n.id, { x: 40 + gi * 250, y: 40 + ni * 92 }))
    })
    graph.nodes.filter((n) => !map.has(n.id)).forEach((n, ni) => map.set(n.id, { x: 40, y: 40 + ni * 92 }))
    return map
  }, [graph])

  const selectedNode = graph?.nodes.find((n) => n.id === selected)

  async function refresh() {
    if (!state.clues.length) return
    setLoading(true)
    setError('')
    try {
      const next = await generateClueGraph(state.clues, state.clueLinks, state.caseName || state.sceneName)
      setGraph(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  if (!state.clues.length) return <p className="py-8 text-center text-sm text-slate-400">尚未发现线索</p>

  const width = Math.max(620, (graph?.suggestedLayout.clusters.length || 3) * 250)
  const height = Math.max(320, (graph?.nodes.length || 1) * 92 + 60)

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-500">
          {graph?.nodes.length ?? 0} 个节点 · {graph?.edges.length ?? 0} 条关系
        </div>
        <button
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded-md border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-[11px] text-violet-200 hover:bg-violet-500/20 disabled:opacity-50"
        >
          <Icon name="sparkles" size={12} />
          {loading ? 'Graph Artist 生成中…' : 'AI 重排关系图'}
        </button>
      </div>
      {error && <div className="rounded border border-red-500/30 bg-red-500/10 px-2 py-1 text-[10px] text-red-300">{error}</div>}
      <div className="relative overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
        <svg width={width} height={height} className="min-w-full">
          <defs>
            <marker id="graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="rgb(100 116 139)" />
            </marker>
          </defs>
          {graph?.edges.map((e, i) => {
            const a = positions.get(e.from)
            const b = positions.get(e.to)
            if (!a || !b) return null
            const mx = (a.x + b.x) / 2
            const my = (a.y + b.y) / 2 - 22
            return (
              <g key={i}>
                <path d={'M' + (a.x + 130) + ' ' + (a.y + 26) + ' Q' + mx + ' ' + my + ' ' + (b.x - 4) + ' ' + (b.y + 26)} fill="none" stroke={REL_COLOR[e.relation] ?? 'rgb(100 116 139)'} strokeWidth="1.4" markerEnd="url(#graph-arrow)" opacity={0.75} />
                <text x={mx} y={my - 3} textAnchor="middle" fill={REL_COLOR[e.relation] ?? 'rgb(148 163 184)'} fontSize="9">{e.label || e.relation}</text>
              </g>
            )
          })}
        </svg>
        {graph?.nodes.map((n) => {
          const pos = positions.get(n.id)
          if (!pos) return null
          const clue = state.clues.find((c) => c.id === n.id)
          return (
            <button
              key={n.id}
              onClick={() => setSelected(n.id)}
              className={'absolute w-[220px] rounded-lg border px-2.5 py-2 text-left transition ' + (selected === n.id ? 'border-violet-400 bg-violet-500/15' : 'border-slate-700/80 bg-slate-900/90 hover:border-slate-500')}
              style={{ left: pos.x, top: pos.y }}
            >
              <div className="flex items-center gap-1 text-[10px] text-slate-500">
                <span>{clue ? CLUE_ICONS[clue.category] : '•'}</span>
                <span className="truncate">{n.category}</span>
                {n.importance >= 0.8 && <span className="ml-auto rounded bg-amber-500/15 px-1 text-[9px] text-amber-300">关键</span>}
              </div>
              <div className="mt-1 line-clamp-2 text-[11px] font-medium leading-snug text-slate-200">{n.label}</div>
            </button>
          )
        })}
      </div>
      {selectedNode && (
        <div className="rounded-lg border border-violet-500/30 bg-violet-500/5 p-2 text-[11px] leading-relaxed text-slate-300">
          <div className="mb-1 flex items-center gap-1 text-violet-200"><Icon name="search" size={12} />{selectedNode.label}</div>
          <div className="text-slate-400">{state.clues.find((c) => c.id === selectedNode.id)?.text}</div>
        </div>
      )}
      <p className="text-[10px] text-slate-600">Graph Artist 只读取已发现线索，不进入叙事提示词；生成失败时使用程序 fallback 布局。</p>
    </div>
  )
}
