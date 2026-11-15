import type { ToolDef } from '../tool-def'
import { clamp, makeOptions } from './shared'

/** 设置本轮行动选项(引擎自动追加固定选项);同回合只执行一次 */
export const set_options: ToolDef = {
  name: 'set_options',
  description:
    '【设置选项】提供本轮 1-4 个可选行动(如询问某NPC、搜查某处、分析某物)。引擎会自动追加 自由行动/思维殿堂/切换场景 三个固定选项,无需重复提供。',
  parameters: {
    type: 'object',
    properties: {
      options: {
        type: 'array',
        minItems: 1,
        maxItems: 4,
        items: {
          type: 'object',
          properties: {
            text: { type: 'string', description: '行动描述,具体可执行' },
            cost: { type: 'number', enum: [0, 1], default: 1, description: 'AP 消耗,默认 1' },
          },
          required: ['text'],
        },
      },
    },
    required: ['options'],
  },
  singleton: true,
  isOptionsTool: true,
  executor(state, args) {
    // 数组元素判空:AI 可能输出 null 元素(JSON schema 对多数提供商非强校验)。
    // 跳过 null/空文本元素、保留有效选项——只校验数组与「至少 1 个有效选项」,
    // 避免整批拒绝(此前 null→空文本→触发校验拒绝)
    const list = args.options as Array<{ text?: string; cost?: number } | null | undefined>
    if (!Array.isArray(list) || list.length < 1) {
      return { state, result: { ok: false, error: '至少提供 1 个选项' } }
    }
    if (list.length > 4) return { state, result: { ok: false, error: '选项最多 4 个' } }
    const texts = list.filter(Boolean).map((o) => String(o?.text ?? '').trim()).filter(Boolean)
    if (new Set(texts).size !== texts.length) return { state, result: { ok: false, error: '选项文本不能重复' } }
    const custom = list
      .slice(0, 4)
      .filter((o): o is { text?: string; cost?: number } => !!o && String(o.text ?? '').trim() !== '')
      .map((o) => {
        const c = Number(o.cost ?? 1)
        return {
          text: String(o.text ?? ''),
          // NaN 兜底:AI 传非数值 cost 时 Number()=NaN,clamp 对 NaN 不设防会变免费选项
          cost: Number.isFinite(c) ? Math.round(clamp(c, 0, 1)) : 1,
        }
      })
    if (custom.length < 1) return { state, result: { ok: false, error: '至少提供 1 个有效选项' } }
    return {
      state: { ...state, options: makeOptions(custom) },
      result: { ok: true },
    }
  },
}
