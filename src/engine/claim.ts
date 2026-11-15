import { chatCompletion, type LlmMessage } from './llm'
import type { LlmTool } from './tool-def'
import { loadPrompt } from './prompt-loader'
import { buildEvidenceSnapshot, createEvidenceRegistryForState } from './evidence'
import { JudgmentEngine } from '../domain/judgment-engine'
import type { ClaimVerdict } from './types'
import { accuse } from './game'
import type { GameSession } from './game'
import type { StreamCallbacks } from './llm'

export interface ClaimDraft {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
}

export const CLAIM_PARSE_PROMPT = [
  '你是“玩家指控解析器”,只做语言翻译,不判断输赢。',
  '把玩家的自然语言指控整理成结构化内容;不要补充玩家没说过的事实。',
  '只允许引用下面【已发现证据】中的 id;不确定的引用放进 unmappedQuotes。',
  '如果玩家没有明确指认对象/结论,对应字段留空,不要猜。',
  '调用 submit_claim_draft,不要输出正文。',
].join('\n')

const CLAIM_PARSE_TOOL: LlmTool = {
  type: 'function',
  function: {
    name: 'submit_claim_draft',
    description: '提交玩家指控的结构化解析,不判断胜负',
    parameters: {
      type: 'object',
      properties: {
        targetText: { type: 'string', description: '玩家指认的对象原文;未说明则空字符串' },
        conclusionText: { type: 'string', description: '玩家给出的结论/真相;未说明则空字符串' },
        citedEvidenceIds: { type: 'array', items: { type: 'string' }, description: '引用【已发现证据】中的证据 id' },
        unmappedQuotes: { type: 'array', items: { type: 'string' }, description: '无法确定归属的玩家原文片段' },
      },
      required: ['targetText', 'conclusionText'],
    },
  },
}

/**
 * 解析玩家最终指控。失败时不阻塞玩家:
 * 返回一个 rawText 兜底 draft,后续仍由现有 accuse 流程处理。
 */
export async function parseClaim(
  session: GameSession,
  rawText: string,
  callbacks: StreamCallbacks = {},
): Promise<ClaimDraft> {
  const evidence = buildEvidenceSnapshot(session.state).narrative.filter((item) => item.discovered)
  const evidenceText = evidence.length
    ? evidence.map((item) => '- ' + item.id + ' | ' + item.label + ' | ' + item.description).join('\n')
    : '(当前没有已发现证据)'
  const system = await loadPrompt('claim-parse', CLAIM_PARSE_PROMPT)
  const messages: LlmMessage[] = [
    { role: 'system', content: system + '\n\n【已发现证据】\n' + evidenceText },
    { role: 'user', content: '玩家原始指控:\n' + rawText },
  ]
  try {
    const result = await chatCompletion(messages, [CLAIM_PARSE_TOOL], {
      stage: 'claim_parse',
      promptId: 'claim-parse',
      temperature: 0,
      maxTokens: 600,
    }, callbacks)
    const call = result.toolCalls.find((item) => item.name === 'submit_claim_draft')
    const args = call?.args ?? {}
    const validIds = new Set(evidence.map((item) => item.id))
    const cited = Array.isArray(args.citedEvidenceIds)
      ? args.citedEvidenceIds.map((id) => String(id ?? '').trim()).filter((id) => validIds.has(id))
      : []
    return {
      rawText,
      targetText: String(args.targetText ?? '').trim(),
      conclusionText: String(args.conclusionText ?? '').trim(),
      citedEvidenceIds: [...new Set(cited)],
      unmappedQuotes: Array.isArray(args.unmappedQuotes)
        ? args.unmappedQuotes.map((q) => String(q ?? '').trim()).filter(Boolean)
        : [],
    }
  } catch {
    return { rawText, targetText: '', conclusionText: '', citedEvidenceIds: [], unmappedQuotes: [rawText] }
  }
}

export const JUDGE_CLAIM_PROMPT = [
  '你是终局判定 AI。只判断玩家指控是否满足案件真相,不写状态、不写结局。',
  '必须严格对照案件真相、关键证据和已发现证据;不要因为措辞不同就误判。',
  '玩家没有发现的证据不能当成依据。',
  '返回 submit_verdict。',
].join('\n')

