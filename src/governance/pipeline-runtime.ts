/**
 * PipelineRuntime:在 orchestrator 的顺序执行之上补齐「可恢复运行时」。
 *
 * 职责:
 * - 接收 StageExecutorRegistry(或旧式 stageId→fn 表),按拓扑顺序执行;
 * - 执行器返回 waiting 时生成 HumanGateRequest,暂停并保存 checkpoint;
 * - resume(checkpoint, decision) 从暂停节点继续,把玩家决定注入 ctx.human;
 * - 失败时保存 failed checkpoint,retry 可重跑失败节点;
 * - 产出 RunManifest,记录本次运行访问的节点/状态/耗时。
 *
 * 本模块是纯 TypeScript:不依赖 React、不直接读写 localStorage。
 * checkpoint 的持久化由注入的 PipelineCheckpointStore 决定;游戏会话使用
 * 内存 store(会话本身不落盘),治理中心/测试可注入自己的实现。
 */

import {
  runPipeline,
  type PipelineRunResult,
} from './orchestrator'
import {
  createHumanGateRequest,
  type HumanGateDecision,
  type HumanGateRequest,
  type StageExecutorFn,
  type StageRunRecord,
  type StageStatus,
} from './pipeline-types'
import { StageExecutorRegistry, type StageExecutor } from './stage-executors'
import type { PipelineNode, PipelineTopology } from './stage-registry'
import { getStageDef } from './stage-catalog'

/* ---------------- Checkpoint ---------------- */

/** 可 JSON 序列化的阶段记录(去掉 error 原始异常与不可序列化的 output 引用问题)。 */
export interface SerializableStageRunRecord {
  nodeId: string
  stageId: string
  name: string
  status: StageStatus
  message?: string
  output?: unknown
  gate?: HumanGateRequest
  startedAt: number
  durationMs: number
}

export interface PipelineCheckpoint {
  version: 1
  runId: string
  /** 拓扑指纹:恢复前校验,拓扑(prompt/model/顺序/分支)变更后拒绝恢复 */
  topologyFingerprint: string
  status: 'waiting' | 'failed'
  /** status=waiting 时的节点 id */
  waitingAt?: string
  /** status=failed 时的失败节点 id */
  failedAt?: string
  /** 暂停时展示给状态机/UI 的人类闸门 */
  gate?: HumanGateRequest
  visited: string[]
  vars: Record<string, unknown>
  results: Record<string, SerializableStageRunRecord>
  stopBefore?: string[]
  maxSteps?: number
  startedAt: number
  updatedAt: number
}

export interface PipelineCheckpointStore {
  save(checkpoint: PipelineCheckpoint): void
  load(runId?: string): PipelineCheckpoint | null
  clear(runId?: string): void
}

/** 内存 checkpoint store:默认实现;游戏会话/测试使用。 */
export function createMemoryCheckpointStore(initial?: PipelineCheckpoint): PipelineCheckpointStore {
  const map = new Map<string, PipelineCheckpoint>()
  let lastRunId: string | null = null
  if (initial) {
    map.set(initial.runId, initial)
    lastRunId = initial.runId
  }
  return {
    save(checkpoint) {
      map.set(checkpoint.runId, checkpoint)
      lastRunId = checkpoint.runId
    },
    load(runId) {
      if (runId) return map.get(runId) ?? null
      if (lastRunId) return map.get(lastRunId) ?? null
      const values = [...map.values()]
      return values[values.length - 1] ?? null
    },
    clear(runId) {
      if (runId) {
        map.delete(runId)
        if (lastRunId === runId) lastRunId = null
        return
      }
      map.clear()
      lastRunId = null
    },
  }
}

/* ---------------- 拓扑指纹 ---------------- */

