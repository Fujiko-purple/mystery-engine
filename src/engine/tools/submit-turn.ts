import type { ToolDef } from '../tool-def'
import type { ClueCategory, GameState, LinkRelation } from '../types'
import { add_clue } from './add-clue'
import { add_suspicion } from './add-suspicion'
import { add_link } from './add-link'
import { set_options } from './set-options'
import { resolve_suspicion } from './resolve-suspicion'
import { add_negative_impact } from './add-negative-impact'
import { award_ap } from './award-ap'
import { set_scene } from './set-scene'
import { add_scene_image } from './add-scene-image'
import { createEvidenceRegistryForState, syncEvidenceDiscovery } from '../evidence'
import { buildEvidenceUnlockContext } from '../../domain/evidence-registry'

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

interface BuildResult {
  ok: boolean
  state?: GameState
  error?: string
  /** 同一 turnId 已成功提交过:幂等返回,不重复应用 */
  alreadySubmitted?: boolean
}

/**
 * 两阶段构建:全部校验/构建都在 draft 上进行,失败返回原始 state(不提交任何字段)。
 * 真正的「提交」是 executor 把 draft 返回给 applyTool —— 失败路径绝不携带半成品状态。
 */
function buildSubmitTurn(state: GameState, args: Record<string, unknown>): BuildResult {
  const fail = (error: string): BuildResult => ({ ok: false, error })
  if (!String(args.body ?? '').trim()) return fail('submit_turn.body 不能为空')

  // 幂等:同一 turn 重复 submit(模型重复调用/网络重试)直接返回,不重复线索/AP/结局
  if (state.turnId && state.lastSubmitTurnId === state.turnId) {
    return { ok: true, state, alreadySubmitted: true }
  }

  let next = state
  const refs = new Map<string, string>()

  const clues = Array.isArray(args.clues) ? (args.clues as Array<Record<string, unknown>>) : []
  if (clues.length > (add_clue.limit ?? 3)) return fail('submit_turn.clues 超过单回合上限 ' + (add_clue.limit ?? 3))
  for (const [i, c] of clues.entries()) {
    const r = add_clue.executor(next, {
      category: c.category as ClueCategory,
      text: c.text,
      isKey: c.isKey,
    })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
    const ref = String(c.ref ?? '').trim() || 'c' + (i + 1)
    const created = next.clues[next.clues.length - 1]
    if (created) {
      refs.set(ref, created.id)
      const evidenceRef = String(c.evidenceRef ?? '').trim()
      if (evidenceRef) next = { ...next, clues: next.clues.map((item) => item.id === created.id ? { ...item, evidenceId: evidenceRef } : item) }
    }
  }

  const registry = createEvidenceRegistryForState(next)
  const unlocked = Array.isArray(args.unlockedEvidenceIds) ? (args.unlockedEvidenceIds as unknown[]).map((id) => String(id ?? '').trim()).filter(Boolean) : []
  for (const evidenceId of unlocked) {
    const def = registry.get(evidenceId)
    if (!def) return fail('unlockedEvidenceIds 包含不存在的核心证据: ' + evidenceId)
    if (next.clues.some((c) => c.evidenceId === evidenceId)) continue
    const context = buildEvidenceUnlockContext({ clues: next.clues, sceneName: next.sceneName, discoveredEvidenceIds: registry.getDiscoveredIds() })
    if (!registry.canDiscover(evidenceId, context)) return fail('证据尚未满足解锁条件: ' + evidenceId)
    const r = add_clue.executor(next, { category: '关键发现', text: def.description || def.label, isKey: true })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
    const created = next.clues[next.clues.length - 1]
    if (created) next = { ...next, clues: next.clues.map((item) => item.id === created.id ? { ...item, evidenceId } : item) }
  }
  // 证据发现审计:正文已经点名某条可发现证据,却没有写 unlockedEvidenceIds
  // 时直接让模型补登,避免「正文写了、证据清单没进」导致判定永远缺证据。
  const bodyText = String(args.body ?? '').trim()
  if (bodyText) {
    const currentRegistry = createEvidenceRegistryForState(next)
    const currentDiscovered = new Set(currentRegistry.getDiscoveredIds())
    const unlockContext = buildEvidenceUnlockContext({ clues: next.clues, sceneName: next.sceneName, discoveredEvidenceIds: currentRegistry.getDiscoveredIds() })
    const missed = currentRegistry.list().filter((def) => {
      if (currentDiscovered.has(def.id)) return false
      if (next.clues.some((clue) => clue.evidenceId === def.id)) return false
      if (def.label.length < 4 || !bodyText.includes(def.label)) return false
      return currentRegistry.canDiscover(def.id, unlockContext)
    })
    if (missed.length) {
      return fail('正文提到可发现证据「' + missed.map((def) => def.label).join('、') + '」，但没有写入 unlockedEvidenceIds;请补登对应 ID 后重新调用 submit_turn')
    }
  }

  const notes = Array.isArray(args.notes) ? (args.notes as Array<Record<string, unknown>>) : []
  if (notes.length > 5) return fail('notes 最多 5 条')
  for (const note of notes) {
    const text = String(note.text ?? '').trim()
    if (!text) continue
    const r = add_clue.executor(next, { category: (note.category as ClueCategory) || '推理', text, isKey: false })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
    const created = next.clues[next.clues.length - 1]
    if (created) next = { ...next, clues: next.clues.map((item) => item.id === created.id ? { ...item, noEvidence: true } : item) }
  }

  const suspicions = Array.isArray(args.suspicions) ? (args.suspicions as Array<Record<string, unknown>>) : []
  if (suspicions.length > (add_suspicion.limit ?? 2)) return fail('submit_turn.suspicions 超过单回合上限 ' + (add_suspicion.limit ?? 2))
  for (const [i, s] of suspicions.entries()) {
    const r = add_suspicion.executor(next, { text: s.text })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
    const ref = String(s.ref ?? '').trim() || 's' + (i + 1)
    const created = next.suspicions[next.suspicions.length - 1]
    if (created) refs.set(ref, created.id)
  }

  const links = Array.isArray(args.links) ? (args.links as Array<Record<string, unknown>>) : []
  if (links.length > (add_link.limit ?? 4)) return fail('submit_turn.links 超过单回合上限 ' + (add_link.limit ?? 4))
  for (const l of links) {
    const fromId = resolveClueId(next, l.fromRef, refs)
    const toId = resolveClueId(next, l.toRef, refs)
    if (!fromId || !toId) return fail('submit_turn.links 引用了不存在的线索')
    const relation = String(l.relation ?? '→') as LinkRelation
    if (!next.clueLinks.some((x) => x.fromId === fromId && x.toId === toId && x.relation === relation)) {
      next = {
        ...next,
        clueLinks: [...next.clueLinks, { fromId, toId, relation, note: l.note ? String(l.note) : undefined, isNew: true }],
      }
    }
  }

  const resolved = Array.isArray(args.resolvedSuspicions) ? (args.resolvedSuspicions as unknown[]) : []
  if (resolved.length > (resolve_suspicion.limit ?? 2)) return fail('submit_turn.resolvedSuspicions 超过单回合上限 ' + (resolve_suspicion.limit ?? 2))
  for (const n of resolved) {
    const r = resolve_suspicion.executor(next, { index: Number(n) })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
  }

  if (args.negativeImpact) {
    const r = add_negative_impact.executor(next, { reason: (args.negativeImpact as Record<string, unknown>).reason })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
  }
  if (args.awardAp) {
    const r = award_ap.executor(next, args.awardAp as Record<string, unknown>)
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
  }
  if (args.scene) {
    const r = set_scene.executor(next, args.scene as Record<string, unknown>)
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
  }
  if (args.sceneImage) {
    const r = add_scene_image.executor(next, { scene_prompt: args.sceneImage })
    if (!r.result.ok) return fail(r.result.error)
    next = r.state
  }

  // 选项最后校验:失败时整个 draft 丢弃(上面所有线索/疑点都不会写入 state)
  const r = set_options.executor(next, { options: args.options })
  if (!r.result.ok) return fail(r.result.error)
  next = r.state

  next = syncEvidenceDiscovery(next)
  return { ok: true, state: next }
}

