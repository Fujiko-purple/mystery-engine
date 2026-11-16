import type { ToolDef } from '../tool-def'
import type { SceneOption } from '../types'
import { createInitialState } from './shared'

/** 开局/切换场景:提供三个全新场景选项,并重置游戏状态 */
export const set_scene_options: ToolDef = {
  name: 'set_scene_options',
  description:
    '【开局/切换场景】提供三个全新的场景选项(必须 3 个),类别在 日常/悬疑/犯罪 中区分,时代/文化/地点/玩家身份要有显著差异。调用后游戏状态自动重置。',
  parameters: {
    type: 'object',
    properties: {
      options: {
        type: 'array',
        minItems: 3,
        maxItems: 3,
        items: {
          type: 'object',
          properties: {
            category: { type: 'string', enum: ['日常', '悬疑', '犯罪'], description: '场景类别' },
            name: { type: 'string', description: '场景标题,如:雾港旧灯塔' },
            desc: { type: 'string', description: '一两句背景描述,含环境/身份/待解之谜' },
          },
          required: ['category', 'name', 'desc'],
        },
      },
    },
    required: ['options'],
  },
  executor(state, args) {
    // phase 守卫:游戏进行中(playing/ended)误调会静默清空整局(线索/AP/真相),必须拒绝
    if (state.phase === 'playing' || state.phase === 'final-call' || state.phase === 'ended') {
      return { state, result: { ok: false, error: '游戏进行中不能重置场景;要重开请使用「切换场景」入口' } }
    }
    // 数组元素判空:AI 可能输出 [null, {...}](JSON schema 对多数提供商非强校验),
    // 不做防御会抛 TypeError 中断整个回合且残留残缺工具链(下回合 API 400)
    const list = args.options as Array<{ category?: string; name?: string; desc?: string } | null | undefined>
    if (!Array.isArray(list) || list.length < 3) {
      return { state, result: { ok: false, error: '必须提供至少 3 个场景选项' } }
    }
    if (list.length !== 3) return { state, result: { ok: false, error: '场景必须正好 3 个' } }
    const sceneOptions: SceneOption[] = list.slice(0, 3).map((o, i) => ({
      index: i + 1,
      category: String(o?.category ?? '悬疑'),
      name: String(o?.name ?? `场景 ${i + 1}`),
      desc: String(o?.desc ?? ''),
    }))
    return {
      // 场景选项就绪 → 进入场景选择(不能停留在 lobby)
      state: { ...createInitialState(), phase: 'scene-select', sceneOptions, turnId: state.turnId },
      result: { ok: true },
    }
  },
}
