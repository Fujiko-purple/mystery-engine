import type { ToolDef } from '../tool-def'

/** 剧情彩蛋:AI 在正文中让旧案人物客串时登记,只标记 🍀、不进入线索系统 */
export const add_easter_egg: ToolDef = {
  name: 'add_easter_egg',
  description:
    '【剧情彩蛋·可选】当正文中让【彩蛋·可选】列的旧案人物以「背景路人」身份出现(角落身影/路人/随口一提)时,调用本工具登记,触发 🍀 标记。仅叙事点缀,绝不用于线索/推理。',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '客串的旧案人物名(与彩蛋候选一致)' },
      scene: { type: 'string', description: '来源案件名(可选)' },
    },
    required: ['name'],
  },
  limit: 2,
  executor(state, args) {
    const name = String(args.name ?? '')
    if (!name) return { state, result: { ok: false, error: '彩蛋人物名不能为空' } }
    return {
      state: {
        ...state,
        easterEggs: [...state.easterEggs, { name, scene: args.scene ? String(args.scene) : undefined }],
      },
      result: { ok: true },
    }
  },
}
