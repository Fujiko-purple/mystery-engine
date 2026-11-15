import { chatCompletion, type LlmMessage } from './llm'
import type { LlmTool } from './tool-def'
import { loadPrompt } from './prompt-loader'
import { buildEvidenceSnapshot } from './evidence'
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
