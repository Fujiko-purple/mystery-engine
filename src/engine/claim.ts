import { chatCompletion, type LlmMessage } from './llm'
import type { LlmTool } from './tool-def'
import { loadPrompt } from './prompt-loader'
import { buildEvidenceSnapshot, createEvidenceRegistryForState } from './evidence'
import { JudgmentEngine } from '../domain/judgment-engine'
import type { ClaimVerdict } from './types'
import { accuse } from './game'
import type { GameSession } from './game'
import type { StreamCallbacks } from './llm'

export interface ClaimReview extends ClaimVerdict {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
}

export const JUDGE_CLAIM_PROMPT = [
  '你是终局判定 AI。一次调用同时完成两件事:',
  '1. 理解玩家自然语言主张,提取目标/结论/引用证据;',
  '2. 对照案件真相和已发现证据,判断主张是否成立。',
  '不要补玩家没有说过的内容;未识别的内容放进 unmappedQuotes;只能引用【已发现证据】里的 id。',
  '玩家没有发现的证据不能当成依据。按案件 verdictCriteria / minEvidenceFloor 判断,不默认使用固定数字门槛。',
  '不写状态、不写结局,只调用 submit_verdict。',
].join('\n')

const JUDGE_TOOL: LlmTool = {
  type: 'function',
  function: {
    name: 'submit_verdict',
    description: '一次完成玩家主张解析与终局判定;不改状态',
    parameters: {
      type: 'object',
      properties: {
        targetText: { type: 'string', description: '玩家指认对象;未说明则空字符串' },
        conclusionText: { type: 'string', description: '玩家的结论/真相;未说明则空字符串' },
        citedEvidenceIds: { type: 'array', items: { type: 'string' }, description: '玩家引用的已发现证据 id' },
        unmappedQuotes: { type: 'array', items: { type: 'string' }, description: '无法归类的玩家原文片段' },
        verdict: { type: 'string', enum: ['win', 'lose'], description: 'win=指控成立;lose=不成立' },
        targetMatched: { type: 'boolean' },
        conclusionMatched: { type: 'boolean' },
        evidenceMatched: { type: 'boolean' },
        reason: { type: 'string', description: '给玩家看的判定理由,指出未满足的关键点' },
      },
      required: ['targetText', 'conclusionText', 'verdict', 'targetMatched', 'conclusionMatched', 'evidenceMatched', 'reason'],
    },
  },
}

/** 一次判定调用:解析 + 判定;失败时回退到确定性引擎 */
export async function judgeClaim(
  session: GameSession,
  rawText: string,
  callbacks: StreamCallbacks = {},
): Promise<ClaimReview> {
  const truth = session.state.caseTruth
  const evidence = buildEvidenceSnapshot(session.state).narrative.filter((item) => item.discovered)
  const validIds = new Set(evidence.map((item) => item.id))
  const evidenceFloor = Math.max(0, Number(truth?.minEvidenceFloor ?? 1))
  const evidenceFloorOk = evidence.length >= evidenceFloor
  if (!truth) {
    return {
      rawText, targetText: '', conclusionText: '', citedEvidenceIds: [], unmappedQuotes: [rawText],
      success: false, reason: '没有结构化案件真相,无法完成判定',
      targetMatched: false, conclusionMatched: false, evidenceMatched: false,
      citedClueIds: [], confidence: 0, decidedBy: 'judgment-engine',
    }
  }
  const evidenceText = evidence.length
    ? evidence.map((item) => item.id + ' | ' + item.label + ' | ' + item.description).join('\n')
    : '(无)'
  const system = await loadPrompt('judge-claim', JUDGE_CLAIM_PROMPT)
  const messages: LlmMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: '【案件真相】\n' + JSON.stringify(truth) + '\n\n【已发现证据】\n' + evidenceText + '\n\n【玩家原始主张】\n' + rawText },
  ]
  try {
    const result = await chatCompletion(messages, [JUDGE_TOOL], { stage: 'judge_claim', promptId: 'judge-claim', temperature: 0, maxTokens: 900 }, callbacks)
    const args = result.toolCalls.find((item) => item.name === 'submit_verdict')?.args ?? {}
    const cited = Array.isArray(args.citedEvidenceIds)
      ? args.citedEvidenceIds.map((id) => String(id ?? '').trim()).filter((id) => validIds.has(id))
      : []
    const targetText = String(args.targetText ?? '').trim()
    const conclusionText = String(args.conclusionText ?? '').trim()
    const targetMatched = args.targetMatched === true
    const conclusionMatched = args.conclusionMatched === true
    const evidenceMatched = args.evidenceMatched === true && evidenceFloorOk
    const success = args.verdict === 'win' && targetMatched && conclusionMatched && evidenceMatched
    return {
      rawText, targetText, conclusionText, citedEvidenceIds: [...new Set(cited)],
      unmappedQuotes: Array.isArray(args.unmappedQuotes) ? args.unmappedQuotes.map((q) => String(q ?? '').trim()).filter(Boolean) : [],
      success,
      reason: !evidenceFloorOk
        ? '已发现证据不足(需要 ' + evidenceFloor + ' 条,当前 ' + evidence.length + ' 条),指控不成立'
        : String(args.reason ?? (success ? '指控成立' : '指控不成立')),
      targetMatched, conclusionMatched, evidenceMatched,
      citedClueIds: [...new Set(cited)],
      confidence: success ? 0.9 : 0.8,
      decidedBy: 'ai-judge',
    }
  } catch {
    const judgment = new JudgmentEngine(truth, {
      registry: createEvidenceRegistryForState(session.state),
      requireCitedEvidence: false,
      requireRequiredEvidence: false,
    }).judge({ target: rawText, conclusion: rawText, evidenceText: rawText, citedClueIds: [] })
    return {
      rawText, targetText: rawText, conclusionText: rawText, citedEvidenceIds: [], unmappedQuotes: [rawText],
      success: judgment.success && evidenceFloorOk,
      reason: judgment.reason,
      targetMatched: judgment.targetMatched, conclusionMatched: judgment.conclusionMatched,
      evidenceMatched: judgment.evidenceMatched && evidenceFloorOk,
      citedClueIds: [],
      confidence: judgment.confidence,
      decidedBy: 'judgment-engine',
    }
  }
}

/** 把已经确认的判定交给 accuse 叙事回合;程序不重复解析自然语言 */
export async function accuseWithClaim(session: GameSession, review: ClaimReview, callbacks: StreamCallbacks = {}): Promise<ReturnType<typeof accuse>> {
  const verdict: ClaimVerdict = {
    success: review.success,
    reason: review.reason,
    targetMatched: review.targetMatched,
    conclusionMatched: review.conclusionMatched,
    evidenceMatched: review.evidenceMatched,
    citedClueIds: review.citedClueIds,
    confidence: review.confidence,
    decidedBy: review.decidedBy,
  }
  session.state = { ...session.state, pendingClaimVerdict: verdict }
  try {
    return await accuse(session, review.rawText, callbacks)
  } finally {
    if (session.state.phase !== 'ended') session.state = { ...session.state, pendingClaimVerdict: null }
  }
}
