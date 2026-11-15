/**
 * 终局判定引擎(JudgmentEngine)—— 确定性领域层,纯 TypeScript。
 *
 * 设计边界:
 * - AI 只写结局叙事,不决定胜负;这里拥有最终判定权。
 * - 判定只依赖结构化 CaseTruth(targetAliases / conclusionAliases /
 *   requiredEvidenceIds)与 EvidenceRegistry 的 discovered 状态。
 * - 所有匹配都是可复现的字符串归一化 + 阈值,不调用 LLM、不依赖 React。
 *
 * 判定顺序(任一硬条件失败 => fail):
 * 1. target 与目标别名归一化匹配;
 * 2. conclusion 与结论别名/真相文本匹配(精确、token 命中或 bigram 相似度);
 * 3. citedClueIds 必须全部存在且已在 EvidenceRegistry 中 discovered;
 * 4. requiredEvidenceIds 必须全部被引用(默认;可关闭为「仅要求已发现」);
 * 5. 全部满足 => win。
 */

import type { CaseTruth } from '../engine/types'
import {
  createEvidenceRegistry,
  evidenceIdForIndex,
  normalizeEvidenceKey,
  type EvidenceRegistry,
} from './evidence-registry'

/** 玩家终局指控输入(与架构文档 3.3 对齐) */
export interface AccusationInput {
  /** 指认对象:凶手身份 / 真相核心对象 */
  target: string
  /** 玩家给出的结论/真相解释 */
  conclusion: string
  /** 决定性依据原文(保留给审计与叙事;结构化判定以 citedClueIds 为准) */
  evidenceText: string
  /** 玩家引用/依据的已发现证据 ID(也接受别名) */
  citedClueIds: string[]
}

/** 判定结果:每个硬条件都单独暴露,便于 UI 解释与 Trace 审计 */
export interface JudgmentResult {
  success: boolean
  targetMatched: boolean
  conclusionMatched: boolean
  evidenceMatched: boolean
  missingEvidenceIds: string[]
  reason: string
  /** 0-1 的确定性置信度:成功恒为 1,失败按已满足的条件加权 */
  confidence: number
}

/** 判定引擎选项 */
export interface JudgmentOptions {
  /** 外部 EvidenceRegistry(不传则从 truth 构建) */
  registry?: EvidenceRegistry
  /** 启动时直接标记为已发现(读档/测试用,绕过 unlock) */
  discoveredEvidenceIds?: readonly string[]
  /**
   * requiredEvidenceIds 是否必须被 citedClueIds 覆盖(默认 true,符合架构硬条件)。
   * 设为 false 时只要求这些证据已经在 Registry 中 discovered。
   */
  requireCitedEvidence?: boolean
  /** conclusion 的 token 命中阈值(默认 2) */
  conclusionMinHits?: number
  /** conclusion 的 bigram Dice 相似度阈值(默认 0.45) */
  conclusionMinSimilarity?: number
  /** 旧真相无显式 requiredEvidenceIds 时是否仍要求全部 keyEvidence(默认 true;accuse 对旧真相可传 false) */
  requireRequiredEvidence?: boolean
}

const WEIGHT_TARGET = 0.35
const WEIGHT_CONCLUSION = 0.3
const WEIGHT_EVIDENCE = 0.35

function uniqueNormalized(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values ?? []) {
    const text = String(value ?? '').trim()
    const key = normalizeEvidenceKey(text)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}

