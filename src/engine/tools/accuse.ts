import type { ToolDef } from '../tool-def'
import { finishGame } from './shared'

/** 归一化文本,用于确定性胜负校验 */
function normalize(text: unknown): string {
  return String(text ?? '').toLowerCase().replace(/[\s，。,.!?;:、()（）【】「」“”"'']/g, '')
}

/** 与真相文本的 token 重合数 */
function overlapCount(text: string, source: string): number {
  const tokens = source.split(/[，。,.!?;:、\s]+/).map((x) => normalize(x)).filter((x) => x.length >= 2)
  return new Set(tokens.filter((x) => text.includes(x))).size
}

/**
 * 引擎侧胜负校验:AI 可以判错,但 truth 是权威。
 * - 凶手存在:target 必须包含凶手身份;target + 关键证据都命中 → 强制 win
 * - 没有凶手:target/结论与 truth 有足够重合,且命中关键证据 → win
 * - AI 说 success 但 target 完全不对 → 强制 lose
 * - 其余保留 AI 判定,避免误伤同义表述。
 */
function verifyAgainstTruth(state: { caseTruth: import('../types').CaseTruth | null }, args: Record<string, unknown>): boolean | null {
  const truth = state.caseTruth
  if (!truth) return null
  const target = normalize(args.target)
  const conclusion = normalize(args.conclusion)
  const evidence = normalize(args.evidence)
  const names = [truth.murderer?.identity, ...truth.npcs.map((n) => n.name)].filter((x): x is string => !!x)
  const targetHit = names.some((n) => target.includes(normalize(n)))
  const keyHit = truth.keyEvidence.some((e) => {
    const ev = normalize(e.evidence)
    return ev.length >= 4 && (evidence.includes(ev) || overlapCount(evidence, e.evidence) >= 2)
  })
  const conclusionHit = overlapCount(conclusion, truth.truth + truth.premise + (truth.method?.trick ?? '')) >= 2
  const aiSuccess = args.result === 'success'
  if (truth.murderer) {
    if (!targetHit) return aiSuccess ? false : null
    if (keyHit) return true
    return aiSuccess ? null : null
  }
  if (targetHit && keyHit) return true
  if (!targetHit && !conclusionHit && aiSuccess) return false
  return aiSuccess ? null : null
}
/** 最终指控结果:成功 → 胜利,失败 → 失败 */
export const accuse: ToolDef = {
  name: 'accuse',
  description:
    '【终局判定】玩家发起终局判定(凶案=指认凶手;谜案=揭穿真相;日常=揭穿谜底)后的终局判定。按 指认对象+结论+决定性依据 三要素判定:正确 → success(胜利);错误或核心逻辑错误 → fail(失败)。',
  parameters: {
    type: 'object',
    properties: {
      target: { type: 'string', description: '指认对象(凶案:凶手身份;谜案/日常:真相涉及的核心对象)' },
      conclusion: { type: 'string', description: '结论/真相(凶案:手法与动机;日常:谜题的机制与来龙去脉)' },
      evidence: { type: 'string', description: '决定性依据(引用玩家已发现的线索)' },
      result: { type: 'string', enum: ['success', 'fail'] },
      summary: {
        type: 'string',
        description:
          '结局摘要(玩家回看 + 未来防同质化共用):总结 剧情核心/手法诡计/核心人物/结构特点,完整陈述不限定字数(上限约500字)',
      },
    },
    required: ['target', 'conclusion', 'evidence', 'result', 'summary'],
  },
  executor(state, args) {
    const verified = verifyAgainstTruth(state, args)
    const success = verified ?? (args.result === 'success')
    // AI 漏写结局摘要时用真相兜底(否则档案 summary 空,档案库/防同质化拿不到内容)
    const summary =
      String(args.summary ?? '').trim() ||
      (state.caseTruth
        ? `案件真相:${state.caseTruth.premise}。${state.caseTruth.truth}`
        : success
          ? '真相大白,案件告破。'
          : '指认未达真相,案件留下谜团。')
    const keyClues = state.clues.filter((c) => c.isKey).length
    return {
      state: finishGame(state, {
        result: success ? 'win' : 'lose',
        title: success ? '真相大白' : '指认失败',
        summary,
        stats: { turnCount: state.turnCount, cluesFound: state.clues.length, keyCluesFound: keyClues },
      }),
      result: { ok: true },
    }
  },
}
