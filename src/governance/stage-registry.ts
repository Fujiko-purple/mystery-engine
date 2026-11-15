/**
 * 流程拓扑注册表:阶段实例的增删/重排/条件/分支 + 每个阶段的 prompt/model/参数绑定。
 *
 * 设计:
 * - StageDef(阶段类型目录)来自 stage-catalog.ts,只读;
 * - PipelineNode 是用户可编辑的「阶段实例」,保存 id/stageId/promptId/model/params/
 *   enabled/when/branches;
 * - PipelineTopology 持久化到 localStorage,默认拓扑 = 现有流程(行为不变);
 * - 旧版 mystery-pipeline-config(enabled 表)自动迁移为节点 enabled。
 *
 * 本模块不依赖 React,可在 Node 测试中直接使用;所有编辑函数都是纯函数(返回新对象)。
 */

import {
  CUSTOM_STAGE_ID,
  STAGE_CATALOG,
  getStageDef,
  type StageDef,
  type StageKind,
  type StageSegment,
} from './stage-catalog'
import {
  getLlmConfigForChoice,
  getLlmStageParams,
  loadLlmProfiles,
  resolveLlmChoice,
  type LlmConfig,
  type LlmModelChoice,
  type LlmStageParams,
} from '../config'

/* ---------------- 条件与分支 ---------------- */

export type ConditionOperator = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'truthy' | 'falsy' | 'exists'

export interface StageCondition {
  /** 点路径,如 review.pass / stages.truth_review.status / state.turnCount */
  variable: string
  operator: ConditionOperator
  value?: string | number | boolean | null
}

export interface StageBranch {
  id: string
  /** 空 = 默认分支(按数组顺序,第一条命中者生效) */
  when?: StageCondition
  /** 目标节点 id;END_NODE/null 表示结束流程 */
  target: string | null
}

/* ---------------- 拓扑 ---------------- */

export interface PipelineNode {
  /** 节点实例 id(默认与 stageId 相同;重复添加时自动加后缀) */
  id: string
  /** 阶段类型 id(见 stage-catalog) */
  stageId: string
  /** 显示名覆盖(空 = 用阶段目录名称) */
  name?: string
  /** 绑定的提示词 id */
  promptId: string
  /** 绑定的模型(null = 继承阶段路由 → 角色 → 全局选择) */
  model: LlmModelChoice | null
  /** 阶段级生成参数(覆盖 LlmRouting.params) */
  params: LlmStageParams
  enabled: boolean
  /** 进入条件;不满足则跳过本阶段 */
  when?: StageCondition
  /** 执行后的条件分支;都不命中则顺序进入下一节点 */
  branches: StageBranch[]
}

export interface PipelineTopology {
  version: 2
  nodes: PipelineNode[]
}

export const TOPOLOGY_STORAGE_KEY = 'mystery-pipeline-topology'
export const LEGACY_ENABLED_KEY = 'mystery-pipeline-config'
export const END_NODE = '__end__'

const OPERATORS: ConditionOperator[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'truthy', 'falsy', 'exists']

/* ---------------- 默认拓扑 ---------------- */

function defaultBranch(id: string, target: string, when?: StageCondition): StageBranch {
  return when ? { id, when, target } : { id, target }
}

export function createDefaultNode(stageId: string, id = stageId): PipelineNode {
  const def = getStageDef(stageId)
  return {
    id,
    stageId,
    promptId: def?.promptId ?? '',
    model: null,
    params: {},
    enabled: true,
    branches: [],
  }
}

/**
 * 默认拓扑 = 现有真相流程:
 * truth_generate → truth_confirm(默认停用) → truth_review(FAIL → truth_revise;PASS → 结束) → truth_revise(成功 → 结束)。
 * 审查/修正可通过节点 enabled=false 停用,与旧 isStageEnabled 行为一致。
 */
