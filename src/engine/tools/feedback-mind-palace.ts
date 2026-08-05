import type { ToolDef } from '../tool-def'

/** 思维殿堂反馈(玩家提交假说后 AI 的判定) */
export const feedback_mind_palace: ToolDef = {
  name: 'feedback_mind_palace',
  description:
    '【推理反馈】玩家提交推理后,AI 以主人公视角引导式反馈。guide=方向正确但缺证据(生成新的调查目标);correct=逻辑有漏洞(引用已发现线索,让主人公自己发现矛盾);complete=逻辑完备(开放终局判定入口:凶案=指认凶手,谜案/日常=揭示真相)。**引导而非揭晓**:不直接说出真凶身份或正确答案——指出强项与漏洞,引用线索让主人公自己辩证(如「那截钓鱼线没有被拉扯过的痕迹,如果机关成立,它应该被拉过」)。',
  parameters: {
    type: 'object',
    properties: {
      mode: { type: 'string', enum: ['guide', 'correct', 'complete'] },
      feedback: { type: 'string', description: '反馈正文:以主人公视角,引用玩家推理与已有线索,引导式辩证漏洞,不直接说出真凶身份/答案' },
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