const JUDGE_TOOL: LlmTool = {
  type: 'function',
  function: {
    name: 'submit_verdict',
    description: '判定玩家指控是否成立;只返回判定,不改状态',
    parameters: {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['win', 'lose'], description: 'win=指控成立;lose=不成立' },
        targetMatched: { type: 'boolean' },
        conclusionMatched: { type: 'boolean' },
        evidenceMatched: { type: 'boolean' },
        reason: { type: 'string', description: '给玩家看的判定理由,指出未满足的关键点' },
      },
      required: ['verdict', 'targetMatched', 'conclusionMatched', 'evidenceMatched', 'reason'],
    },
  },
}

/** 判定 AI:只看语义,不写状态;失败时回退到确定性引擎 */
export async function judgeClaim(
  session: GameSession,
  draft: ClaimDraft,
  callbacks: StreamCallbacks = {},
): Promise<ClaimVerdict> {
  const truth = session.state.caseTruth
  const evidence = buildEvidenceSnapshot(session.state).narrative.filter((item) => item.discovered)
  const floor = Math.max(1, Number(truth?.minEvidenceFloor ?? 1))
  const evidenceOk = evidence.length >= floor
  if (!truth) {
    return { success: false, reason: '没有结构化案件真相,无法完成判定', targetMatched: false, conclusionMatched: false, evidenceMatched: false, citedClueIds: draft.citedEvidenceIds, confidence: 0, decidedBy: 'judgment-engine' }
  }
  const system = await loadPrompt('judge-claim', JUDGE_CLAIM_PROMPT)
  const messages: LlmMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: '【案件真相】\n' + JSON.stringify(truth) + '\n\n【已发现证据】\n' + (evidence.map((e) => e.id + ' | ' + e.label + ' | ' + e.description).join('\n') || '(无)') + '\n\n【玩家主张】\n' + JSON.stringify(draft) },
  ]
  try {
    const result = await chatCompletion(messages, [JUDGE_TOOL], { stage: 'judge_claim', promptId: 'judge-claim', temperature: 0, maxTokens: 900 }, callbacks)
    const args = result.toolCalls.find((item) => item.name === 'submit_verdict')?.args ?? {}
    const targetMatched = args.targetMatched === true
    const conclusionMatched = args.conclusionMatched === true
    const evidenceMatched = args.evidenceMatched === true && evidenceOk
    const success = args.verdict === 'win' && targetMatched && conclusionMatched && evidenceMatched
    return {
      success,
      reason: String(args.reason ?? (success ? '指控成立' : '指控不成立')),
      targetMatched,
      conclusionMatched,
      evidenceMatched,
      citedClueIds: draft.citedEvidenceIds,
      confidence: success ? 0.9 : 0.8,
      decidedBy: 'ai-judge',
    }
  } catch {
    const judgment = new JudgmentEngine(truth, {
      registry: createEvidenceRegistryForState(session.state),
      requireCitedEvidence: false,
      requireRequiredEvidence: false,
    }).judge({
      target: draft.targetText,
      conclusion: draft.conclusionText,
      evidenceText: draft.rawText,
      citedClueIds: draft.citedEvidenceIds,
    })
    return {
      success: judgment.success && evidenceOk,
      reason: judgment.reason,
      targetMatched: judgment.targetMatched,
      conclusionMatched: judgment.conclusionMatched,
      evidenceMatched: judgment.evidenceMatched && evidenceOk,
      citedClueIds: draft.citedEvidenceIds,
      confidence: judgment.confidence,
      decidedBy: 'judgment-engine',
    }
  }
}

/** 先判定,再把预裁决交给 accuse 叙事回合;程序不解析自然语言 */
export async function accuseWithClaim(session: GameSession, draft: ClaimDraft, callbacks: StreamCallbacks = {}): Promise<ReturnType<typeof accuse>> {
  const verdict = await judgeClaim(session, draft, callbacks)
  session.state = { ...session.state, pendingClaimVerdict: verdict }
  try {
    return await accuse(session, draft.rawText, callbacks)
  } finally {
    if (session.state.phase !== 'ended') session.state = { ...session.state, pendingClaimVerdict: null }
  }
}