export function createDefaultPipeline(): PipelineTopology {
  const nodes: PipelineNode[] = STAGE_CATALOG.map((def) => createDefaultNode(def.id))
  const confirm = nodes.find((n) => n.stageId === 'truth_confirm')
  if (confirm) {
    // HumanGate 是可选治理能力:默认停用,保持旧流程完全不变。
    confirm.enabled = false
  }
  const review = nodes.find((n) => n.stageId === 'truth_review')
  if (review) {
    review.branches = [
      defaultBranch('branch-review-fail', 'truth_revise', { variable: 'review.pass', operator: 'eq', value: false }),
      defaultBranch('branch-review-pass', END_NODE, { variable: 'review.pass', operator: 'eq', value: true }),
    ]
  }
  const revise = nodes.find((n) => n.stageId === 'truth_revise')
  if (revise) {
    // 只有审查失败才进入修正;审查停用时 review.pass 初始为 true,自动跳过。
    revise.when = { variable: 'review.pass', operator: 'eq', value: false }
    revise.branches = [defaultBranch('branch-revise-ok', END_NODE, { variable: 'review.pass', operator: 'eq', value: true })]
  }
  return { version: 2, nodes }
}

/* ---------------- 归一化 ---------------- */

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function normalizeParams(raw: unknown): LlmStageParams {
  if (!raw || typeof raw !== 'object') return {}
  const src = raw as Record<string, unknown>
  const params: LlmStageParams = {}
  if (typeof src.temperature === 'number' && Number.isFinite(src.temperature) && src.temperature >= 0) params.temperature = src.temperature
  if (typeof src.maxTokens === 'number' && Number.isFinite(src.maxTokens) && src.maxTokens >= 1) params.maxTokens = Math.round(src.maxTokens)
  return params
}

function normalizeModel(raw: unknown): LlmModelChoice | null {
  if (!raw) return null
  if (typeof raw === 'string') {
    const [profileId, model] = raw.split('|')
    return profileId && model ? { profileId, model } : null
  }
  if (typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const profileId = asString(src.profileId).trim()
  const model = asString(src.model).trim()
  return profileId && model ? { profileId, model } : null
}

export function normalizeCondition(raw: unknown): StageCondition | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const src = raw as Record<string, unknown>
  const variable = asString(src.variable).trim()
  const operator = asString(src.operator) as ConditionOperator
  if (!variable || !OPERATORS.includes(operator)) return undefined
  const value = src.value
  if (operator === 'truthy' || operator === 'falsy' || operator === 'exists') {
    return { variable, operator }
  }
  if (value === undefined) return { variable, operator, value: null }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return { variable, operator, value }
  }
  return { variable, operator, value: String(value) }
}

function normalizeBranch(raw: unknown, index: number): StageBranch | null {
  if (!raw || typeof raw !== 'object') return null
  const src = raw as Record<string, unknown>
  const target = asString(src.target).trim() || null
  return {
    id: asString(src.id).trim() || `branch-${index + 1}`,
    when: normalizeCondition(src.when),
    target,
  }
}

const SEGMENT_ORDER: StageSegment[] = ['setup', 'truth', 'play', 'end']
const CATALOG_ORDER = new Map(STAGE_CATALOG.map((def, index) => [def.id, index]))

/**
 * 归一化节点顺序:
 * - truth 段(PipelineRuntime 可执行区间)保持用户相对顺序,且必须连续;
 * - 其余状态机阶段按阶段目录固定顺序排列——UI 不可重排,持久化层也不接受伪造顺序。
 * 这样旧版本里被拖到 opening 之后的 custom 节点会被移回真相段,画布与真实执行一致。
 */
function canonicalizePipelineOrder(nodes: PipelineNode[]): PipelineNode[] {
  const ordered: PipelineNode[] = []
  for (const segment of SEGMENT_ORDER) {
    const group = nodes.filter((node) => (getStageDef(node.stageId)?.segment ?? 'truth') === segment)
    if (segment === 'truth') {
      ordered.push(...group)
    } else {
      ordered.push(...group.sort((a, b) => (CATALOG_ORDER.get(a.stageId) ?? 999) - (CATALOG_ORDER.get(b.stageId) ?? 999)))
    }
  }
  return ordered
}

