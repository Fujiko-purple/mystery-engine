import type { ToolDef } from '../tool-def'
import type { ClueCategory, LinkRelation } from '../types'
import { add_clue } from './add-clue'
import { add_suspicion } from './add-suspicion'
import { add_link } from './add-link'
import { set_options } from './set-options'
import { resolve_suspicion } from './resolve-suspicion'
import { add_negative_impact } from './add-negative-impact'
import { award_ap } from './award-ap'
import { set_scene } from './set-scene'
import { add_scene_image } from './add-scene-image'

/** 从快照编号或新线索 ref 解析成 clue id */
function resolveClueId(state: { clues: Array<{ id: string }> }, ref: unknown, refs: Map<string, string>): string | null {
  const key = String(ref ?? '').trim()
  if (!key) return null
  if (refs.has(key)) return refs.get(key) ?? null
  // 只有 [N] 形式才按快照编号解析;裸数字可能是新线索的临时 ref
  const bracketed = key.match(/^\[(\d+)\]$/)
  if (bracketed) {
    const n = Number(bracketed[1])
    if (Number.isInteger(n) && n >= 1 && state.clues[n - 1]) return state.clues[n - 1].id
  }
  return state.clues.find((c) => c.id === key)?.id ?? null
}

/**
 * 单次回合提交:正文 + 选项 + 线索/疑点/关系 + 副作用,一次调用原子应用。
 * 旧工具仍保留兼容;提示词优先引导 submit_turn。
 */
export const submit_turn: ToolDef = {
  name: 'submit_turn',
  description:
    '【单次回合提交】优先使用:一次提交本回合完整正文、1-4 个选项、以及所有新线索/疑点/关系/AP/负面/场景变化。引擎校验后原子应用;提交后本回合不再请求模型。正文放 body;选项放 options;不要再用 add_clue/set_options 等分散提交。',
  parameters: {
    type: 'object',
    properties: {
      body: { type: 'string', description: '本回合完整正文(玩家唯一看到的叙事)' },
      options: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            cost: { type: 'number', enum: [0, 1], default: 1 },
          },
          required: ['text'],
        },
      },
      clues: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            category: { type: 'string', enum: ['物证', '证言', '时间线', '技术数据', '推理', '关键发现'] },
            text: { type: 'string' },
            isKey: { type: 'boolean', default: false },
            ref: { type: 'string', description: '可选临时引用名,供 links 使用' },
          },
          required: ['category', 'text'],
        },
      },
      suspicions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            text: { type: 'string' },
            ref: { type: 'string', description: '可选临时引用名' },
          },
          required: ['text'],
        },
      },
      links: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            fromRef: { type: 'string', description: '快照编号 [N] 或新线索 ref' },
            toRef: { type: 'string', description: '快照编号 [N] 或新线索 ref' },
            relation: { type: 'string', enum: ['→', '←', '↔', '✓', '⊗', '@', '🗣️', '❓'] },
            note: { type: 'string' },
          },
          required: ['fromRef', 'toRef', 'relation'],
        },
      },
      resolvedSuspicions: { type: 'array', items: { type: 'number' }, description: '已解决的疑点编号 [N]' },
      negativeImpact: { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] },
      awardAp: { type: 'object', properties: { amount: { type: 'number' }, reason: { type: 'string' } }, required: ['reason'] },
      scene: { type: 'object', properties: { name: { type: 'string' }, desc: { type: 'string' } }, required: ['name', 'desc'] },
      sceneImage: { type: 'string', description: '可选的场景画面描述' },
    },
    required: ['body', 'options'],
  },
  singleton: true,
  isOptionsTool: true,
  executor(state, args) {
    if (!String(args.body ?? '').trim()) return { state, result: { ok: false, error: 'submit_turn.body 不能为空' } }
    let next = state
    const refs = new Map<string, string>()

    const clues = Array.isArray(args.clues) ? (args.clues as Array<Record<string, unknown>>) : []
    if (clues.length > (add_clue.limit ?? 3)) return { state, result: { ok: false, error: 'submit_turn.clues 超过单回合上限 ' + (add_clue.limit ?? 3) } }
    for (const [i, c] of clues.entries()) {
      const r = add_clue.executor(next, {
        category: c.category as ClueCategory,
        text: c.text,
        isKey: c.isKey,
      })
      if (!r.result.ok) return r
      next = r.state
      const ref = String(c.ref ?? '').trim() || 'c' + (i + 1)
      const created = next.clues[next.clues.length - 1]
      if (created) refs.set(ref, created.id)
    }

    const suspicions = Array.isArray(args.suspicions) ? (args.suspicions as Array<Record<string, unknown>>) : []
    if (suspicions.length > (add_suspicion.limit ?? 2)) return { state, result: { ok: false, error: 'submit_turn.suspicions 超过单回合上限 ' + (add_suspicion.limit ?? 2) } }
    for (const [i, s] of suspicions.entries()) {
      const r = add_suspicion.executor(next, { text: s.text })
      if (!r.result.ok) return r
      next = r.state
      const ref = String(s.ref ?? '').trim() || 's' + (i + 1)
      const created = next.suspicions[next.suspicions.length - 1]
      if (created) refs.set(ref, created.id)
    }

    const links = Array.isArray(args.links) ? (args.links as Array<Record<string, unknown>>) : []
    if (links.length > (add_link.limit ?? 4)) return { state, result: { ok: false, error: 'submit_turn.links 超过单回合上限 ' + (add_link.limit ?? 4) } }
    for (const l of links) {
      const fromId = resolveClueId(next, l.fromRef, refs)
      const toId = resolveClueId(next, l.toRef, refs)
      if (!fromId || !toId) return { state, result: { ok: false, error: 'submit_turn.links 引用了不存在的线索' } }
      const relation = String(l.relation ?? '→') as LinkRelation
      if (!next.clueLinks.some((x) => x.fromId === fromId && x.toId === toId && x.relation === relation)) {
        next = {
          ...next,
          clueLinks: [...next.clueLinks, { fromId, toId, relation, note: l.note ? String(l.note) : undefined, isNew: true }],
        }
      }
    }

    const resolved = Array.isArray(args.resolvedSuspicions) ? (args.resolvedSuspicions as unknown[]) : []
    if (resolved.length > (resolve_suspicion.limit ?? 2)) return { state, result: { ok: false, error: 'submit_turn.resolvedSuspicions 超过单回合上限 ' + (resolve_suspicion.limit ?? 2) } }
    for (const n of resolved) {
      const r = resolve_suspicion.executor(next, { index: Number(n) })
      if (!r.result.ok) return r
      next = r.state
    }

    if (args.negativeImpact) {
      const r = add_negative_impact.executor(next, { reason: (args.negativeImpact as Record<string, unknown>).reason })
      if (!r.result.ok) return r
      next = r.state
    }
    if (args.awardAp) {
      const r = award_ap.executor(next, args.awardAp as Record<string, unknown>)
      if (!r.result.ok) return r
      next = r.state
    }
    if (args.scene) {
      const r = set_scene.executor(next, args.scene as Record<string, unknown>)
      if (!r.result.ok) return r
      next = r.state
    }
    if (args.sceneImage) {
      const r = add_scene_image.executor(next, { scene_prompt: args.sceneImage })
      if (!r.result.ok) return r
      next = r.state
    }

    const r = set_options.executor(next, { options: args.options })
    if (!r.result.ok) return r
    next = r.state

    return { state: next, result: { ok: true, feedback: '本回合已原子提交。' } }
  },
}
