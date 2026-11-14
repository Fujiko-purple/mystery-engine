/**
 * 流程编排器:按治理中心的拓扑顺序执行阶段,支持条件跳过、条件分支、循环保护、
 * human 阶段暂停,以及把每个阶段的执行结果写回上下文供后续条件引用。
 *
 * 执行器由调用方注入(engine/game.ts 提供真相阶段实现,测试可注入 fake),
 * 因此本模块是纯逻辑、零 React/LLM 依赖。
 */

import { getStageDef } from './stage-catalog'
import {
  END_NODE,
  type ConditionOperator,
  type PipelineNode,
  type PipelineTopology,
  type StageBranch,
  type StageCondition,
} from './stage-registry'
import {
  createHumanGateRequest,
  type HumanGateDecision,
  type HumanGateRequestInit,
  type OrchestratorContext,
  type StageExecution,
  type StageExecutorFn,
  type StageRunRecord,
} from './pipeline-types'

export type {
  HumanGateDecision,
  HumanGateRequest,
  HumanGateRequestInit,
  OrchestratorContext,
  StageExecution,
  StageExecutorFn,
  StageRunRecord,
  StageStatus,
} from './pipeline-types'

/** 旧名兼容:阶段执行函数(新代码请优先使用 StageExecutor 接口 + StageExecutorRegistry)。 */
export type StageExecutor = StageExecutorFn

export interface PipelineRunOptions {
  /** 从哪个节点开始(节点 id 或阶段类型 id);默认第一个节点 */
  startAt?: string
  /** 执行到这些节点之前停止(节点 id 或阶段类型 id) */
  stopBefore?: string[]
  /** 最大执行步数,防分支成环;默认 100 */
  maxSteps?: number
  initialVars?: Record<string, unknown>
  /** 恢复执行时回填的节点结果(来自 checkpoint) */
  initialResults?: Record<string, StageRunRecord>
  /** 恢复执行时回填的访问轨迹(来自 checkpoint) */
  initialVisited?: string[]
  /** 恢复执行时注入的玩家决定(执行器通过 ctx.human 读取) */
  human?: HumanGateDecision
  /** 执行器抛错且没有可用分支时,是否把异常继续抛出(默认 false,记录为 failed) */
  throwOnError?: boolean
}

export interface PipelineRunResult {
  status: 'completed' | 'failed' | 'waiting' | 'loop'
  visited: string[]
  results: Record<string, StageRunRecord>
  context: OrchestratorContext
  waitingAt?: string
  error?: string
}

export function createOrchestratorContext(
  initialVars: Record<string, unknown> = {},
  initialResults: Record<string, StageRunRecord> = {},
  human?: HumanGateDecision,
): OrchestratorContext {
  return { vars: { ...initialVars }, results: { ...initialResults }, human }
}

const OPERATORS: ConditionOperator[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'truthy', 'falsy', 'exists']

function isConditionOperator(value: string): value is ConditionOperator {
  return (OPERATORS as string[]).includes(value)
}