/** 把任意持久化/旧版数据归一化为可执行拓扑;未知阶段类型会被丢弃。 */
export function normalizePipelineTopology(raw: unknown): PipelineTopology {
  if (!raw || typeof raw !== 'object') return createDefaultPipeline()
  const src = raw as Record<string, unknown>
  const rawNodes = Array.isArray(raw) ? raw : src.nodes
  if (!Array.isArray(rawNodes)) return createDefaultPipeline()

  const nodes: PipelineNode[] = []
  const usedIds = new Set<string>()
  for (const item of rawNodes) {
    if (!item || typeof item !== 'object') continue
    const rawNode = item as Record<string, unknown>
    const stageId = asString(rawNode.stageId).trim() || asString(rawNode.id).trim()
    const def = getStageDef(stageId)
    if (!def) continue
    let id = asString(rawNode.id).trim() || stageId
    if (usedIds.has(id)) {
      let n = 2
      while (usedIds.has(`${id}-${n}`)) n++
      id = `${id}-${n}`
    }
    usedIds.add(id)
    const promptId = rawNode.promptId === undefined ? def.promptId : asString(rawNode.promptId)
    nodes.push({
      id,
      stageId,
      name: asString(rawNode.name).trim() || undefined,
      promptId,
      model: normalizeModel(rawNode.model),
      params: normalizeParams(rawNode.params),
      enabled: rawNode.enabled !== false,
      when: normalizeCondition(rawNode.when),
      branches: [],
    })
  }

  const ids = new Set(nodes.map((n) => n.id))
  // 第二遍:分支目标必须存在(或 END);目标被删除时丢弃该分支,回退到顺序流转。
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const item of rawNodes) {
    if (!item || typeof item !== 'object') continue
    const rawNode = item as Record<string, unknown>
    const rawId = asString(rawNode.id).trim() || asString(rawNode.stageId).trim()
    const node = byId.get(rawId)
    if (!node || !Array.isArray(rawNode.branches)) continue
    node.branches = rawNode.branches
      .map((b, i) => normalizeBranch(b, i))
      .filter((b): b is StageBranch => !!b && (b.target === null || b.target === END_NODE || ids.has(b.target)))
  }

  return { version: 2, nodes: canonicalizePipelineOrder(nodes) }
}

/* ---------------- 持久化 ---------------- */