function fnv1a(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

/** 影响执行结果的拓扑快照:名称等纯展示字段不参与,避免改名导致恢复失败。 */
export function topologyFingerprint(topology: PipelineTopology): string {
  const nodes = topology.nodes.map((node) => ({
    id: node.id,
    stageId: node.stageId,
    promptId: node.promptId,
    model: node.model ? node.model.profileId + '|' + node.model.model : null,
    params: node.params,
    enabled: node.enabled,
    when: node.when ?? null,
    branches: node.branches.map((branch) => ({ id: branch.id, when: branch.when ?? null, target: branch.target ?? null })),
  }))
  return fnv1a(JSON.stringify(nodes))
}

/* ---------------- 运行结果 ---------------- */

export interface PipelineRunManifestNode {
  nodeId: string
  stageId: string
  name: string
  status: StageStatus
  startedAt: number
  durationMs: number
}

export interface PipelineRunManifest {
  runId: string
  status: PipelineRunResult['status']
  startedAt: number
  updatedAt: number
  visited: string[]
  nodes: PipelineRunManifestNode[]
  error?: string
}

export interface PipelineRuntimeResult extends PipelineRunResult {
  runId: string
  manifest: PipelineRunManifest
  checkpoint: PipelineCheckpoint | null
  /** status=waiting 时的人类闸门 */
  gate?: HumanGateRequest
}

export interface PipelineRuntimeOptions {
  topology: PipelineTopology
  executors: StageExecutorRegistry | StageExecutor[] | Record<string, StageExecutorFn>
  store?: PipelineCheckpointStore
  /** 测试注入时钟 */
  now?: () => number
  /** 自动生成 runId 的前缀 */
  runIdPrefix?: string
}

export interface PipelineRuntimeRunOptions {
  startAt?: string
  stopBefore?: string[]
  maxSteps?: number
  initialVars?: Record<string, unknown>
  initialResults?: Record<string, StageRunRecord>
  initialVisited?: string[]
  /** 显式指定;缺省由 runtime 生成 */
  runId?: string
  throwOnError?: boolean
}

function executorMapOf(input: PipelineRuntimeOptions['executors']): Record<string, StageExecutorFn> {
  if (input instanceof StageExecutorRegistry) return input.toExecutorMap()
  if (Array.isArray(input)) return new StageExecutorRegistry(input).toExecutorMap()
  return { ...input }
}

function cloneJson<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return value
  }
}

function serializeResults(results: Record<string, StageRunRecord>): Record<string, SerializableStageRunRecord> {
  const out: Record<string, SerializableStageRunRecord> = {}
  for (const [key, record] of Object.entries(results)) {
    out[key] = {
      nodeId: record.nodeId,
      stageId: record.stageId,
      name: record.name,
      status: record.status,
      message: record.message,
      output: cloneJson(record.output),
      gate: record.gate ? { ...record.gate } : undefined,
      startedAt: record.startedAt,
      durationMs: record.durationMs,
    }
  }
  return out
}

/** 找出最后一次失败/等待的节点;用于 checkpoint 恢复点。 */
function lastFailedRecord(result: PipelineRunResult): StageRunRecord | undefined {
  const records = Object.values(result.results)
  for (let i = records.length - 1; i >= 0; i--) {
    if (records[i].status === 'failed') return records[i]
  }
  return undefined
}

function nodeOf(topology: PipelineTopology, nodeId: string): PipelineNode | undefined {
  return topology.nodes.find((node) => node.id === nodeId)
}

function fallbackGate(topology: PipelineTopology, nodeId: string, now: () => number): HumanGateRequest {
  const node = nodeOf(topology, nodeId)
  if (node) return { ...createHumanGateRequest(node), createdAt: now() }
  return {
    nodeId,
    stageId: nodeId,
    title: '等待玩家操作',
    input: 'none',
    createdAt: now(),
  }
}

/* ---------------- Runtime ---------------- */

export class PipelineRuntime {
  private readonly topology: PipelineTopology
  private readonly executorMap: Record<string, StageExecutorFn>
  private readonly store: PipelineCheckpointStore
  private readonly now: () => number
  private readonly runIdPrefix: string
  private seq = 0
  private lastRunId: string | null = null

