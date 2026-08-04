import type { ToolDef } from '../tool-def'
import type { Suspicion } from '../types'
import { nextId } from './shared'

/** 添加疑点 */
export const add_suspicion: ToolDef = {
  name: 'add_suspicion',
  description: '【添加疑点】玩家注意到但尚未解决的问题时调用,进入状态栏 ❓ 待解疑点。',
  parameters: {
    type: 'object',
    properties: {
      text: { type: 'string', description: '疑点内容,一句问句或待查事项' },
    },
    required: ['text'],
  },
  limit: 2,
  executor(state, args) {
    const text = String(args.text ?? '')
    if (!text) return { state, result: { ok: false, error: '疑点内容不能为空' } }
    const suspicion: Suspicion = { id: nextId('s'), text, resolved: false, isNew: true }
    return { state: { ...state, suspicions: [...state.suspicions, suspicion] }, result: { ok: true } }
  },
}