export interface LoadPipelineOptions {
  /** 测试/Node 环境可注入存储;默认 localStorage */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

function readLegacyEnabled(storage: Pick<Storage, 'getItem'>): Record<string, boolean> {
  try {
    const raw = storage.getItem(LEGACY_ENABLED_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as { enabled?: Record<string, boolean> }
    return parsed.enabled ?? {}
  } catch {
    return {}
  }
}

/** 读取拓扑:有持久化数据用归一化结果;否则默认拓扑 + 旧 enabled 配置迁移。 */
export function loadPipelineTopology(options: LoadPipelineOptions = {}): PipelineTopology {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  if (!storage) return createDefaultPipeline()
  try {
    const raw = storage.getItem(TOPOLOGY_STORAGE_KEY)
    if (raw) return normalizePipelineTopology(JSON.parse(raw))
  } catch {
    /* 损坏数据回退默认 */
  }
  const topology = createDefaultPipeline()
  const enabled = readLegacyEnabled(storage)
  for (const node of topology.nodes) {
    if (enabled[node.stageId] === false) node.enabled = false
  }
  return topology
}

/** 保存拓扑(归一化后写入);派发 pipeline-changed,治理中心/引擎下一回合生效。 */
export function savePipelineTopology(topology: PipelineTopology, options: LoadPipelineOptions = {}): PipelineTopology {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  const normalized = normalizePipelineTopology(topology)
  try {
    storage?.setItem(TOPOLOGY_STORAGE_KEY, JSON.stringify(normalized))
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pipeline-changed'))
  } catch {
    /* 存储不可用时静默失败(内存态仍由调用方持有) */
  }
  return normalized
}

/** 恢复默认流程(删除持久化键;旧 enabled 配置也不再生效)。 */
export function resetPipelineTopology(options: LoadPipelineOptions = {}): PipelineTopology {
  const storage = options.storage === undefined ? defaultStorage() : options.storage
  try {
    storage?.removeItem(TOPOLOGY_STORAGE_KEY)
    storage?.removeItem(LEGACY_ENABLED_KEY)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pipeline-changed'))
  } catch {
    /* 忽略 */
  }
  return createDefaultPipeline()
}

/* ---------------- Runtime 可执行范围 ---------------- */

export interface RuntimeStageRange {
  /** 拓扑数组下标(含) */
  startIndex: number
  /** 拓扑数组下标(含) */
  endIndex: number
  /** 区间内的节点 id */
  nodeIds: string[]
}

/** 阶段类型是否已接入 PipelineRuntime(唯一事实源:stage-catalog.runtime)。 */
export function isStageRuntimeExecutable(stageId: string): boolean {
  return getStageDef(stageId)?.runtime === true
}

export function isNodeRuntimeExecutable(node: PipelineNode): boolean {
  return isStageRuntimeExecutable(node.stageId)
}

/**
 * 当前真正由 Runtime 执行的连续节点区间。
 *
 * Phase 2 只接入 truth 段(含 custom);区间从第一个可执行节点开始,
 * 到连续可执行节点结束。前后都是状态机管理节点,作为不可跨越的锚点。
 */
export function getRuntimeStageRange(topology: PipelineTopology): RuntimeStageRange | null {
  const startIndex = topology.nodes.findIndex((n) => isStageRuntimeExecutable(n.stageId))
  if (startIndex < 0) return null
  let endIndex = startIndex
  while (endIndex + 1 < topology.nodes.length && isStageRuntimeExecutable(topology.nodes[endIndex + 1].stageId)) endIndex++
  return {
    startIndex,
    endIndex,
    nodeIds: topology.nodes.slice(startIndex, endIndex + 1).map((n) => n.id),
  }
}

/** 只保留 Runtime 可执行的连续区间,供 PipelineRuntime 使用。 */
export function getRuntimeSubTopology(topology: PipelineTopology): PipelineTopology | null {
  const range = getRuntimeStageRange(topology)
  if (!range) return null
  return { version: 2, nodes: topology.nodes.slice(range.startIndex, range.endIndex + 1).map((n) => ({ ...n })) }
}

/** 节点是否位于可执行区间内(决定 UI 是否开放重排)。 */
export function isNodeReorderable(topology: PipelineTopology, nodeId: string): boolean {
  const range = getRuntimeStageRange(topology)
  return !!range && range.nodeIds.includes(nodeId)
}

/** delta=-1/1;目标仍在可执行区间内才允许。 */
export function canMovePipelineNode(topology: PipelineTopology, nodeId: string, delta: number): boolean {
  const range = getRuntimeStageRange(topology)
  if (!range || delta === 0) return false
  const idx = topology.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0 || !range.nodeIds.includes(nodeId)) return false
  const target = idx + delta
  return target >= range.startIndex && target <= range.endIndex
}

/** 在可执行区间内上下移动;越界或状态机节点返回原拓扑。 */
export function movePipelineNodeWithinRuntime(topology: PipelineTopology, nodeId: string, delta: number): PipelineTopology {
  const range = getRuntimeStageRange(topology)
  if (!range) return topology
  const idx = topology.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0 || !range.nodeIds.includes(nodeId)) return topology
  const target = Math.max(range.startIndex, Math.min(range.endIndex, idx + delta))
  if (target === idx) return topology
  return movePipelineNodeTo(topology, nodeId, target)
}

/**
 * 新增可执行阶段:只接受 runtime=true 的阶段类型,位置钳制在可执行区间内。
 * afterNodeId 为空/不是可执行节点时插到区间末尾。
 */
