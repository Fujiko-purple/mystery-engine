/**
 * 流程阶段目录:引擎可编排的「阶段类型」注册表。
 *
 * 这里只放元数据(名称/提示词 id/角色/图标/所属流程段),不引用 engine 模块,
 * 避免 `game.ts -> stage-registry -> prompt-defs -> game.ts` 的运行时循环依赖。
 * 治理中心的 PIPELINE_STAGES 是本文档的兼容再导出。
 */

import type { IconName } from '../ui/Icon'

export type StageKind = 'llm' | 'human' | 'validate' | 'state' | 'archive'

/** 阶段所属流程段:truth 段由真相编排器执行(生成/审查/修正)。 */
export type StageSegment = 'setup' | 'truth' | 'play' | 'end'

export interface StageDef {
  /** 稳定阶段类型 id(节点实例 id 可以不同) */
  id: string
  name: string
  /** 绑定的默认提示词 id;程序阶段为空串 */
  promptId: string
  /** 默认模型角色(director/narrator/reviewer/judge/human/state) */
  role: string
  description: string
  kind: StageKind
  icon: IconName
  segment: StageSegment
  /** 是否允许在治理中心删除(核心入口阶段删除后流程无法启动) */
  removable?: boolean
}

/** 自定义 LLM 阶段:用户可绑定任意阶段提示词,插入真相编排流程。 */
export const CUSTOM_STAGE_ID = 'custom'

export const CUSTOM_STAGE_DEF: StageDef = {
  id: CUSTOM_STAGE_ID,
  name: '自定义 LLM 阶段',
  promptId: '',
  role: 'director',
  description: '用户新增的 LLM 阶段:绑定任一阶段提示词,输出作为导演补充上下文。',
  kind: 'llm',
  icon: 'sparkles',
  segment: 'truth',
}

/**
 * 内置阶段目录。顺序即默认流程(默认拓扑由 stage-registry 按此生成)。
 * 删除/重排只影响治理层拓扑,不会改变这里的默认值。
 */
export const STAGE_CATALOG: StageDef[] = [
  { id: 'scene_generate', name: '场景生成', promptId: 'scene-protocol', role: 'director', description: '生成 3 个场景/案件候选', kind: 'llm', icon: 'map', segment: 'setup' },
  { id: 'scene_select', name: '玩家选场景 + 难度', promptId: '', role: 'human', description: '玩家选择前提与难度', kind: 'human', icon: 'users', segment: 'setup' },
  { id: 'truth_generate', name: '真相生成', promptId: 'truth-protocol', role: 'director', description: '生成导演备忘录(结构校验最多 3 次)', kind: 'llm', icon: 'sparkles', segment: 'truth' },
  { id: 'truth_review', name: '真相审查', promptId: 'truth-review', role: 'reviewer', description: '独立审查官 PASS/FAIL', kind: 'llm', icon: 'shield', segment: 'truth' },
  { id: 'truth_revise', name: '真相修正', promptId: 'truth-protocol', role: 'director', description: '按审查意见修正,最多 2 次', kind: 'llm', icon: 'refresh', segment: 'truth' },
  { id: 'opening', name: '开场正文', promptId: 'start-game-prompt', role: 'narrator', description: 'start_game + 开场', kind: 'llm', icon: 'play', segment: 'play' },
  { id: 'turn', name: '行动回合', promptId: 'action-protocol', role: 'narrator', description: '正文 + 工具 + 选项(循环)', kind: 'llm', icon: 'message', segment: 'play' },
  { id: 'reasoning', name: '推理复盘', promptId: 'reasoning-prompt', role: 'narrator', description: '自洽性反馈', kind: 'llm', icon: 'brain', segment: 'play' },
  { id: 'accuse', name: '最终指控', promptId: 'accuse-prompt', role: 'judge', description: '终局判定 + 后日谈', kind: 'llm', icon: 'gavel', segment: 'end' },
  { id: 'archive', name: '归档', promptId: '', role: 'state', description: 'case.json + images', kind: 'archive', icon: 'archive', segment: 'end' },
]

const BY_ID = new Map(STAGE_CATALOG.map((s) => [s.id, s]))

/** 按阶段类型取定义;自定义阶段返回 CUSTOM_STAGE_DEF。 */
export function getStageDef(id: string): StageDef | undefined {
  return BY_ID.get(id) ?? (id === CUSTOM_STAGE_ID ? CUSTOM_STAGE_DEF : undefined)
}

/** 全部阶段类型 + 自定义模板(供治理中心「新增阶段」下拉)。 */
export function listStageCatalog(): StageDef[] {
  return [...STAGE_CATALOG, CUSTOM_STAGE_DEF]
}

/** 真相流程段(可由 orchestrator 执行的 LLM 阶段)。 */
export const TRUTH_STAGE_IDS = ['truth_generate', 'truth_review', 'truth_revise'] as const
