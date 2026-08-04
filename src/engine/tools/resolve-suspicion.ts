import type { ToolDef } from '../tool-def'

/** 解决疑点(参数是疑点编号,来自状态快照 [1][2]...) */
export const resolve_suspicion: ToolDef = {
  name: 'resolve_suspicion',
  description: '【解决疑点】某个疑点已被玩家调查清楚时调用。index 为状态快照中该疑点的编号 [N]。',
  parameters: {
    type: 'object',
    properties: {
      index: { type: 'number', description: '疑点编号(从状态快照获得,从 1 开始)' },
    },
    required: ['index'],
  },
  limit: 2,
  executor(state, args) {
    const index = Number(args.index) - 1
    const target = state.suspicions[index]
    if (!target) return { state, result: { ok: false, error: `疑点编号无效:${args.index}` } }
    const suspicions = state.suspicions.map((s, i) => (i === index ? { ...s, resolved: true, isNew: true } : s))
    return { state: { ...state, suspicions }, result: { ok: true } }
  },
}