export function addRuntimePipelineNode(topology: PipelineTopology, stageId: string, afterNodeId?: string): PipelineTopology {
  const def = getStageDef(stageId)
  if (!def?.runtime) return topology
  const range = getRuntimeStageRange(topology)
  if (!range) return addPipelineNode(topology, stageId, topology.nodes.length)
  const afterIndex = afterNodeId ? topology.nodes.findIndex((n) => n.id === afterNodeId) : -1
  const at = afterIndex >= 0 && range.nodeIds.includes(afterNodeId!)
    ? Math.min(range.endIndex + 1, afterIndex + 1)
    : range.endIndex + 1
  return addPipelineNode(topology, stageId, at)
}

/* ---------------- 编辑操作(纯函数) ---------------- */

export function getPipelineNode(topology: PipelineTopology, idOrStageId: string): PipelineNode | undefined {
  return topology.nodes.find((n) => n.id === idOrStageId) ?? topology.nodes.find((n) => n.stageId === idOrStageId)
}

function uniqueNodeId(topology: PipelineTopology, stageId: string): string {
  const used = new Set(topology.nodes.map((n) => n.id))
  if (!used.has(stageId)) return stageId
  let n = 2
  while (used.has(`${stageId}-${n}`)) n++
  return `${stageId}-${n}`
}

/** 新增阶段实例;index 省略时插到末尾,传 -1/超出范围按末尾处理。 */
export function addPipelineNode(topology: PipelineTopology, stageId: string, index?: number): PipelineTopology {
  const def = getStageDef(stageId)
  if (!def) return topology
  const node = createDefaultNode(stageId, uniqueNodeId(topology, stageId))
  const nodes = [...topology.nodes]
  const at = index === undefined || index < 0 || index > nodes.length ? nodes.length : index
  nodes.splice(at, 0, node)
  return { ...topology, nodes }
}

/** 复制节点(插在原节点后);分支不复制,避免两个节点互相跳转。 */
export function duplicatePipelineNode(topology: PipelineTopology, nodeId: string): PipelineTopology {
  const idx = topology.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0) return topology
  const source = topology.nodes[idx]
  const copy: PipelineNode = {
    ...source,
    id: uniqueNodeId(topology, source.stageId),
    name: source.name ? `${source.name} 副本` : undefined,
    branches: [],
  }
  const nodes = [...topology.nodes]
  nodes.splice(idx + 1, 0, copy)
  return { ...topology, nodes }
}

/** 删除节点;所有指向它的分支会被移除(回退到顺序流转)。 */
export function removePipelineNode(topology: PipelineTopology, nodeId: string): PipelineTopology {
  if (!topology.nodes.some((n) => n.id === nodeId)) return topology
  const nodes = topology.nodes
    .filter((n) => n.id !== nodeId)
    .map((n) => ({ ...n, branches: n.branches.filter((b) => b.target !== nodeId) }))
  return { ...topology, nodes }
}

/** 重排:delta=-1 上移,delta=1 下移。越界时不变。 */
export function movePipelineNode(topology: PipelineTopology, nodeId: string, delta: number): PipelineTopology {
  const idx = topology.nodes.findIndex((n) => n.id === nodeId)
  const target = idx + delta
  if (idx < 0 || target < 0 || target >= topology.nodes.length || delta === 0) return topology
  return movePipelineNodeTo(topology, nodeId, target)
}

/** 重排到指定下标(0 起);越界自动钳制。 */
export function movePipelineNodeTo(topology: PipelineTopology, nodeId: string, index: number): PipelineTopology {
  const idx = topology.nodes.findIndex((n) => n.id === nodeId)
  if (idx < 0) return topology
  const nodes = [...topology.nodes]
  const [node] = nodes.splice(idx, 1)
  const at = Math.max(0, Math.min(nodes.length, Math.trunc(index)))
  nodes.splice(at, 0, node)
  return { ...topology, nodes }
}

