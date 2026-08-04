import type { ToolDef } from '../tool-def'

/** 更新当前场景(移动/环境变化) */
export const set_scene: ToolDef = {
  name: 'set_scene',
  description: '【位置移动】玩家移动到新区域,或环境发生重要变化时,更新场景名与简述。',
  parameters: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '新场景名' },
      desc: { type: 'string', description: '场景一句话简述' },
    },
    required: ['name', 'desc'],
  },
  isSceneChange: true,
  executor(state, args) {
    return {
      state: {
        ...state,
        sceneName: String(args.name ?? state.sceneName),
        sceneDesc: String(args.desc ?? state.sceneDesc),
      },
      result: { ok: true },
    }
  },
}
