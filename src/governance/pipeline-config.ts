/** 治理中心:阶段启用配置(拓扑的第一步:可停用可选阶段)。 */
export interface PipelineConfig {
  /** 阶段 id → 是否启用;缺省 true */
  enabled: Record<string, boolean>
}

const KEY = 'mystery-pipeline-config'

export function loadPipelineConfig(): PipelineConfig {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    if (!raw) return { enabled: {} }
    const parsed = JSON.parse(raw) as Partial<PipelineConfig>
    return { enabled: parsed.enabled ?? {} }
  } catch {
    return { enabled: {} }
  }
}

export function savePipelineConfig(config: PipelineConfig): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(config))
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pipeline-changed'))
  } catch {
    /* 忽略 */
  }
}

export function isStageEnabled(stageId: string): boolean {
  return loadPipelineConfig().enabled[stageId] !== false
}
