/**
 * 线索关系图 Graph Artist
 * 独立于叙事上下文的一次 LLM 调用:只接收已发现线索 + 已有关系,
 * 输出严格 JSON(nodes/edges),不写正文、不改游戏状态。
 */

import { chatCompletion } from '../engine/llm'
import type { Clue, ClueLink, LinkRelation } from '../engine/types'
import { loadPrompt } from '../engine/prompt-loader'

export const CLUE_GRAPH_PROMPT = '你是推理游戏的线索关系图设计师,只输出 JSON,不写解释、不写正文。\n任务:把输入的线索组织成一张可读的关系图,帮助玩家看出证据链、矛盾和断链。\n规则:\n1. 只能使用输入 clues 中出现的 id;严禁编造新线索、新人物、新事件。\n2. edges.from/to 必须是输入中存在的 clue id;relation 只能是 → ← ↔ ✓ ⊗ @ 🗣️ ❓ 之一。\n3. 每条边必须有 label(4-8 个中文字)和 confidence(0-1);没有把握就省略,不要硬连。\n4. 孤立线索保留为节点,不要强行连接;它们本身就是调查方向。\n5. 节点 label 用 8-18 个中文字概括,不要直接复制整段线索。\n6. 输出结构:\n{\n  "version": 1,\n  "nodes": [{ "id": "c1", "label": "透镜上的折痕", "category": "物证", "importance": 0.9, "group": "现场" }],\n  "edges": [{ "from": "c1", "to": "c2", "relation": "⊗", "label": "证词矛盾", "confidence": 0.86 }],\n  "suggestedLayout": { "direction": "LR", "clusters": ["现场", "人物", "时间线"] }\n}\n只输出这个 JSON。'

export interface ClueGraphNode {
  id: string
  label: string
  category: string
  importance: number
  group: string
}

export interface ClueGraphEdge {
  from: string
  to: string
  relation: LinkRelation
  label: string
  confidence: number
}

export interface ClueGraph {
  version: 1
  nodes: ClueGraphNode[]
  edges: ClueGraphEdge[]
  suggestedLayout: { direction: 'LR' | 'TB'; clusters: string[] }
}

const RELATIONS: LinkRelation[] = ['→', '←', '↔', '✓', '⊗', '@', '🗣️', '❓']

export function fallbackClueGraph(clues: Clue[], links: ClueLink[]): ClueGraph {
  return {
    version: 1,
    nodes: clues.map((c) => ({
      id: c.id,
      label: c.text.length > 22 ? c.text.slice(0, 22) + '…' : c.text,
      category: c.category,
      importance: c.isKey ? 0.9 : 0.5,
      group: c.category === '证言' ? '人物' : c.category === '时间线' ? '时间线' : '现场',
    })),
    edges: links
      .filter((l) => clues.some((c) => c.id === l.fromId) && clues.some((c) => c.id === l.toId))
      .map((l) => ({ from: l.fromId, to: l.toId, relation: l.relation, label: l.relation, confidence: 0.7 })),
    suggestedLayout: { direction: 'LR', clusters: ['现场', '人物', '时间线'] },
  }
}

/** 从模型输出提取并校验 JSON;无效返回 null(调用方回退 fallback) */
export function parseClueGraph(raw: string, clues: Clue[]): ClueGraph | null {
  try {
    const text = raw.trim().replace(/^~~~(?:json)?/i, '').replace(/~~~$/i, '').trim()
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    const parsed = JSON.parse(text.slice(start, end + 1)) as {
      nodes?: Array<Record<string, unknown>>
      edges?: Array<Record<string, unknown>>
      suggestedLayout?: { direction?: string; clusters?: unknown[] }
    }
    const ids = new Set(clues.map((c) => c.id))
    const nodes: ClueGraphNode[] = (Array.isArray(parsed.nodes) ? parsed.nodes : [])
      .filter((n) => n && ids.has(String(n.id)))
      .map((n) => ({
        id: String(n.id),
        label: String(n.label || '').slice(0, 40),
        category: String(n.category || '线索'),
        importance: Math.max(0, Math.min(1, Number(n.importance) || 0.5)),
        group: String(n.group || '其他'),
      }))
    const edges: ClueGraphEdge[] = (Array.isArray(parsed.edges) ? parsed.edges : [])
      .filter((e) => e && ids.has(String(e.from)) && ids.has(String(e.to)) && RELATIONS.includes(e.relation as LinkRelation))
      .map((e) => ({
        from: String(e.from),
        to: String(e.to),
        relation: e.relation as LinkRelation,
        label: String(e.label || e.relation).slice(0, 20),
        confidence: Math.max(0, Math.min(1, Number(e.confidence) || 0.7)),
      }))
    if (!nodes.length) return null
    return {
      version: 1,
      nodes,
      edges,
      suggestedLayout: {
        direction: parsed.suggestedLayout?.direction === 'TB' ? 'TB' : 'LR',
        clusters: Array.isArray(parsed.suggestedLayout?.clusters) ? parsed.suggestedLayout.clusters.map(String).slice(0, 6) : [],
      },
    }
  } catch {
    return null
  }
}

/** 独立上下文调用:只给已发现线索 + 已有关系,不给完整剧情/提示词历史 */
export async function generateClueGraph(clues: Clue[], links: ClueLink[], caseName: string): Promise<ClueGraph> {
  const prompt = await loadPrompt('clue-graph', CLUE_GRAPH_PROMPT)
  const input = {
    caseName,
    clues: clues.map((c) => ({ id: c.id, text: c.text, category: c.category, isKey: c.isKey })),
    existingLinks: links.map((l) => ({ from: l.fromId, to: l.toId, relation: l.relation, note: l.note })),
  }
  const result = await chatCompletion(
    [
      { role: 'system', content: prompt },
      { role: 'user', content: JSON.stringify(input) },
    ],
    [],
    { stage: 'clue_graph', promptId: 'clue-graph', temperature: 0.2, maxTokens: 3000 },
  )
  return parseClueGraph(result.content ?? '', clues) ?? fallbackClueGraph(clues, links)
}
