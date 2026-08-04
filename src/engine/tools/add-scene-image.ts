import type { ToolDef } from '../tool-def'

/**
 * 场景配图:AI 描写当前场景画面,引擎据此异步生成插画插入正文。
 * 只登记提示词(存 state.scenePrompt),不改变任何游戏状态——图是展示层,
 * 生图由 store 在回合收尾异步调用,与推理无关。
 */
export const add_scene_image: ToolDef = {
  name: 'add_scene_image',
  description:
    '【场景配图·可选】切换场景或进入新的关键地点时,用一段画面描述调用本工具(如「废弃仓库,破窗洒下斜光,尘埃在光柱里浮动,墙角一把染血的椅子」)。引擎会据此生成一张场景插画插在正文上方。仅描写画面,不要登记线索。',
  parameters: {
    type: 'object',
    properties: {
      scene_prompt: { type: 'string', description: '画面描述:氛围/光线/关键物证/人物站位,30-80 字,具体可感' },
    },
    required: ['scene_prompt'],
  },
  limit: 1,
  executor(state, args) {
    const prompt = String(args.scene_prompt ?? '').trim()
    if (!prompt) return { state, result: { ok: false, error: '画面描述不能为空' } }
    if (prompt.length > 200) return { state, result: { ok: false, error: '画面描述过长(≤200字)' } }
    return { state: { ...state, scenePrompt: prompt }, result: { ok: true } }
  },
}
