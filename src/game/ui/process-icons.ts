import type { IconName } from '../../ui/Icon'

/**
 * 过程面板 / 时间线的阶段图标表。
 *
 * 原则：一个阶段一种功能，就一种图标。
 * 之前「生成场景候选 / 生成真相」共用 sparkles、「开场 / 行动」共用 scroll、
 * 「后日谈」拿了校验用的 check，导致列表一眼分不清发生了什么。
 */
export const STAGE_ICON: Record<string, IconName> = {
  scene_generate: 'compass',
  truth_generate: 'book-open',
  truth_review: 'shield',
  truth_revise: 'pencil',
  opening: 'door',
  turn: 'scroll',
  state_sync: 'refresh',
  reasoning: 'brain',
  accuse: 'scale',
  accusation_rebound: 'gavel',
  epilogue: 'sunrise',
  format_repair: 'cog',
}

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

/** 操作标签图标：换一批 / 重新生成 / 改写各用一种，和阶段图标区分开。 */
export const TAG_ICON: Record<'reroll' | 'regenerate' | 'rewrite', IconName> = {
  reroll: 'sparkles',
  regenerate: 'refresh',
  rewrite: 'pencil',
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
  tagMode?: 'reroll' | 'regenerate' | 'rewrite'
}): IconName {
  if (entry.validationStage !== undefined) return validationIconOf(entry.validationStage, entry.label)
  if (entry.kind === 'repair') return 'cog'
  if (entry.tagMode) return TAG_ICON[entry.tagMode]
  return STAGE_ICON[entry.stage] ?? 'sparkles'
}