/**
 * 状态机入口:applyTool(从工具注册表查执行器)+ 回合收尾检查
 * 工具执行器已插件化到 src/engine/tools/ 各文件,注册表(index.ts)统一派生 EXECUTORS。
 * 共享函数(createInitialState/validateTruth 等)下沉到 tools/shared.ts。
 */

import type { GameState, ToolCall, ToolResult } from './types'
import { EXECUTORS } from './tools'
import { enforceHardRules } from './tools/shared'
// re-export:外部(store/game/edge-test)仍从 ./state 引 createInitialState
export { createInitialState } from './tools/shared'

/** 入口:执行工具调用 + 硬规则检查 */
export function applyTool(state: GameState, call: ToolCall): { state: GameState; result: ToolResult } {
  // 终局后唯一允许的工具是后日谈配图;其余工具不能改状态/回合
  if (state.phase === 'ended' && call.name !== 'add_scene_image') {
    return { state, result: { ok: false, error: '游戏已结束,不再执行工具' } }
  }
  if (state.phase === 'final-call' && !['feedback_mind_palace', 'accuse', 'add_scene_image'].includes(call.name)) {
    return { state, result: { ok: false, error: '最终决断阶段只能推理或最终指控' } }
  }
  const executor = EXECUTORS[call.name]
  if (!executor) return { state, result: { ok: false, error: `未知工具:${call.name}` } }
  const { state: next, result } = executor(state, call.args)
  if (!result.ok) return { state, result }
  return { state: enforceHardRules(next), result }
}

/**
 * 回合收尾的 AP 耗尽检查(由 runTurn 在回合结束时调用)
 * 注意:必须在「最终 AP」上判定——若在工具中途检查,回合内先 spend_ap 扣到 0、
 * 随后 award_ap 加回来(1→0→2)会误触发「行动点已耗尽」弹窗且不撤销(实测 bug)
 */
export function checkApExhausted(state: GameState): GameState {
  if (state.ap <= 0 && state.phase === 'playing' && !state.mindPalace.accuseAvailable) {
    return {
      ...state,
      phase: 'final-call',
      ap: 0,
      mindPalace: {
        ...state.mindPalace,
        accuseAvailable: true,
        // 文案按案件形态适配(凶案=指认凶手;无凶手=揭示真相)
        feedback:
          state.mindPalace.feedback ||
          (state.caseTruth?.murderer
            ? '行动点已耗尽。这是你的最后机会:请给出完整的推理(凶手 / 手法 / 决定性证据)。正确则胜利,错误则案件就此终结。'
            : '行动点已耗尽。这是你的最后机会:请给出完整的结论(真相 / 关键依据)。正确则胜利,错误则案件就此终结。'),
      },
    }
  }
  // AP 恢复(如 award_ap):从 final-call 回到 playing;
  // 解除指控闩锁——除非推理已 complete(完备后持续开放指控入口)
  if (state.ap > 0 && state.phase === 'final-call') {
    return { ...state, phase: 'playing', mindPalace: { ...state.mindPalace, accuseAvailable: false } }
  }
  if (state.ap > 0 && state.mindPalace.accuseAvailable && state.mindPalace.mode !== 'complete') {
    return { ...state, mindPalace: { ...state.mindPalace, accuseAvailable: false } }
  }
  return state
}

/**
 * 回合结束收尾:清除本轮临时标记(🔔 新增、🎯 奖励、⚠️ 警告)
 * isNew 语义 = 「本轮新增」——每回合清除,高亮只属于当轮
 * (用户确认:高亮持续到下一批会让玩家分不清新旧)。
 * 注意:lastReward/lastWarning 保留到下一回合开始才清(由 store 的 wrap 清),
 * 否则回放/归档的历史条目永远拿不到当轮的奖励与警告(实测 reward 恒为 null)
 */
export function clearTurnFlags(state: GameState): GameState {
  return {
    ...state,
    clues: state.clues.map((c) => ({ ...c, isNew: false })),
    suspicions: state.suspicions.map((s) => ({ ...s, isNew: false })),
    clueLinks: state.clueLinks.map((l) => ({ ...l, isNew: false })),
    easterEggs: [], // 彩蛋事件只在当轮显示
    scenePrompt: '', // 场景画面提示词由 store 回合收尾消费,残余下回合清除
  }
}
