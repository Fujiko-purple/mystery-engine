import type { ToolDef } from '../tool-def'
import type { ClueLink, LinkRelation } from '../types'

/** 建立线索关系(参数是线索编号,来自状态快照 [1][2]...) */
export const add_link: ToolDef = {
  name: 'add_link',
  description:
    '【建立线索关系】两条线索存在因果/矛盾/支持等逻辑关系时调用,引擎据此渲染线索关系图。from/to 为状态快照中线索编号 [N]。',
  parameters: {
    type: 'object',
    properties: {
      from: { type: 'number', description: '源线索编号' },
      to: { type: 'number', description: '目标线索编号' },
      relation: {
        type: 'string',
        enum: ['→', '←', '↔', '✓', '⊗', '@', '🗣️', '❓'],
        description: '→指向/←来源于/↔关联/✓支持/⊗矛盾/@位于/🗣️提及/❓可能',
      },
      note: { type: 'string', description: '可选简短注释' },
    },
    required: ['from', 'to', 'relation'],
  },
  limit: 4,
  executor(state, args) {
    const from = Number(args.from) - 1
    const to = Number(args.to) - 1
    if (!state.clues[from] || !state.clues[to]) {
      return { state, result: { ok: false, error: '线索编号无效,请检查状态快照中的编号' } }
    }
    const relation = String(args.relation ?? '→') as LinkRelation
    const link: ClueLink = {
      fromId: state.clues[from].id,
      toId: state.clues[to].id,
      relation,
      note: args.note ? String(args.note) : undefined,
      isNew: true,
    }
    // 同 from/to/relation 去重:AI 会重复调 add_link(实测同一对出现两次)
    if (state.clueLinks.some((l) => l.fromId === link.fromId && l.toId === link.toId && l.relation === link.relation)) {
      return { state, result: { ok: true, feedback: '该线索关系已存在,无需重复添加' } }
    }
    return { state: { ...state, clueLinks: [...state.clueLinks, link] }, result: { ok: true } }
  },
}
