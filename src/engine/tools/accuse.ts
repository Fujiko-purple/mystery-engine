import type { ToolDef } from '../tool-def'
import type { CaseTruth, JudgmentRecord } from '../types'
import { finishGame } from './shared'
import { JudgmentEngine } from '../../domain/judgment-engine'
import { createEvidenceRegistryForState, inferCitedEvidenceIds, syncEvidenceDiscovery } from '../evidence'

/** citedClueIds 允许传 JSON 字符串(部分模型会把数组序列化成字符串) */
function normalizeCited(value: unknown): string[] | null {
  if (Array.isArray(value)) return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value)
      if (Array.isArray(parsed)) return parsed.map((item) => String(item ?? '').trim()).filter(Boolean)
    } catch {
      return value.split(/[，,、\s]+/).map((item) => item.trim()).filter(Boolean)
    }
  }
  return null
}

/**
 * 终局判定:JudgmentEngine 拥有最终判定权。
 * - target/conclusion/requiredEvidenceIds 由结构化 CaseTruth 决定;
 * - AI 的 result 只在「没有 caseTruth」的旧数据上作为 fallback;
 * - AI 的 summary 继续作为结局叙事;title/stats 由引擎写。
 */
export const accuse: ToolDef = {
  name: 'accuse',
  description:
    '【终局判定】玩家发起终局判定(凶案=指认凶手;谜案=揭穿真相;日常=揭穿谜底)后的终局判定。按 指认对象+结论+决定性依据 三要素判定:正确 → success(胜利);错误或核心逻辑错误 → fail(失败)。引擎会用 JudgmentEngine 依据 caseTruth(targetAliases/conclusionAliases/requiredEvidenceIds)与已发现证据做最终裁决,result 只是兜底/叙事参考。',
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string', description: '指认对象(凶案:凶手身份;谜案/日常:真相涉及的核心对象)' },
      conclusion: { type: 'string', description: '结论/真相(凶案:手法与动机;日常:谜题的机制与来龙去脉)' },
      evidence: { type: 'string', description: '决定性依据(引用玩家已发现的线索原文)' },
      citedClueIds: {
        type: 'array',
        items: { type: 'string' },
        description: '玩家依据的已发现证据 ID(从【玩家已发现证据】列表选择;也接受证据别名/线索 ID)',
      },
      result: { type: 'string', enum: ['success', 'fail'], description: 'AI 初步判断(仅兜底;最终胜负由引擎判定)' },
      summary: {
        type: 'string',
        description:
          '结局摘要(玩家回看 + 未来防同质化共用):总结 剧情核心/手法诡计/核心人物/结构特点,完整陈述不限定字数(上限约500字)',
      },
    },
    required: ['target', 'conclusion', 'evidence', 'result', 'summary'],
  },
  executor(state, args) {
    // 证据状态以 state.evidenceDiscovered 为准;老状态里只有 clue.evidenceId 时先补同步
    const synced = syncEvidenceDiscovery(state)
    const explicitCited = normalizeCited(args.citedClueIds)
    const cited = explicitCited ?? inferCitedEvidenceIds(synced, `${String(args.evidence ?? '')} ${String(args.conclusion ?? '')}`)
    const truth: CaseTruth | null = synced.caseTruth
    const judgment = truth
      ? new JudgmentEngine(truth, {
          registry: createEvidenceRegistryForState(synced),
          // AI 没给 citedClueIds 时只校验「必需证据已发现」,避免 free-text 指控因措辞漏引用被误杀;
          // AI 明确给出引用时严格校验「引用必须已发现且覆盖必需证据」。
          requireCitedEvidence: !!explicitCited && explicitCited.length > 0,
        }).judge({
          target: String(args.target ?? ''),
          conclusion: String(args.conclusion ?? ''),
          evidenceText: String(args.evidence ?? ''),
          citedClueIds: cited,
        })
      : null

    const success = judgment ? judgment.success : args.result === 'success'
    // AI 漏写结局摘要时用真相兜底(否则档案 summary 空,档案库/防同质化拿不到内容)
    const summary =
      String(args.summary ?? '').trim() ||
      (truth
        ? `案件真相:${truth.premise}。${truth.truth}`
        : success
          ? '真相大白,案件告破。'
          : '指认未达真相,案件留下谜团。')
    const keyClues = synced.clues.filter((c) => c.isKey).length
    const record: JudgmentRecord = {
      turnId: String(synced.turnId ?? ''),
      target: String(args.target ?? ''),
      targetMatched: judgment?.targetMatched ?? false,
      conclusionMatched: judgment?.conclusionMatched ?? false,
      evidenceMatched: judgment?.evidenceMatched ?? false,
      success,
      missingEvidenceIds: judgment?.missingEvidenceIds ?? [],
      citedClueIds: cited,
      reason: judgment?.reason ?? (success ? 'AI 判定成功(无结构化真相)' : 'AI 判定失败(无结构化真相)'),
      confidence: judgment?.confidence ?? (success ? 1 : 0),
      decidedBy: judgment ? 'judgment-engine' : 'ai-fallback',
    }
    const next = finishGame({ ...synced, lastJudgment: record }, {
      result: success ? 'win' : 'lose',
      title: success ? '真相大白' : '指认失败',
      summary,
      stats: { turnCount: synced.turnCount, cluesFound: synced.clues.length, keyCluesFound: keyClues },
    })
    return {
      state: next,
      result: { ok: true, feedback: judgment ? judgment.reason : '未找到结构化真相,已采用 AI 判定作为兜底。' },
    }
  },
}
