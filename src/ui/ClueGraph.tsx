/**
 * 线索关系索引(替代原环形图)
 * 设计依据:成熟推理游戏(Obra Dinn/逆转裁判)的线索系统都是「完整文本 + 索引」,
 * 环形图(节点=图标、线=符号)是伪推理结构——信息不全、逻辑不明。
 * 本视图:
 * - 按关系类型分组(支持/矛盾/指向…),每条以完整文本呈现「线索A 关系 线索B」
 * - 成对关系合并(双向去重)
 * - 「未关联线索」分组:孤立的线索 = 还没找到联系的断链 = 调查方向提示
 */

import { useMemo } from 'react'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS, type LinkRelation } from '../engine/types'

/** 关系类型 → 分组(中文标签 + 颜色) */
const RELATION_GROUPS: Array<{ rels: LinkRelation[]; label: string; color: string }> = [
  { rels: ['✓'], label: '支持 / 印证', color: 'text-green-400' },
  { rels: ['⊗'], label: '矛盾', color: 'text-red-400' },
  { rels: ['→'], label: '指向 / 导致', color: 'text-violet-400' },
  { rels: ['←'], label: '来源于', color: 'text-violet-400' },
  { rels: ['↔'], label: '关联', color: 'text-sky-400' },
  { rels: ['@'], label: '位于 / 发现于', color: 'text-slate-400' },
  { rels: ['🗣️'], label: '提及', color: 'text-slate-400' },
  { rels: ['❓'], label: '可能 / 疑问', color: 'text-amber-400' },
]

export function ClueGraph() {
  const state = useGameStore(selectState)
  const clues = state.clues
  const links = state.clueLinks

  const byId = useMemo(() => new Map(clues.map((c) => [c.id, c])), [clues])

  if (clues.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400">尚未发现线索</p>
  }
  // 无关联时也继续渲染:未关联线索(断链提示)始终显示——它是调查方向,
  // 不能等第一次 add_link 才出现(实测无关联时提前返回,前面几回合断链提示消失)

  /** 已建立关联的线索 id 集合 */
  const connectedIds = new Set(links.flatMap((l) => [l.fromId, l.toId]))
  /** 未关联线索(孤立断链 = 调查方向提示) */
  const isolated = clues.filter((c) => !connectedIds.has(c.id))

  return (
    <div className="space-y-3">
      {/* 按关系类型分组的关系清单 */}
      {RELATION_GROUPS.map((g) => {
        // 收集该组关系(成对去重后)
        const rows: Array<{ from: string; rel: LinkRelation; to: string; note?: string; isNew?: boolean }> = []
        const seen = new Set<string>()
        for (const l of links) {
          if (!g.rels.includes(l.relation)) continue
          const a = byId.get(l.fromId)
          const b = byId.get(l.toId)
          if (!a || !b) continue
          const key = [l.fromId, l.toId].sort().join('|')
          if (seen.has(key)) continue
          seen.add(key)
          rows.push({ from: a.text, rel: l.relation, to: b.text, note: l.note, isNew: l.isNew })
        }
        if (rows.length === 0) return null
        return (
          <section key={g.label}>
            <div className={`mb-1 text-[11px] font-semibold ${g.color}`}>
              {g.label} ({rows.length})
            </div>
            <ul className="space-y-1">
              {rows.map((r, i) => (
                <li
                  key={i}
                  className={`rounded border px-2 py-1.5 text-[11px] leading-relaxed transition-transform duration-150 hover:z-10 hover:scale-[1.04] ${
                    r.isNew
                      ? 'is-new-flash border-amber-500/60 bg-amber-500/10 text-amber-100'
                      : 'border-slate-800/70 bg-slate-950/40 text-slate-300 hover:border-amber-400/40'
                  }`}
                >
                  {r.isNew && (
                    <span className="mr-1 rounded-sm bg-amber-500 px-1 text-[9px] font-bold leading-4 text-slate-900">
                      新
                    </span>
                  )}
                  <span className={r.isNew ? 'text-amber-100/80' : 'text-slate-400'}>{r.from}</span>
                  <span className={`mx-1.5 ${g.color}`}>{r.rel}</span>
                  <span className={r.isNew ? 'text-amber-50' : 'text-slate-200'}>{r.to}</span>
                  {r.note && <span className="block pl-1 text-[11px] italic text-slate-400">({r.note})</span>}
                </li>
              ))}
            </ul>
          </section>
        )
      })}

      {/* 未关联线索:孤立断链 = 调查方向 */}
      {isolated.length > 0 && (
        <section>
          <div className="mb-1 text-[11px] font-semibold text-amber-500">
            未关联线索 ({isolated.length}) —— 还没找到联系的断链
          </div>
          <ul className="space-y-1">
            {isolated.map((c) => (
              <li key={c.id} className="rounded border border-slate-800/70 bg-slate-950/40 px-2 py-1.5 text-[11px] leading-relaxed text-slate-400 transition-transform duration-150 hover:z-10 hover:scale-[1.04] hover:border-amber-400/40 hover:text-slate-200">
                {CLUE_ICONS[c.category]} {c.text}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 提示 */}
      {isolated.length > 0 && (
        <p className="text-[11px] text-slate-400">断链线索往往指向尚未展开的调查方向——试着围绕它们采取行动。</p>
      )}
    </div>
  )
}