export function updatePipelineNode(topology: PipelineTopology, nodeId: string, patch: Partial<PipelineNode>): PipelineTopology {
  return {
    ...topology,
    nodes: topology.nodes.map((n) => (n.id === nodeId ? { ...n, ...patch, id: n.id, stageId: n.stageId } : n)),
  }
}

export function setPipelineNodeEnabled(topology: PipelineTopology, nodeId: string, enabled: boolean): PipelineTopology {
  return updatePipelineNode(topology, nodeId, { enabled })
}

/* ---------------- 校验 ---------------- */

export interface PipelineIssue {
  level: 'error' | 'warn'
  nodeId?: string
  message: string
}

/** 拓扑校验:供 UI 展示与测试;不阻止编辑,由调用方决定是否保存。 */
export function validatePipelineTopology(topology: PipelineTopology): PipelineIssue[] {
  const issues: PipelineIssue[] = []
  if (topology.nodes.length === 0) issues.push({ level: 'error', message: '流程至少需要一个阶段' })
  const ids = new Set<string>()
  for (const node of topology.nodes) {
    if (!node.id) issues.push({ level: 'error', message: '阶段缺少节点 id' })
    if (ids.has(node.id)) issues.push({ level: 'error', nodeId: node.id, message: `节点 id 重复: ${node.id}` })
    ids.add(node.id)
    const def = getStageDef(node.stageId)
    if (!def) {
      issues.push({ level: 'error', nodeId: node.id, message: `未知阶段类型: ${node.stageId}` })
      continue
    }
    if (def.kind === 'llm' && !node.promptId && node.stageId !== CUSTOM_STAGE_ID) {
      issues.push({ level: 'warn', nodeId: node.id, message: `LLM 阶段「${def.name}」没有绑定提示词` })
    }
    if (node.stageId === CUSTOM_STAGE_ID && !node.promptId) {
      issues.push({ level: 'warn', nodeId: node.id, message: '自定义阶段尚未选择提示词' })
    }
    for (const branch of node.branches) {
      if (branch.target && branch.target !== END_NODE && !ids.has(branch.target) && !topology.nodes.some((n) => n.id === branch.target)) {
        issues.push({ level: 'error', nodeId: node.id, message: `分支目标不存在: ${branch.target}` })
      }
    }
  }
  // Runtime 执行范围:Phase 2 只有 truth 段(含 custom)可执行。
  // 画布上的可执行节点必须落在同一个连续区间内,否则运行时会跳过/错序。
  if (!topology.nodes.some((node) => node.stageId === 'truth_generate')) {
    issues.push({ level: 'error', message: '流程缺少真相生成阶段(truth_generate),真相预生成无法启动' })
  }
  const runtimeRange = getRuntimeStageRange(topology)
  if (!runtimeRange) {
    issues.push({ level: 'error', message: '流程没有可执行阶段:至少需要一个已接入 PipelineRuntime 的真相阶段' })
  } else {
    for (const node of topology.nodes) {
      if (isStageRuntimeExecutable(node.stageId) && !runtimeRange.nodeIds.includes(node.id)) {
        issues.push({
          level: 'error',
          nodeId: node.id,
          message: `阶段「${node.name ?? node.stageId}」不在可执行区间内:真相段必须连续,不能跨过状态机阶段`,
        })
      }
      for (const branch of node.branches) {
        if (!branch.target || branch.target === END_NODE) continue
        const target = topology.nodes.find((n) => n.id === branch.target)
        if (target && !isStageRuntimeExecutable(target.stageId)) {
          issues.push({
            level: 'error',
            nodeId: node.id,
            message: `分支目标「${target.name ?? target.stageId}」由游戏状态机管理,不能被 Runtime 分支直接跳转`,
          })
        }
      }
    }
  }

  // 可达性:从第一个节点沿「顺序 + 分支」遍历
  if (topology.nodes.length > 0) {
    const reachable = new Set<string>()
    const queue = [topology.nodes[0].id]
    while (queue.length) {
      const id = queue.shift()!
      if (reachable.has(id)) continue
      reachable.add(id)
      const node = topology.nodes.find((n) => n.id === id)
      if (!node) continue
      // 顺序边:没有分支命中时进入下一个节点
      const index = topology.nodes.findIndex((n) => n.id === id)
      const next = topology.nodes[index + 1]
      if (next) queue.push(next.id)
      for (const branch of node.branches) {
        if (branch.target && branch.target !== END_NODE) queue.push(branch.target)
      }
    }
    for (const node of topology.nodes) {
      if (!reachable.has(node.id)) issues.push({ level: 'warn', nodeId: node.id, message: `阶段「${node.name ?? node.stageId}」不可达` })
    }
  }
  return issues
}

