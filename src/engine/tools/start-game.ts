import type { ToolDef } from '../tool-def'
import type { Difficulty } from '../types'

/** 玩家选定场景后:确认难度,进入游戏(幂等;终局后拒绝复活) */
export const start_game: ToolDef = {
  name: 'start_game',
  description: '【游戏正式开局】玩家选定场景和难度后,由 AI 调用本工具确认难度并给出初始场景信息。',
  parameters: {
    type: 'object',
    properties: {
      difficulty: { type: 'string', enum: ['简单', '标准', '困难'] },
      sceneName: { type: 'string', description: '开局场景名' },
      sceneDesc: { type: 'string', description: '初始场景一句话简述' },
    },
    required: ['difficulty'],
  },
  executor(state, args) {
    if (state.phase === 'playing') {
      return { state, result: { ok: true } }
    }
    // 终局守卫:已结束的游戏不允许复活——否则 AI 在同一响应批次里
    // [accuse, start_game] 会撤销胜负、重置 AP/负面、导致结局不归档
    if (state.phase === 'final-call') {
      return { state, result: { ok: false, error: '最终决断阶段不能重新开始' } }
    }
    if (state.phase === 'ended') {
      return { state, result: { ok: false, error: '游戏已结束,不能重新开始' } }
    }
    const difficulty = String(args.difficulty ?? '')
    if (difficulty !== '简单' && difficulty !== '标准' && difficulty !== '困难') {
      return { state, result: { ok: false, error: '难度必须是 简单/标准/困难' } }
    }
    // 案件名与地点分离:caseName 由选场景时冻结,start_game 只更新「当前地点」。
    // 之前两者共用一个字段,玩家中途 set_scene 移动后,档案/重玩会把地点名当案件名。
    const sceneName = String(args.sceneName ?? state.sceneName)
    // 案件越大,调查预算越高;难度只做小调整,避免复杂多地点案件被 5 AP 逼死
    const keyCount = state.caseTruth?.keyEvidence.length ?? 0
    const difficultyAdjust = difficulty === '简单' ? 1 : difficulty === '困难' ? -1 : 0
    const maxAp = Math.max(4, Math.min(10, 5 + (keyCount >= 6 ? 2 : keyCount >= 5 ? 1 : 0) + difficultyAdjust))
    return {
      state: {
        ...state,
        phase: 'playing',
        difficulty: difficulty as Difficulty,
        ap: maxAp,
        maxAp,
        negativeImpacts: 0,
        caseName: state.caseName || sceneName || '未命名案件',
        sceneName,
        sceneDesc: String(args.sceneDesc ?? state.sceneDesc),
      },
      result: { ok: true },
    }
  },
}
