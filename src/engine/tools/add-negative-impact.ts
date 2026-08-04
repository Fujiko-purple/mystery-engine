import type { ToolDef } from '../tool-def'

/** 负面影响 +1(触发 ⚠️) */
export const add_negative_impact: ToolDef = {
  name: 'add_negative_impact',
  description:
    '【负面影响】玩家做出无证据指控、威胁、强闯、破坏证物等鲁莽行为时调用。积累 3 次游戏以社交失败结束。',
  parameters: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: '原因与后果说明' },
    },
    required: ['reason'],
  },
  limit: 1,
  executor(state, args) {
    if (state.negativeImpacts >= state.maxNegativeImpacts) {
      return { state, result: { ok: false, error: '负面影响已达上限,无法继续叠加' } }
    }
    return {
      state: {
        ...state,
        negativeImpacts: state.negativeImpacts + 1,
        lastWarning: `⚠️ ${String(args.reason ?? '你的行为引发了不良后果')} 负面影响 +1`,
      },
      result: { ok: true },
    }
  },
}
