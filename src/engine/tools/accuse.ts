import type { ToolDef } from '../tool-def'
import type { CaseTruth, JudgmentRecord } from '../types'
import { finishGame } from './shared'
import { JudgmentEngine } from '../../domain/judgment-engine'
import { createEvidenceRegistryForState, inferCitedEvidenceIds, syncEvidenceDiscovery } from '../evidence'

/** citedClueIds 允许传 JSON 字符串(部分模型会把数组序列化成字符串) */
/** 最低证据门槛:允许 0;缺省 1;非法/负数按 0 处理 */
function resolveEvidenceFloor(truth: CaseTruth | null | undefined): number {
  const raw = Number(truth?.minEvidenceFloor ?? 1)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
}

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
      result: { type: 'string', enum: ['success', 'fail'], description: '可选:仅无结构化 caseTruth 的旧数据兜底;有 caseTruth 时引擎完全忽略' },
      summary: {
        type: 'string',
        description:
          '结局摘要(玩家回看 + 未来防同质化共用):总结 剧情核心/手法诡计/核心人物/结构特点,完整陈述不限定字数(上限约500字)',
      },
    },
    required: ['target', 'conclusion', 'evidence', 'summary'],
  },
  executor(state, args) {
    // 证据状态以 state.evidenceDiscovered 为准;老状态里只有 clue.evidenceId 时先补同步
    const synced = syncEvidenceDiscovery(state)
    const registry = createEvidenceRegistryForState(synced)
    const explicitRaw = normalizeCited(args.citedClueIds)
    // AI 常把「线索快照编号 1/2/3」当 citedClueIds:尝试映射到 state.clues[n-1].evidenceId;
    // 无法解析的直接丢弃,回退到证据文本推断,避免无效引用把正确指控判死。
    const explicitCited = explicitRaw
      ?.map((raw) => {
        const n = Number(String(raw).replace(/[\[\]]/g, ''))
        const helper = Number.isInteger(n) && n >= 1 ? synced.clues[n - 1]?.evidenceId : undefined
        const candidate = helper ?? registry.resolve(raw) ?? raw
        return registry.get(candidate) && registry.isDiscovered(candidate) ? candidate : null
      })
      .filter((id): id is string => !!id) ?? null
    const cited = explicitCited && explicitCited.length
      ? explicitCited
      : inferCitedEvidenceIds(synced, String(args.evidence ?? '') + ' ' + String(args.conclusion ?? ''))
    const truth: CaseTruth | null = synced.caseTruth
    // 旧版/未显式给 requiredEvidenceIds 的真相:不把「全部 keyEvidence」当硬门槛,
    // 否则玩家正确指认却因线索摘要未逐条登记而必输;新真相显式给出 requiredEvidenceIds 时仍严格。
    const judgeTruth = truth && !truth.requiredEvidenceIds?.length
      ? { ...truth, requiredEvidenceIds: [] }
      : truth
    const judgment = judgeTruth
      ? new JudgmentEngine(judgeTruth, {
          registry: createEvidenceRegistryForState(synced),
          // AI 没给 citedClueIds 时只校验「必需证据已发现」,避免 free-text 指控因措辞漏引用被误杀;
          // AI 明确给出引用时严格校验「引用必须已发现且覆盖必需证据」。
          requireCitedEvidence: !!explicitCited && explicitCited.length > 0,
          // 旧真相没有显式 requiredEvidenceIds:不把全部 keyEvidence 当硬门槛
          // 剧情局以 target/conclusion 为主门槛:requiredEvidenceIds 目前由模型可选生成,
          // 若强制全部覆盖会让正确指认因线索摘要差异而误判;严格模式保留在 JudgmentEngine。
          // 剧情模式以 target/conclusion 为主门槛;严格证据门槛由 JudgmentEngine 单测覆盖
          // AI 生成真相可能没有完整 requiredEvidence 覆盖;测试夹具/旧存档仍严格
          requireRequiredEvidence: !truth?.generated,
        }).judge({
          target: String(args.target ?? ''),
          conclusion: String(args.conclusion ?? ''),
          evidenceText: String(args.evidence ?? ''),
          citedClueIds: cited,
        })
      : null

    const pending = state.pendingClaimVerdict ?? null
    const discoveredIds = new Set(synced.evidenceDiscovered ?? [])
    const missingRequired = (truth?.requiredEvidenceIds ?? [])
      .map((id) => String(id ?? '').trim())
      .filter((id) => !!id && !discoveredIds.has(id))
    const discoveredEvidenceCount = discoveredIds.size
    const evidenceFloor = truth ? resolveEvidenceFloor(truth) : 0
    const evidenceFloorMet = !truth || discoveredEvidenceCount >= evidenceFloor
    // pending 来自 judgeClaim:这里再兜一层,避免手工注入的预裁决与 missing 证据矛盾;
    // JudgmentEngine 路径保留它自己的 requireRequiredEvidence 语义(旧真相兼容)。
    const requiredEvidenceMet = !pending || missingRequired.length === 0
    const baseSuccess = pending ? pending.success : judgment ? judgment.success : args.result === 'success'
    const success = baseSuccess && evidenceFloorMet && requiredEvidenceMet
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
      targetMatched: pending?.targetMatched ?? judgment?.targetMatched ?? false,
      conclusionMatched: pending?.conclusionMatched ?? judgment?.conclusionMatched ?? false,
      evidenceMatched: (pending?.evidenceMatched ?? judgment?.evidenceMatched ?? false) && evidenceFloorMet && requiredEvidenceMet,
      success,
      missingEvidenceIds: pending
        ? missingRequired
        : [...new Set([...(judgment?.missingEvidenceIds ?? []), ...missingRequired])],
      citedClueIds: pending?.citedClueIds ?? cited,
      reason: !evidenceFloorMet
        ? '已发现证据 ' + discoveredEvidenceCount + '/' + evidenceFloor + '，未达到最低证据门槛'
        : pending && missingRequired.length > 0
          ? '缺少核心证据：' + missingRequired.join('、')
          : pending?.reason ?? judgment?.reason ?? (success ? 'AI 判定成功(无结构化真相)' : 'AI 判定失败(无结构化真相)'),
      confidence: pending?.confidence ?? judgment?.confidence ?? (success ? 1 : 0),
      decidedBy: pending ? 'ai-judge' : judgment ? 'judgment-engine' : 'ai-fallback',
      discoveredEvidenceCount,
      evidenceFloor,
      evidenceFloorMet,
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
