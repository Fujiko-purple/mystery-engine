/**
 * Pipeline Runtime 共享类型(纯类型 + 无依赖工厂)。
 *
 * 单独成文件是为了打破循环依赖:
 * - orchestrator 只依赖本文件的执行结果/条件上下文类型;
 * - pipeline-runtime 依赖 orchestrator + 本文件的 checkpoint/人类闸门类型;
 * - stage-executors 依赖本文件的 StageExecutorFn;
 * 三者都不会反向依赖 engine/game.ts 或 React。
 */

import type { PipelineNode } from './stage-registry'

/** 单个阶段的执行状态。 */
export type StageStatus = 'ok' | 'failed' | 'skipped' | 'waiting'

/** 人类闸门的输入形态(UI 据此渲染按钮/输入框)。 */
export type HumanGateInput = 'none' | 'text' | 'choice'

export interface HumanGateOption {
  id: string
  label: string
  description?: string
}

/** 执行器暂停时提交的闸门描述;nodeId/stageId 由 runtime 补齐。 */
export interface HumanGateRequestInit {
  title?: string
  description?: string
  input?: HumanGateInput
  options?: HumanGateOption[]
  /** 只读上下文快照(必须可 JSON 序列化,供 UI 展示) */
  context?: Record<string, unknown>
}

/** 运行时暂停点:Game State Machine / UI 看到它就知道该让玩家做什么。 */
export interface HumanGateRequest {
  nodeId: string
  stageId: string
  title: string
  description?: string
  input: HumanGateInput
  options?: HumanGateOption[]
  context?: Record<string, unknown>
  createdAt: number
}

/** 玩家对闸门的回應;resume 时注入 OrchestratorContext.human。 */
export interface HumanGateDecision {
  action: 'submit' | 'cancel'
  input?: unknown
  decidedAt?: number
}

/** 一次阶段执行的审计记录(保存在 OrchestratorContext.results)。 */
export interface StageRunRecord {
  nodeId: string
  stageId: string
  name: string
  status: StageStatus
  message?: string
  output?: unknown
  /** 失败时的原始异常,便于生成 TruthError 等业务错误(不进入 checkpoint 序列化) */
  error?: unknown
  /** status=waiting 时的闸门描述 */
  gate?: HumanGateRequest
  startedAt: number
  durationMs: number
}

/** 执行器返回值。 */
export interface StageExecution {
  status: StageStatus
  output?: unknown
  message?: string
  /** 合并进 OrchestratorContext.vars(可写 review.pass 等) */
  vars?: Record<string, unknown>
  /** status=waiting 时描述要让玩家做的选择 */
  gate?: HumanGateRequestInit
}

export type StageExecutorFn = (
  node: PipelineNode,
  ctx: OrchestratorContext,
) => StageExecution | Promise<StageExecution>

/** 阶段执行上下文:vars 供条件分支读取;results 按节点记录;human 只在恢复时存在。 */
export interface OrchestratorContext {
  vars: Record<string, unknown>
  results: Record<string, StageRunRecord>
  /** resume(decision) 注入的玩家选择;首次执行时为 undefined。 */
  human?: HumanGateDecision
  [key: string]: unknown
}

/** 补齐 nodeId/stageId/createdAt;执行器只提供 title/input/options 等。 */
export function createHumanGateRequest(
  node: Pick<PipelineNode, 'id' | 'stageId' | 'name'>,
  init: HumanGateRequestInit = {},
): HumanGateRequest {
  return {
    nodeId: node.id,
    stageId: node.stageId,
    title: init.title || '等待玩家操作',
    description: init.description,
    input: init.input ?? 'none',
    options: init.options,
    context: init.context,
    createdAt: Date.now(),
  }
}