  constructor(options: PipelineRuntimeOptions) {
    this.topology = options.topology
    this.executorMap = executorMapOf(options.executors)
    this.store = options.store ?? createMemoryCheckpointStore()
    this.now = options.now ?? Date.now
    this.runIdPrefix = options.runIdPrefix ?? 'pipe'
  }

  /** 当前拓扑指纹(测试/调试用)。 */
  fingerprint(): string {
    return topologyFingerprint(this.topology)
  }

  /** 读取 checkpoint;不传 runId 时返回最近一次。 */
  loadCheckpoint(runId?: string): PipelineCheckpoint | null {
    return this.store.load(runId)
  }

  clearCheckpoint(runId?: string): void {
    this.store.clear(runId)
  }

  /** 新运行:从拓扑(或 startAt)开始。 */
  async run(options: PipelineRuntimeRunOptions = {}): Promise<PipelineRuntimeResult> {
    const runId = options.runId ?? this.nextRunId()
    const startedAt = this.now()
    const result = await runPipeline(this.topology, this.executorMap, {
      startAt: options.startAt,
      stopBefore: options.stopBefore,
      maxSteps: options.maxSteps,
      initialVars: options.initialVars,
      initialResults: options.initialResults,
      initialVisited: options.initialVisited,
      throwOnError: options.throwOnError,
    })
    return this.afterRun(runId, startedAt, result, {
      stopBefore: options.stopBefore,
      maxSteps: options.maxSteps,
    })
  }

  /**
   * 恢复暂停/失败的流程。
   * - checkpoint 为对象时直接用;为字符串时从 store 按 runId 读取;
   * - decision 会注入 ctx.human;action='cancel' 直接结束运行并清 checkpoint。
   */
  async resume(
    checkpointOrRunId?: PipelineCheckpoint | string,
    decision?: HumanGateDecision,
  ): Promise<PipelineRuntimeResult> {
    const checkpoint = typeof checkpointOrRunId === 'object' && checkpointOrRunId
      ? checkpointOrRunId
      : this.store.load(checkpointOrRunId)
    if (!checkpoint) {
      return this.failureResult('未知运行', this.now(), '没有可恢复的流程检查点')
    }
    const expected = topologyFingerprint(this.topology)
    if (checkpoint.topologyFingerprint !== expected) {
      this.lastRunId = checkpoint.runId
      return this.failureResult(
        checkpoint.runId,
        checkpoint.startedAt,
        '流程拓扑已变更,无法恢复检查点;请重新开始或恢复原拓扑',
      )
    }
    if (decision?.action === 'cancel') {
      // 人类阶段若实现了执行器,交给执行器读取 ctx.human.action === 'cancel' 决定业务错误;
      // 这样 HumanGate 的取消语义(如“玩家取消了真相确认”)不会被库层统一文案覆盖。
      const waitingNode = checkpoint.waitingAt ? nodeOf(this.topology, checkpoint.waitingAt) : undefined
      const waitingStageId = waitingNode?.stageId ?? checkpoint.gate?.stageId
      const waitingExecutor = checkpoint.waitingAt
        ? this.executorMap[checkpoint.waitingAt] ?? (waitingStageId ? this.executorMap[waitingStageId] : undefined)
        : undefined
      if (!waitingExecutor || getStageDef(waitingStageId ?? '')?.kind !== 'human') {
        this.store.clear(checkpoint.runId)
        this.lastRunId = checkpoint.runId
        return this.failureResult(checkpoint.runId, checkpoint.startedAt, '玩家取消了流程')
      }
    }
    const startAt = checkpoint.waitingAt ?? checkpoint.failedAt ?? checkpoint.visited[checkpoint.visited.length - 1]
    if (!startAt) {
      this.store.clear(checkpoint.runId)
      return this.failureResult(checkpoint.runId, checkpoint.startedAt, '检查点没有可恢复的节点')
    }
    const result = await runPipeline(this.topology, this.executorMap, {
      startAt,
      stopBefore: checkpoint.stopBefore,
      maxSteps: checkpoint.maxSteps,
      initialVars: checkpoint.vars,
      initialResults: checkpoint.results as unknown as Record<string, StageRunRecord>,
      initialVisited: checkpoint.visited,
      human: decision ? { ...decision, decidedAt: decision.decidedAt ?? this.now() } : undefined,
    })
    return this.afterRun(checkpoint.runId, checkpoint.startedAt, result, {
      stopBefore: checkpoint.stopBefore,
      maxSteps: checkpoint.maxSteps,
    })
  }