/**
 * 单次回合提交:正文 + 选项 + 线索/疑点/关系 + 副作用,一次调用原子应用。
 * 旧工具仍保留兼容;提示词优先引导 submit_turn。
 * 两阶段:buildSubmitTurn 只构建 draft -> 成功才提交;失败不写 state。
 * 幂等:同一 state.turnId 重复 submit 直接返回 ok,不重复登记/扣 AP/触发结局。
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
            evidenceRef: { type: 'string', description: '可选:这条线索对应的预生成核心证据 ID(如 ev-3)' },
          },
          required: ['category', 'text'],
        },
      },
      unlockedEvidenceIds: {
        type: 'array',
        items: { type: 'string' },
        description: '本回合点亮的核心证据 ID;必须对应 CaseTruth.keyEvidence.id',
      },
      notes: {
        type: 'array',
        maxItems: 5,
        items: {
          type: 'object',
          properties: { category: { type: 'string' }, text: { type: 'string' } },
          required: ['text'],
        },
        description: '自由探索产生的风味线索/次要观察;不要求绑定核心证据',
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
    const built = buildSubmitTurn(state, args)
    if (!built.ok) return { state, result: { ok: false, error: built.error ?? 'submit_turn 提交失败' } }
    if (built.alreadySubmitted) {
      return { state, result: { ok: true, feedback: '本回合已提交过,重复提交已忽略(状态未改变)。' } }
    }
    const committed: GameState = {
      ...(built.state ?? state),
      lastSubmitTurnId: (built.state ?? state).turnId,
    }
    return { state: committed, result: { ok: true, feedback: '本回合已原子提交。' } }
  },
}
