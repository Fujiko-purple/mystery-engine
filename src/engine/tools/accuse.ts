import type { ToolDef } from '../tool-def'
import { finishGame } from './shared'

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
    const success = args.result === 'success'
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
