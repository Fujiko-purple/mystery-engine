/**
 * 治理中心:阶段启用配置(兼容层)。
 *
 * 旧版只支持 `enabled[stageId]` 的开关;完整拓扑(stage-registry)落地后,
 * 启停状态存于 PipelineNode.enabled。本文件保留原有 API,内部读写拓扑,
 * 旧调用方/旧 localStorage 数据无需改动。
 */

import {
  isPipelineStageEnabled,
  loadPipelineTopology,
  savePipelineTopology,
} from './stage-registry'

export interface PipelineConfig {
  /** 阶段 id → 是否启用;缺省 true */
  enabled: Record<string, boolean>
}

const TOPOLOGY_KEY = 'mystery-pipeline-topology'
const LEGACY_KEY = 'mystery-pipeline-config'

/** 从当前拓扑派生旧版 enabled 表(同一阶段多个实例时,任一启用即视为启用)。 */
export function loadPipelineConfig(): PipelineConfig {
  const topology = loadPipelineTopology()
  const enabled: Record<string, boolean> = {}
  for (const node of topology.nodes) {
    enabled[node.stageId] = enabled[node.stageId] === true || node.enabled
  }
  return { enabled }
}

/** 把旧版 enabled 表写回拓扑;未列出的阶段保持原状态。 */
export function savePipelineConfig(config: PipelineConfig): void {
  const topology = loadPipelineTopology()
  const nodes = topology.nodes.map((node) => (
    Object.prototype.hasOwnProperty.call(config.enabled, node.stageId)
      ? { ...node, enabled: config.enabled[node.stageId] !== false }
      : node
  ))
  savePipelineTopology({ ...topology, nodes })
}

/** 阶段类型是否启用(拓扑中不存在 → false,相当于已从流程删除)。 */
export function isStageEnabled(stageId: string): boolean {
  return isPipelineStageEnabled(loadPipelineTopology(), stageId)
}

export { TOPOLOGY_KEY, LEGACY_KEY }
