import type { ToolDef } from '../tool-def'
import { CLUE_ICONS, type Clue, type ClueCategory } from '../types'
import { nextId } from './shared'
import { registerClueEvidence } from '../evidence'

/** 添加线索(带分类图标) */
export const add_clue: ToolDef = {
  name: 'add_clue',
  description:
    '【添加线索】玩家发现新的线索/信息时调用,会进入状态栏并参与线索关系图。单次行动最多 1-2 条。',
  parameters: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        enum: ['物证', '证言', '时间线', '技术数据', '推理', '关键发现'],
        description: '线索分类(决定图标)',
      },
      text: { type: 'string', description: '线索内容,简洁陈述' },
      isKey: { type: 'boolean', default: false, description: '是否定案级关键线索(决定胜利所需的证据)' },
    },
    required: ['category', 'text'],
  },
  limit: 3,
  executor(state, args) {
    const category = String(args.category ?? '物证') as ClueCategory
    if (!(category in CLUE_ICONS)) {
      return { state, result: { ok: false, error: `分类必须是:${Object.keys(CLUE_ICONS).join('/')}` } }
    }
    const clue: Clue = {
      id: nextId('c'),
      category,
      text: String(args.text ?? ''),
      isKey: Boolean(args.isKey),
      isNew: true,
    }
    if (!clue.text) return { state, result: { ok: false, error: '线索内容不能为空' } }
    // EvidenceRegistry 接入:按线索文本/别名关联 evidenceId,满足 unlock 才标记 discovered
    // (旧 truth / 无 truth 时原样登记,保持兼容)
    return { state: registerClueEvidence(state, clue).state, result: { ok: true } }
  },
}
