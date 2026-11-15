/**
 * Game State Machine ↔ Pipeline Runtime 的暂停/恢复协议(纯逻辑)。
 *
 * 游戏主状态机仍由 GamePhase 驱动固定入口;PipelineRuntime 只负责已接入的
 * 真相段。两者交界处只有两件事:
 * 1. Runtime 返回 waiting 时,把 checkpoint + gate 挂到 session.pipelinePause;
 * 2. 玩家决定后,状态机必须确认 phase 仍停在 truth 阶段(difficulty-select),
 *    再调用 resumeGenerateTruth 恢复;phase 已推进则说明 checkpoint 过期。
 *
 * 本模块不依赖 React/LLM,可被 Node 测试直接导入。
 */

import type { GamePhase } from './types'
import type { HumanGateRequest } from '../governance/pipeline-types'
import type { PipelineCheckpoint } from '../governance/pipeline-runtime'

/** 状态机关注的流程段(比 StageExecutor 更粗,用于 phase 对照)。 */
export type GameFlowStage = 'scene_generate' | 'scene_select' | 'truth' | 'opening' | 'turn' | 'reasoning' | 'accuse' | 'archive'

/** GamePhase → 当前状态机入口所属阶段。 */
export const GAME_PHASE_STAGE: Record<GamePhase, GameFlowStage> = {
  lobby: 'scene_generate',
  'scene-select': 'scene_generate',
  'difficulty-select': 'truth',
  playing: 'turn',
  'final-call': 'accuse',
  ended: 'accuse',
}

export function stageForPhase(phase: GamePhase): GameFlowStage {
  return GAME_PHASE_STAGE[phase]
}

/** Runtime 暂停点:与 GameSession.pipelinePause 同构。 */
export interface PipelinePauseState {
  checkpoint: PipelineCheckpoint
  gate: HumanGateRequest
}

export function isPipelinePaused(session: { pipelinePause?: PipelinePauseState }): boolean {
  return !!session.pipelinePause
}

/**
 * 真相流程只能在 difficulty-select(真相预生成)阶段恢复。
 * 其他 phase 说明状态机已经推进/重开,checkpoint 不再适用。
 */
export function truthResumePhaseError(phase: GamePhase): string | null {
  return phase === 'difficulty-select' ? null : `当前游戏阶段(${phase})不能恢复真相流程;请重新选择难度`
}
