/**
 * NPC 知识(NpcKnowledge)—— 确定性领域层,纯 TypeScript。
 *
 * 设计边界:
 * - NPC 知道什么由「真相设定 + 已发现证据」确定性派生,不交给 AI 自由发挥。
 * - secret / 凶手身份进入 hiddenFacts,永不注入叙事模型;只有玩家发现对应证据后,
 *   才把该证据标题放进 revealedFacts。
 * - 叙事模型只看到 visibleNpcKnowledge() 的结果(身份 + 已揭示事实 + 错误认知),
 *   因此 NPC 不会说出自己不知道的秘密,也不会在长局里「忘记」已经查到的内容
 *   (revealedFacts 每回合从持久化的 evidenceDiscovered 重建)。
 *
 * 本文件不依赖 React / 浏览器 / LLM。
 */

import type { CaseTruth } from '../engine/types'
import { normalizeEvidenceKey, type EvidenceView } from './evidence-registry'

/** 一条 NPC 知识事实 */
export interface NpcKnowledgeFact {
  /** 事实文本(注入 prompt 时只给文本;不包含 pointsTo/真相结论) */
  text: string
  /** 事实来源:身份设定 / 隐藏秘密 / 已发现证据 / 错误认知 */
  kind: 'identity' | 'secret' | 'murderer' | 'revealed' | 'belief'
  /** 关联证据 ID(revealed 事实用于溯源) */
  refId?: string
}

/** 单个 NPC 的知识模型 */
export interface NpcKnowledge {
  /** 稳定 ID(由姓名归一化生成) */
  npcId: string
  name: string
  identity: string
  /** 可选的场景归属(真相里提供时用于过滤当前场景 NPC) */
  scene?: string
  knownFacts: NpcKnowledgeFact[]
  /** 秘密/凶手身份:只给导演/调试,不进叙事 prompt */
  hiddenFacts: NpcKnowledgeFact[]
  /** NPC 信以为真但事实不成立的内容(可安全注入,用于演绎误导) */
  falseBeliefs: NpcKnowledgeFact[]
  /** 玩家已经揭示给 NPC / 从该 NPC 处获得的证据事实 */
  revealedFacts: NpcKnowledgeFact[]
}

/** 投喂给叙事模型的可见知识视图(绝不含 hiddenFacts) */
export interface NpcKnowledgeView {
  npcId: string
  name: string
  identity: string
  scene?: string
  visibleFacts: string[]
  /** 未注入的秘密数量(调试/测试断言用,不渲染) */
  hiddenFactCount: number
}

export interface BuildNpcKnowledgeInput {
  truth: CaseTruth | null | undefined
  /** 叙事可见证据(EvidenceRegistry.visible() 的结果;只从这里派生 revealedFacts) */
  evidence?: readonly EvidenceView[]
}

/** NPC 姓名归一化匹配(去掉标点/空白/大小写差异) */
export function matchesNpcName(name: string, ref: string): boolean {
  const left = normalizeEvidenceKey(name)
  const right = normalizeEvidenceKey(ref)
  return !!left && !!right && (left === right || left.includes(right) || right.includes(left))
}

function evidenceMentionsNpc(evidence: EvidenceView, name: string): boolean {
  if (evidence.source?.type === 'npc' && evidence.source.refId && matchesNpcName(name, evidence.source.refId)) {
    return true
  }
  const haystack = [evidence.label, ...(evidence.aliases ?? []), evidence.description]
    .filter(Boolean)
    .join('\n')
  return haystack.includes(name)
}

function uniqueFacts(facts: readonly NpcKnowledgeFact[]): NpcKnowledgeFact[] {
  const seen = new Set<string>()
  const out: NpcKnowledgeFact[] = []
  for (const fact of facts) {
    const key = normalizeEvidenceKey(fact.text)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(fact)
  }
  return out
}

/**
 * 从真相 + 当前叙事证据视图派生 NPC 知识。
 *
 * 关键约束:只有 discovered=true 的证据才能成为 revealedFacts;
 * hint / discoverable 证据虽然可见(作为素材),但不属于 NPC 已揭示事实。
 */
export function buildNpcKnowledge(input: BuildNpcKnowledgeInput): NpcKnowledge[] {
  const truth = input.truth
  if (!truth || !Array.isArray(truth.npcs)) return []
  const discovered = (input.evidence ?? []).filter((item) => item.discovered && item.disclosure !== 'director-only')
  return truth.npcs.map((npc, index) => {
    const name = String(npc?.name ?? '').trim()
    const identity = String(npc?.identity ?? '').trim()
    const scene = typeof (npc as { scene?: unknown }).scene === 'string' ? String((npc as { scene?: string }).scene).trim() : undefined
    const knownFacts: NpcKnowledgeFact[] = identity
      ? [{ text: `身份:${identity}`, kind: 'identity' }]
      : []
    const hiddenFacts: NpcKnowledgeFact[] = []
    const secret = String(npc?.secret ?? '').trim()
    if (secret) hiddenFacts.push({ text: secret, kind: 'secret' })
    if (truth.murderer?.identity && matchesNpcName(name, truth.murderer.identity)) {
      hiddenFacts.push({ text: `真实身份:凶手(${truth.murderer.identity})`, kind: 'murderer' })
    }
    const revealedFacts: NpcKnowledgeFact[] = discovered
      .filter((item) => name && evidenceMentionsNpc(item, name))
      .map((item) => ({ text: item.label, kind: 'revealed' as const, refId: item.id }))
    return {
      npcId: `npc-${index + 1}-${normalizeEvidenceKey(name) || 'unknown'}`,
      name: name || `角色${index + 1}`,
      identity,
      scene,
      knownFacts: uniqueFacts(knownFacts),
      hiddenFacts: uniqueFacts(hiddenFacts),
      falseBeliefs: [],
      revealedFacts: uniqueFacts(revealedFacts),
    }
  })
}

export interface VisibleNpcKnowledgeOptions {
  /** 当前场景:只有声明了 scene 的 NPC 会被过滤;未声明视为未知,保留 */
  sceneName?: string
  /** 每个 NPC 最多注入的事实条数(控制 token;默认 8) */
  maxFactsPerNpc?: number
}

/**
 * 生成叙事模型可见的 NPC 知识:
 * - visible = knownFacts + revealedFacts + falseBeliefs;
 * - hiddenFacts 永不出现,只保留 hiddenFactCount 供调试;
 * - 声明了 scene 且与当前场景不符的 NPC 不注入。
 */
export function visibleNpcKnowledge(
  knowledge: readonly NpcKnowledge[],
  options: VisibleNpcKnowledgeOptions = {},
): NpcKnowledgeView[] {
  const scene = normalizeEvidenceKey(options.sceneName)
  const maxFacts = Number.isFinite(options.maxFactsPerNpc) ? Math.max(0, Number(options.maxFactsPerNpc)) : 8
  const out: NpcKnowledgeView[] = []
  for (const npc of knowledge) {
    const npcScene = normalizeEvidenceKey(npc.scene)
    if (scene && npcScene && npcScene !== scene) continue
    const facts = uniqueFacts([...npc.knownFacts, ...npc.revealedFacts, ...npc.falseBeliefs])
      .map((fact) => fact.text)
      .filter(Boolean)
      .slice(0, maxFacts)
    out.push({
      npcId: npc.npcId,
      name: npc.name,
      identity: npc.identity,
      scene: npc.scene,
      visibleFacts: facts,
      hiddenFactCount: npc.hiddenFacts.length,
    })
  }
  return out
}