/** 读取点路径变量:ctx.vars 优先,其次 ctx;stages.<nodeId>.<field> 直接读执行结果。 */
export function readVariable(ctx: OrchestratorContext, path: string): unknown {
  const parts = String(path ?? '').split('.').filter(Boolean)
  if (parts.length === 0) return undefined
  if (parts[0] === 'stages' || parts[0] === 'stage') {
    const key = parts[1]
    if (!key) return undefined
    const record =
      ctx.results[key] ??
      Object.values(ctx.results).find((r) => r.nodeId === key || r.stageId === key)
    let cur: unknown = record
    for (const part of parts.slice(2)) {
      if (cur === null || cur === undefined) return undefined
      cur = (cur as Record<string, unknown>)[part]
    }
    return cur
  }
  const root: Record<string, unknown> = { ...ctx, ...ctx.vars }
  if (parts[0] === 'vars') parts.shift()
  let cur: unknown = root
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

function looseEqual(actual: unknown, expected: unknown): boolean {
  if (actual === undefined || actual === null) return expected === undefined || expected === null
  if (typeof actual === 'boolean') {
    if (expected === 'true') return actual === true
    if (expected === 'false') return actual === false
    return actual === expected
  }
  if (typeof actual === 'number') {
    const num = typeof expected === 'number' ? expected : Number(expected)
    return Number.isFinite(num) && actual === num
  }
  return String(actual) === String(expected ?? '')
}

function numeric(value: unknown): number {
  return typeof value === 'number' ? value : Number(value)
}

/** 条件求值:无效/空变量视为 true(不阻塞流程);未知运算符返回 false。 */
export function evaluateCondition(condition: StageCondition | undefined, ctx: OrchestratorContext): boolean {
  if (!condition) return true
  if (!condition.variable || !isConditionOperator(condition.operator)) return true
  const actual = readVariable(ctx, condition.variable)
  switch (condition.operator) {
    case 'exists':
      return actual !== undefined && actual !== null
    case 'truthy':
      return Boolean(actual)
    case 'falsy':
      return !actual
    case 'eq':
      return looseEqual(actual, condition.value)
    case 'neq':
      return !looseEqual(actual, condition.value)
    case 'gt':
      return numeric(actual) > numeric(condition.value)
    case 'gte':
      return numeric(actual) >= numeric(condition.value)
    case 'lt':
      return numeric(actual) < numeric(condition.value)
    case 'lte':
      return numeric(actual) <= numeric(condition.value)
    default:
      return false
  }
}

/** 选第一条命中的分支;没有命中返回 undefined(顺序流转),命中结束返回 END_NODE。 */
export function chooseBranch(node: PipelineNode, ctx: OrchestratorContext): string | undefined {
  for (const branch of node.branches as StageBranch[]) {
    if (!branch.when || evaluateCondition(branch.when, ctx)) return branch.target || END_NODE
  }
  return undefined
}

function findNodeIndex(topology: PipelineTopology, idOrStageId: string): number {
  return topology.nodes.findIndex((n) => n.id === idOrStageId) >= 0
    ? topology.nodes.findIndex((n) => n.id === idOrStageId)
    : topology.nodes.findIndex((n) => n.stageId === idOrStageId)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 阶段等待记录:执行器没给 gate 时用默认标题;给了则补齐 nodeId/stageId。 */
function waitingGate(node: PipelineNode, init?: HumanGateRequestInit) {
  return createHumanGateRequest(node, init)
}

/**
 * 顺序执行拓扑。
 *
 * 语义:
 * - enabled=false / when 不满足 → skipped,继续顺序下一节点;
 * - executor 返回 failed → 先尝试分支(可跳到修正阶段),无分支则终止 failed;
 * - executor 返回 waiting(human 阶段)→ 暂停,等待下一次从该节点恢复;
 * - branches 按数组顺序求值,第一条命中者生效;target 为 __end__/null 表示结束;
 * - 无命中的分支 → 顺序进入下一节点;
 * - 循环超过 maxSteps → status=loop(防止条件分支成死循环)。
 */
export async function runPipeline(
  topology: PipelineTopology,
  executors: Record<string, StageExecutor>,
  options: PipelineRunOptions = {},
): Promise<PipelineRunResult> {
  const ctx = createOrchestratorContext(options.initialVars, options.initialResults, options.human)
  const visited: string[] = [...(options.initialVisited ?? [])]
  const maxSteps = options.maxSteps ?? 100
  let idx = 0
  if (options.startAt) {
    idx = findNodeIndex(topology, options.startAt)
    if (idx < 0) {
      return { status: 'failed', visited, results: ctx.results, context: ctx, error: `起始阶段不存在: ${options.startAt}` }
    }
  }
  let steps = 0

  while (idx >= 0 && idx < topology.nodes.length) {
    if (++steps > maxSteps) {
      return { status: 'loop', visited, results: ctx.results, context: ctx, error: `流程执行超过 ${maxSteps} 步(可能存在分支循环)` }
    }
    const node = topology.nodes[idx]
    if (options.stopBefore?.some((s) => s === node.id || s === node.stageId)) {
      return { status: 'completed', visited, results: ctx.results, context: ctx }
    }
    visited.push(node.id)

    if (!node.enabled) {
      ctx.results[node.id] = {
        nodeId: node.id, stageId: node.stageId, name: node.name ?? node.stageId,
        status: 'skipped', message: '阶段已停用', startedAt: Date.now(), durationMs: 0,
      }
      idx++
      continue
    }
    if (node.when && !evaluateCondition(node.when, ctx)) {
      ctx.results[node.id] = {
        nodeId: node.id, stageId: node.stageId, name: node.name ?? node.stageId,
        status: 'skipped', message: '进入条件不满足', startedAt: Date.now(), durationMs: 0,
      }
      idx++
      continue
    }

    const executor = executors[node.id] ?? executors[node.stageId]
    if (!executor) {
      const startedAt = Date.now()
      if (getStageDef(node.stageId)?.kind === 'human') {
        ctx.results[node.id] = {
          nodeId: node.id, stageId: node.stageId, name: node.name ?? node.stageId,
          status: 'waiting', message: '等待玩家操作', gate: waitingGate(node), startedAt, durationMs: 0,
        }
        return { status: 'waiting', visited, results: ctx.results, context: ctx, waitingAt: node.id }
      }
      ctx.results[node.id] = {
        nodeId: node.id, stageId: node.stageId, name: node.name ?? node.stageId,
        status: 'skipped', message: '没有执行器(程序阶段)', startedAt, durationMs: 0,
      }
      idx++
      continue
    }

    const startedAt = Date.now()
    let execution: StageExecution
    try {
      execution = await executor(node, ctx)
    } catch (error) {
      execution = { status: 'failed', message: errorMessage(error), vars: undefined }
      const record: StageRunRecord = {
        nodeId: node.id, stageId: node.stageId, name: node.name ?? node.stageId,
        status: 'failed', message: execution.message, error, startedAt, durationMs: Date.now() - startedAt,
      }
      ctx.results[node.id] = record
      const branchTarget = chooseBranch(node, ctx)
      if (branchTarget && branchTarget !== END_NODE) {
        const targetIdx = findNodeIndex(topology, branchTarget)
        if (targetIdx < 0) {
          return { status: 'failed', visited, results: ctx.results, context: ctx, error: `分支目标不存在: ${branchTarget}` }
        }
        idx = targetIdx
        continue
      }
      if (options.throwOnError) throw error
      return { status: 'failed', visited, results: ctx.results, context: ctx, error: execution.message }
    }

    const record: StageRunRecord = {
      nodeId: node.id,
      stageId: node.stageId,
      name: node.name ?? node.stageId,
      status: execution.status,
      message: execution.message,
      output: execution.output,
      gate: execution.status === 'waiting' ? waitingGate(node, execution.gate) : undefined,
      startedAt,
      durationMs: Date.now() - startedAt,
    }
    ctx.results[node.id] = record
    if (execution.vars) Object.assign(ctx.vars, execution.vars)

    if (execution.status === 'waiting') {
      return { status: 'waiting', visited, results: ctx.results, context: ctx, waitingAt: node.id }
    }

    const branchTarget = chooseBranch(node, ctx)
    if (branchTarget === END_NODE) {
      return { status: execution.status === 'failed' ? 'failed' : 'completed', visited, results: ctx.results, context: ctx, error: execution.status === 'failed' ? execution.message : undefined }
    }
    if (branchTarget) {
      const targetIdx = findNodeIndex(topology, branchTarget)
      if (targetIdx < 0) {
        return { status: 'failed', visited, results: ctx.results, context: ctx, error: `分支目标不存在: ${branchTarget}` }
      }
      idx = targetIdx
      continue
    }
    if (execution.status === 'failed') {
      return { status: 'failed', visited, results: ctx.results, context: ctx, error: execution.message }
    }
    idx++
  }

  return { status: 'completed', visited, results: ctx.results, context: ctx }
}
