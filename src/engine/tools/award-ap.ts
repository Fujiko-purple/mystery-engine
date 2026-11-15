import type { ToolDef } from '../tool-def'
import type { Clue } from '../types'
import { clamp, nextId } from './shared'

/** 奖励行动点(触发 🎯 关键发现),同时自动登记一条「关键发现」线索 */
export const award_ap: ToolDef = {
  name: 'award_ap',
  description:
    '【奖励行动点】仅在玩家触发预设的关键剧情突破点 / 发现定案级关键证据 / 看破核心手法时调用。辅助线索、常规调查不奖励。奖励通知由引擎以 🎯 关键发现! 呈现并自动登记关键线索——严禁在正文中提及「行动点」「奖励」「🎯 关键发现!」等字眼,正文只写发现过程。',
  parameters: {
    type: 'object',
    properties: {
      amount: { type: 'number', default: 1, description: '奖励数量,通常 1,关键突破可 2' },
      reason: { type: 'string', description: '奖励原因,如:识破不在场证明漏洞' },
    },
    required: ['reason'],
  },
  limit: 1,
  executor(state, args) {
    // NaN 兜底:AI 传非数值(如 'abc')时 Number()=NaN,clamp 对 NaN 不设防
    // (Math.min(Math.max(NaN,1),max) 恒 NaN)→ AP 永久变 NaN、耗尽机制失效。
    // 显式 Number.isFinite 兜底为 1
    const raw = Number(args.amount ?? 1)
    // NaN 兜底为 1 后同样 clamp(AP 满时 amount 钳 0,防止溢出 6/5——之前 NaN 分支固定返 1 绕过 clamp)
    const amount = Math.round(clamp(Number.isFinite(raw) ? raw : 1, 1, state.maxAp - state.ap))
    const reason = String(args.reason ?? '关键发现')
    const clue: Clue = {
      id: nextId('c'),
      category: '关键发现',
      text: reason,
      isKey: true,
      isNew: true,
    }
    return {
      state: {
        ...state,
        ap: state.ap + amount,
        // AP 已满时 clamp 得 0,不显示「+0 行动点」的尴尬提示(关键线索仍照常登记)
        lastReward: amount > 0 ? `🎯 关键发现!${reason} +${amount} 行动点` : `🎯 关键发现!${reason}`,
        clues: [...state.clues, clue],
      },
      result: { ok: true },
    }
  },
}