/* ---------------- 绑定解析 ---------------- */

/** 节点显示名:覆盖名 → 阶段目录名 → stageId。 */
export function pipelineNodeName(node: PipelineNode): string {
  return node.name || getStageDef(node.stageId)?.name || node.stageId
}

/** 节点绑定的提示词 id(空则用 fallback)。 */
export function pipelinePromptId(node: PipelineNode | undefined, fallback = ''): string {
  return node?.promptId || fallback
}

/** 解析节点实际生效的模型:节点绑定 > 阶段路由 > 角色 > 全局选择。 */
export function resolvePipelineNodeChoice(node: PipelineNode): LlmModelChoice | null {
  if (node.model) {
    const state = loadLlmProfiles()
    const profile = state.profiles.find((p) => p.id === node.model?.profileId)
    if (profile?.models.some((m) => m.id === node.model?.model)) return node.model
  }
  return resolveLlmChoice(node.stageId)
}

/** 解析节点模型配置;找不到时返回 null,由 chatCompletion 回退到默认路由。 */
export function resolvePipelineNodeConfig(node: PipelineNode): LlmConfig | null {
  const choice = resolvePipelineNodeChoice(node)
  return choice ? getLlmConfigForChoice(choice) : null
}

/** 解析节点生成参数:阶段路由参数 ← 节点覆盖。 */
export function resolvePipelineNodeParams(node: PipelineNode): LlmStageParams {
  return { ...getLlmStageParams(node.stageId), ...node.params }
}

/** 统一解析阶段绑定:prompt/model/参数一次取全,避免各调用方各写一套回退顺序。 */
export interface ResolvedStageBinding {
  promptId: string
  model: LlmModelChoice | null
  params: LlmStageParams
  cfg: LlmConfig | null
  node?: PipelineNode
}

/**
 * 节点绑定统一解析:
 * - promptId:节点绑定 → fallbackPromptId;
 * - model:节点绑定 → 阶段路由 → 角色 → 全局选择;
 * - params:阶段路由参数 ← 节点覆盖。
 * 节点不存在时全部回退旧路由,保证默认行为不变。
 */
export function resolvePipelineStageBinding(node: PipelineNode | undefined, fallbackPromptId = ''): ResolvedStageBinding {
  if (!node) return { promptId: fallbackPromptId, model: null, params: {}, cfg: null }
  const model = resolvePipelineNodeChoice(node)
  return {
    promptId: pipelinePromptId(node, fallbackPromptId),
    model,
    params: resolvePipelineNodeParams(node),
    cfg: resolvePipelineNodeConfig(node),
    node,
  }
}

/** 节点形状的轻量摘要(测试/调试用)。 */
export function summarizePipeline(topology: PipelineTopology): Array<{ id: string; stage: string; promptId: string; enabled: boolean; when?: string; branches: number }> {
  return topology.nodes.map((n) => ({
    id: n.id,
    stage: n.stageId,
    promptId: n.promptId,
    enabled: n.enabled,
    when: n.when ? `${n.when.variable} ${n.when.operator}` : undefined,
    branches: n.branches.length,
  }))
}

/** 便利:拓扑中某阶段类型是否启用(旧 isStageEnabled 语义)。 */
export function isPipelineStageEnabled(topology: PipelineTopology, stageId: string): boolean {
  const node = getPipelineNode(topology, stageId)
  return !!node && node.enabled
}

export type { StageDef, StageKind }