  /** 重试失败节点(不注入玩家决定)。 */
  async retry(checkpointOrRunId?: PipelineCheckpoint | string): Promise<PipelineRuntimeResult> {
    return this.resume(checkpointOrRunId)
  }

  private nextRunId(): string {
    this.seq++
    return this.runIdPrefix + '-' + this.now().toString(36) + '-' + this.seq
  }

  private failureResult(runId: string, startedAt: number, error: string): PipelineRuntimeResult {
    const now = this.now()
    return {
      runId,
      status: 'failed',
      visited: [],
      results: {},
      context: { vars: {}, results: {} },
      error,
      manifest: { runId, status: 'failed', startedAt, updatedAt: now, visited: [], nodes: [], error },
      checkpoint: null,
    }
  }

  private afterRun(
    runId: string,
    startedAt: number,
    result: PipelineRunResult,
    options: { stopBefore?: string[]; maxSteps?: number },
  ): PipelineRuntimeResult {
    const updatedAt = this.now()
    this.lastRunId = runId
    let checkpoint: PipelineCheckpoint | null = null
    let gate: HumanGateRequest | undefined

    if (result.status === 'waiting' && result.waitingAt) {
      const record = result.results[result.waitingAt]
      gate = record?.gate ?? fallbackGate(this.topology, result.waitingAt, this.now)
      checkpoint = {
        version: 1,
        runId,
        topologyFingerprint: topologyFingerprint(this.topology),
        status: 'waiting',
        waitingAt: result.waitingAt,
        gate,
        visited: [...result.visited],
        vars: cloneJson(result.context.vars),
        results: serializeResults(result.results),
        stopBefore: options.stopBefore,
        maxSteps: options.maxSteps,
        startedAt,
        updatedAt,
      }
      this.store.save(checkpoint)
    } else if (result.status === 'failed') {
      const failed = lastFailedRecord(result)
      const failedAt = failed?.nodeId ?? result.visited[result.visited.length - 1]
      checkpoint = {
        version: 1,
        runId,
        topologyFingerprint: topologyFingerprint(this.topology),
        status: 'failed',
        failedAt,
        visited: [...result.visited],
        vars: cloneJson(result.context.vars),
        results: serializeResults(result.results),
        stopBefore: options.stopBefore,
        maxSteps: options.maxSteps,
        startedAt,
        updatedAt,
      }
      this.store.save(checkpoint)
    } else {
      this.store.clear(runId)
    }

    const nodes = Object.values(result.results).map((record) => ({
      nodeId: record.nodeId,
      stageId: record.stageId,
      name: record.name,
      status: record.status,
      startedAt: record.startedAt,
      durationMs: record.durationMs,
    }))
    return {
      ...result,
      runId,
      gate,
      checkpoint,
      manifest: {
        runId,
        status: result.status,
        startedAt,
        updatedAt,
        visited: [...result.visited],
        nodes,
        error: result.error,
      },
    }
  }

  /** 最近一次运行的 runId(没有运行过时 null);供调用方取 checkpoint。 */
  get lastRun(): string | null {
    return this.lastRunId
  }
}

/** 便利:从执行器数组创建 runtime。 */
export function createPipelineRuntime(options: PipelineRuntimeOptions): PipelineRuntime {
  return new PipelineRuntime(options)
}

/** 阶段显示名(默认 gate 的标题来源)。 */
export function stageLabelOf(stageId: string): string {
  return getStageDef(stageId)?.name ?? stageId
}
