import type { ToolDef } from '../tool-def'

/** 思维殿堂反馈(玩家提交假说后 AI 的判定) */
export const feedback_mind_palace: ToolDef = {
  name: 'feedback_mind_palace',
  description:
    '【推理反馈】玩家提交推理后,AI 以主人公视角验证推理的「自洽性」——不是对照案件真相,而是判断「玩家推理在已发现线索下是否说得通、内部逻辑是否自洽」。complete=推理自洽(引用的线索能支撑结论、内部无矛盾,主人公相信这是真相;即使真相另有其人,也不在此处点破——那取决于关键线索,由终局判定揭晓);correct=推理内部与玩家所引线索矛盾(如某线索不支持该结论),引导主人公发现矛盾;guide=方向可循但缺关键证据(生成新的调查目标)。**绝不因「与案件真相不同」而否定推理**——真相是否被触及取决于关键线索,不是推理本身。引导而非揭晓,不直接说出真凶身份或正确答案。',
  parameters: {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['guide', 'correct', 'complete'] },
      feedback: { type: 'string', description: '反馈正文:以主人公视角,基于推理自洽性辩证(引用与推理矛盾/支撑的线索),不直接说出真凶身份/答案' },
    },
    required: ['mode', 'feedback'],
  },
  executor(state, args) {
    const mode = String(args.mode ?? 'guide')
    if (mode !== 'guide' && mode !== 'correct' && mode !== 'complete') {
      return { state, result: { ok: false, error: 'mode 必须是 guide/correct/complete' } }
    }
    return {
      state: {
        ...state,
        mindPalace: {
          mode,
          feedback: String(args.feedback ?? ''),
          accuseAvailable: mode === 'complete' || state.mindPalace.accuseAvailable,
        },
      },
      result: { ok: true },
    }
  },
}