function tokenize(value: string): string[] {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split(/[\s，。,.!?;:：、()（）【】「」“”"'’‘《》〈〉/\\|]+/)
    .map((token) => normalizeEvidenceKey(token))
    .filter((token) => token.length >= 2)
}

function bigrams(text: string): Set<string> {
  const set = new Set<string>()
  for (let i = 0; i < text.length - 1; i++) set.add(text.slice(i, i + 2))
  return set
}

/** 对称 bigram Dice 相似度(全句层面) */
function bigramSimilarity(a: string, b: string): number {
  if (a.length < 4 || b.length < 4) return 0
  const left = bigrams(a)
  const right = bigrams(b)
  if (!left.size || !right.size) return 0
  let overlap = 0
  for (const gram of left) if (right.has(gram)) overlap++
  return (2 * overlap) / (left.size + right.size)
}

/** 输入覆盖候选别名的 bigram 比例(别名层面):允许「透镜和潮汐做了延时机关」命中「透镜延时机关」 */
function bigramCoverage(input: string, candidate: string): number {
  if (input.length < 4 || candidate.length < 4) return 0
  const expected = bigrams(candidate)
  if (!expected.size) return 0
  const actual = bigrams(input)
  let overlap = 0
  for (const gram of expected) if (actual.has(gram)) overlap++
  return overlap / expected.size
}

/** 目标别名匹配:归一化后精确/包含(≥2 字),避免单字误命中 */
export function matchesTarget(input: string, aliases: readonly string[]): boolean {
  const text = normalizeEvidenceKey(input)
  if (!text) return false
  for (const alias of aliases) {
    const normalized = normalizeEvidenceKey(alias)
    if (!normalized) continue
    if (text === normalized) return true
    if (text.length >= 2 && normalized.length >= 2 && (text.includes(normalized) || normalized.includes(text))) {
      return true
    }
  }
  return false
}

/** 结论匹配:归一化精确/包含、token 命中、bigram 相似度三档确定性阈值 */
export function matchesConclusion(
  input: string,
  candidates: readonly string[],
  minHits = 2,
  minSimilarity = 0.45,
): boolean {
  const text = normalizeEvidenceKey(input)
  if (!text) return false
  for (const candidate of candidates) {
    const normalized = normalizeEvidenceKey(candidate)
    if (!normalized) continue
    if (text === normalized) return true
    if (text.length >= 4 && normalized.length >= 4 && (text.includes(normalized) || normalized.includes(text))) {
      return true
    }
    const candidateTokens = tokenize(candidate)
    const hits = new Set<string>()
    for (const token of candidateTokens) if (text.includes(token)) hits.add(token)
    for (const token of tokenize(input)) if (normalized.includes(token)) hits.add(token)
    const hitThreshold = Math.min(Math.max(1, minHits), Math.max(1, candidateTokens.length))
    if (hits.size >= hitThreshold) return true
    if (bigramCoverage(text, normalized) >= 0.6) return true
    if (bigramSimilarity(text, normalized) >= minSimilarity) return true
  }
  return false
}

/** 目标别名权威来源:显式 targetAliases 优先;旧真相回退凶手 + NPC 姓名 */
export function resolveTargetAliases(truth: CaseTruth): string[] {
  const explicit = uniqueNormalized(truth?.targetAliases)
  if (explicit.length) return explicit
  const fallback: string[] = []
  if (truth?.murderer?.identity?.trim()) fallback.push(truth.murderer.identity.trim())
  for (const npc of truth?.npcs ?? []) if (npc?.name?.trim()) fallback.push(npc.name.trim())
  return uniqueNormalized(fallback)
}

/** 结论候选:显式别名 + truth/手法文本(防止别名表遗漏自然表述;不含 premise,避免复述谜题即算结论) */
export function resolveConclusionAliases(truth: CaseTruth): string[] {
  return uniqueNormalized(
    [...(truth?.conclusionAliases ?? []), truth?.truth, truth?.method?.trick].map((value) =>
      String(value ?? ''),
    ),
  )
}

/** 必需证据:显式 requiredEvidenceIds 优先;旧真相回退全部 keyEvidence 的稳定 ID */
export function resolveRequiredEvidenceIds(truth: CaseTruth, registry: EvidenceRegistry): string[] {
  const explicit = uniqueNormalized(truth?.requiredEvidenceIds)
  if (explicit.length) return explicit.map((ref) => registry.resolve(ref) ?? ref)
  return uniqueNormalized(
    (truth?.keyEvidence ?? []).map((item, index) => String(item?.id ?? '').trim() || evidenceIdForIndex(index)),
  )
}

/** 终局判定器:构造时冻结目标别名/结论别名/必需证据,之后只读 Registry 状态 */
export class JudgmentEngine {
  readonly truth: CaseTruth
  readonly registry: EvidenceRegistry
  readonly targetAliases: string[]
  readonly conclusionAliases: string[]
  readonly requiredEvidenceIds: string[]
  readonly requireCitedEvidence: boolean
  private readonly conclusionMinHits: number
  private readonly conclusionMinSimilarity: number

  constructor(truth: CaseTruth, options: JudgmentOptions = {}) {
    this.truth = truth
    this.registry = options.registry ?? createEvidenceRegistry(truth)
    this.targetAliases = resolveTargetAliases(truth)
    this.conclusionAliases = resolveConclusionAliases(truth)
    this.requiredEvidenceIds = options.requireRequiredEvidence === false
      ? []
      : resolveRequiredEvidenceIds(truth, this.registry)
    this.requireCitedEvidence = options.requireCitedEvidence ?? true
    this.conclusionMinHits = options.conclusionMinHits ?? 2
    this.conclusionMinSimilarity = options.conclusionMinSimilarity ?? 0.45
    for (const id of options.discoveredEvidenceIds ?? []) this.registry.markDiscovered(id)
  }

  /** 便捷构造:从 CaseTruth 构建(等价于 createJudgmentEngine) */
  static fromTruth(truth: CaseTruth, options: JudgmentOptions = {}): JudgmentEngine {
    return new JudgmentEngine(truth, options)
  }

  judge(input: AccusationInput): JudgmentResult {
    const targetMatched = matchesTarget(input?.target, this.targetAliases)
    const conclusionMatched = matchesConclusion(
      input?.conclusion,
      this.conclusionAliases,
      this.conclusionMinHits,
      this.conclusionMinSimilarity,
    )

    const cited = new Set<string>()
    const unknownCitedIds: string[] = []
    const undiscoveredCitedIds: string[] = []
    for (const raw of Array.isArray(input?.citedClueIds) ? input.citedClueIds : []) {
      const ref = String(raw ?? '').trim()
      if (!ref) continue
      const id = this.registry.resolve(ref)
      if (!id) {
        unknownCitedIds.push(ref)
        continue
      }
      if (!this.registry.isDiscovered(id)) {
        undiscoveredCitedIds.push(id)
        continue
      }
      cited.add(id)
    }

    const missingEvidenceIds = this.requiredEvidenceIds.filter((ref) => {
      const id = this.registry.resolve(ref) ?? ref
      if (!this.registry.isDiscovered(id)) return true
      if (this.requireCitedEvidence && !cited.has(id)) return true
      return false
    })

    const evidenceMatched =
      unknownCitedIds.length === 0 && undiscoveredCitedIds.length === 0 && missingEvidenceIds.length === 0
    const success = targetMatched && conclusionMatched && evidenceMatched

    const reason = success
      ? `判定成立:指认对象、结论与 ${this.requiredEvidenceIds.length} 条必需证据全部匹配。`
      : [
          !targetMatched ? '指认对象与目标别名不匹配' : '',
          !conclusionMatched ? '结论与真相/结论别名不匹配' : '',
          unknownCitedIds.length ? `引用了不存在的证据:${unknownCitedIds.join('、')}` : '',
          undiscoveredCitedIds.length ? `引用了尚未发现的证据:${undiscoveredCitedIds.join('、')}` : '',
          missingEvidenceIds.length ? `缺少必需证据:${missingEvidenceIds.join('、')}` : '',
        ]
          .filter(Boolean)
          .join(';')

    const rawConfidence = success
      ? 1
      : (targetMatched ? WEIGHT_TARGET : 0) +
        (conclusionMatched ? WEIGHT_CONCLUSION : 0) +
        (evidenceMatched ? WEIGHT_EVIDENCE : 0)
    const confidence = Math.round(rawConfidence * 100) / 100

    return {
      success,
      targetMatched,
      conclusionMatched,
      evidenceMatched,
      missingEvidenceIds,
      reason,
      confidence,
    }
  }
}

/** 工厂函数(推荐入口) */
export function createJudgmentEngine(truth: CaseTruth, options: JudgmentOptions = {}): JudgmentEngine {
  return new JudgmentEngine(truth, options)
}

/** 一次性判定快捷方式;需要保留 discovered 状态时请复用 createJudgmentEngine */
export function judgeAccusation(
  truth: CaseTruth,
  input: AccusationInput,
  options: JudgmentOptions = {},
): JudgmentResult {
  return new JudgmentEngine(truth, options).judge(input)
}
