/**
 * StageExecutor 接口与注册表。
 *
 * Phase 2 的执行器目录固定为八类:scene / truth / opening / turn / reasoning /
 * accuse / archive / custom。阶段类型 → 执行器 → 是否已接入 PipelineRuntime
 * 的元数据来自 stage-catalog(单一事实源),本文件只负责「实现接口 + 注册实例」。
 *
 * 当前只有 truth 段(truth_generate/truth_confirm/review/revise)与 custom 阶段的执行器在
 * game.ts 中实现并接入 Runtime;其余执行器是明确的「状态机管理」占位,
 * 由游戏状态机固定入口驱动,治理中心只读展示,不能重排伪装成可执行。
 */

import type { StageExecutorId } from './stage-catalog'
import { getStageDef } from './stage-catalog'
import type { PipelineNode } from './stage-registry'
import type { StageExecutorFn } from './pipeline-types'

/** 八类执行器 id(与 StageExecutorId 保持一致,供测试穷举)。 */
export const STAGE_EXECUTOR_IDS: StageExecutorId[] = [
  'scene',
  'truth',
  'opening',
  'turn',
  'reasoning',
  'accuse',
  'archive',
  'custom',
]

export const STAGE_EXECUTOR_LABELS: Record<StageExecutorId, string> = {
  scene: '场景执行器',
  truth: '真相执行器',
  opening: '开局执行器',
  turn: '行动回合执行器',
  reasoning: '推理执行器',
  accuse: '指控执行器',
  archive: '归档执行器',
  custom: '自定义阶段执行器',
}

export type StageExecutorMode = 'runtime' | 'state-machine'

/** 八类执行器的静态档案:同一份表同时供 UI / 测试 / 文档使用。 */
export interface StageExecutorProfile {
  id: StageExecutorId
  name: string
  /** runtime = 已接入 PipelineRuntime;state-machine = 仍由游戏状态机固定入口驱动 */
  mode: StageExecutorMode
  /** 负责的阶段类型 id(见 stage-catalog) */
  stages: string[]
}

export const STAGE_EXECUTOR_PROFILES: Record<StageExecutorId, StageExecutorProfile> = {
  scene: { id: 'scene', name: STAGE_EXECUTOR_LABELS.scene, mode: 'state-machine', stages: ['scene_generate', 'scene_select'] },
  truth: { id: 'truth', name: STAGE_EXECUTOR_LABELS.truth, mode: 'runtime', stages: ['truth_generate', 'truth_confirm', 'truth_review', 'truth_revise'] },
  opening: { id: 'opening', name: STAGE_EXECUTOR_LABELS.opening, mode: 'state-machine', stages: ['opening'] },
  turn: { id: 'turn', name: STAGE_EXECUTOR_LABELS.turn, mode: 'state-machine', stages: ['turn'] },
  reasoning: { id: 'reasoning', name: STAGE_EXECUTOR_LABELS.reasoning, mode: 'state-machine', stages: ['reasoning'] },
  accuse: { id: 'accuse', name: STAGE_EXECUTOR_LABELS.accuse, mode: 'state-machine', stages: ['accuse'] },
  archive: { id: 'archive', name: STAGE_EXECUTOR_LABELS.archive, mode: 'state-machine', stages: ['archive'] },
  custom: { id: 'custom', name: STAGE_EXECUTOR_LABELS.custom, mode: 'runtime', stages: ['custom'] },
}

/** StageExecutor 接口:一种执行器负责一个或多个阶段类型。 */
export interface StageExecutor {
  id: StageExecutorId
  /** 人类可读名称 */
  name: string
  /** 该执行器处理的阶段类型 id(见 stage-catalog) */
  stages: string[]
  /** 执行入口;签名与 Pipeline Runtime 完全一致 */
  execute: StageExecutorFn
}

/** 注册表:按阶段类型解析执行器,并生成 orchestrator 使用的函数表。 */
export class StageExecutorRegistry {
  private readonly items = new Map<StageExecutorId, StageExecutor>()

  constructor(executors: StageExecutor[] = []) {
    for (const executor of executors) this.register(executor)
  }

  register(executor: StageExecutor): this {
    this.items.set(executor.id, executor)
    return this
  }

  get(id: StageExecutorId): StageExecutor | undefined {
    return this.items.get(id)
  }

  /** 节点 → 执行器;未知阶段返回 undefined。 */
  resolve(nodeOrStage: PipelineNode | string): StageExecutor | undefined {
    const stageId = typeof nodeOrStage === 'string' ? nodeOrStage : nodeOrStage.stageId
    const executorId = getStageDef(stageId)?.executor
    return executorId ? this.items.get(executorId) : undefined
  }

  list(): StageExecutor[] {
    return [...this.items.values()]
  }

  /** 生成 runPipeline 需要的 { stageId: fn } 映射(节点 id 也可命中)。 */
  toExecutorMap(): Record<string, StageExecutorFn> {
    const map: Record<string, StageExecutorFn> = {}
    for (const executor of this.items.values()) {
      for (const stageId of executor.stages) map[stageId] = executor.execute
    }
    return map
  }
}

/** 便利:从不完整执行器数组构建运行表(游戏里只需要 truth/custom)。 */
export function createStageExecutorRegistry(executors: StageExecutor[]): StageExecutorRegistry {
  return new StageExecutorRegistry(executors)
}

/** 阶段类型是否已接入 Runtime(唯一事实源在 stage-catalog)。 */
export function isRuntimeExecutableStage(stageId: string): boolean {
  return getStageDef(stageId)?.runtime === true
}

/** 阶段类型对应的执行器 id。 */
export function stageExecutorIdOf(stageId: string): StageExecutorId | undefined {
  return getStageDef(stageId)?.executor
}

/** 阶段类型的执行器展示名(状态机阶段也显示未来由谁接管)。 */
export function stageExecutorLabel(stageId: string): string {
  const id = stageExecutorIdOf(stageId)
  return id ? STAGE_EXECUTOR_PROFILES[id].name : '未知执行器'
}

/** 供 UI 判断是否展示「状态机管理」只读卡片。 */
export function isStateMachineStage(stageId: string): boolean {
  return !isRuntimeExecutableStage(stageId)
}

/** 测试/治理中心用:列出每类执行器当前负责的阶段。 */
export function listExecutorStageBindings(): Array<{ executor: StageExecutorId; stages: string[]; runtime: boolean }> {
  return STAGE_EXECUTOR_IDS.map((executor) => {
    const profile = STAGE_EXECUTOR_PROFILES[executor]
    return { executor, stages: [...profile.stages], runtime: profile.mode === 'runtime' }
  })
}
