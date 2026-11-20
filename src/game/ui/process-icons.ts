import type { IconName } from '../../ui/Icon'
import { STAGE_META, TAG_META, type ProcessTagMode } from '../domain/stage-meta'

/**
 * 过程面板的阶段图标：直接从 domain/stage-meta 的注册表派生，
 * 这里只做 string -> IconName 的类型收敛，不再维护第二份阶段表。
 */
export const STAGE_ICON: Record<string, IconName> = Object.fromEntries(
  Object.entries(STAGE_META).map(([stage, meta]) => [stage, meta.icon as IconName]),
)

/** 操作标签图标：换一批 / 重新生成 / 改写。 */
export const TAG_ICON: Record<ProcessTagMode, IconName> = Object.fromEntries(
  Object.entries(TAG_META).map(([mode, meta]) => [mode, meta.icon as IconName]),
) as Record<ProcessTagMode, IconName>

/**
 * 程序校验按「校验对象」区分图标；通过/失败交给节点颜色，不再让两种语义挤同一个图标。
 */
export function validationIconOf(stage: string, label: string): IconName {
  if (label.includes('字段完整性')) return 'list-checks'
  if (stage === 'scene_generate') return 'map'
  if (stage === 'truth_generate' || stage === 'truth_revise') return 'blueprint'
  if (stage === 'truth_review') return 'scan'
  if (stage === 'opening') return 'file-check'
  if (stage === 'turn') return 'checklist'
  if (stage === 'state_sync') return 'plug'
  if (stage === 'reasoning') return 'lightbulb'
  if (stage === 'accuse') return 'target'
  if (stage === 'accusation_rebound') return 'alert'
  if (stage === 'epilogue') return 'moon'
  return 'checklist'
}

/**
 * 过程条目图标：校验 -> 校验对象图标；修复调用 -> 修复图标；
 * 带操作标签的调用（换一批/重新生成/改写）-> 标签图标；其余 -> 阶段图标。
 */
export function processIconOf(entry: {
  stage: string
  label: string
  kind?: string
  validationStage?: string
  tagMode?: ProcessTagMode
}): IconName {
  if (entry.validationStage !== undefined) return validationIconOf(entry.validationStage, entry.label)
  if (entry.kind === 'repair') return 'cog'
  if (entry.tagMode) return TAG_ICON[entry.tagMode]
  return STAGE_ICON[entry.stage] ?? 'sparkles'
}
