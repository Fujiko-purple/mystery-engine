/**
 * 治理中心的阶段提示词目录:默认文本来自引擎常量;可编辑覆盖存 config/prompt-overrides.json。
 * 这里只做元数据与默认值,不参与引擎执行。
 */

import {
  ACCUSE_PROMPT,
  ACTION_PROTOCOL,
  REASONING_PROMPT,
  REVIEW_TRUTH_PROMPT,
  TRUTH_REVISE_PROMPT,
  SCENE_PROTOCOL,
  START_GAME_PROMPT,
  TRUTH_PROTOCOL,
} from '../engine/game'
import { SKELETON } from '../engine/prompt'
import { CLUE_GRAPH_PROMPT } from './clue-graph'
import { JUDGE_CLAIM_PROMPT } from '../engine/claim'
import { STAGE_CATALOG, type StageDef } from './stage-catalog'
import type { IconName } from '../ui/Icon'

export interface PromptDef {
  id: string
  name: string
  stage: string
  role: string
  description: string
  variables: string[]
  defaultText: string
  icon: IconName
}

const PROMPT_DEFS_RAW: PromptDef[] = [
  {
    id: 'judge-claim',
    name: '最终指控判定',
    stage: 'judge_claim',
    role: 'judge',
    description: '按案件真相与已发现证据判断 ClaimDraft;只返回判定,不写状态。',
    variables: [],
    defaultText: JUDGE_CLAIM_PROMPT,
    icon: 'scale',
  },
  {
    id: 'clue-graph',
    name: '线索关系图',
    stage: 'clue_graph',
    role: 'director',
    description: '独立 Graph Artist:只根据已发现线索输出 nodes/edges JSON,不写正文、不改状态。',
    variables: [],
    defaultText: CLUE_GRAPH_PROMPT,
    icon: 'network',
  },
  {
    id: 'engine-skeleton',
    name: '引擎骨架 / GM 人设',
    stage: 'system',
    role: 'director',
    description: '每轮 system 的第一段:角色、铁律、难度、工具与判定规则。',
    variables: [],
    defaultText: SKELETON,
    icon: 'cog',
  },
  {
    id: 'gm-rules',
    name: '游戏规则 / 玩家偏好',
    stage: 'system',
    role: 'director',
    description: 'config/system-prompt.md 的内容:内容规则、玩家偏好、NPC 行为、文风、GM 风格。',
    variables: [],
    defaultText: '',
    icon: 'book',
  },
  {
    id: 'scene-protocol',
    name: '场景生成协议',
    stage: 'scene_generate',
    role: 'director',
    description: '生成 3 个场景/案件候选;决定 set_scene_options 的调用方式。',
    variables: [],
    defaultText: SCENE_PROTOCOL,
    icon: 'map',
  },
  {
    id: 'start-game-prompt',
    name: '开局正文',
    stage: 'opening',
    role: 'narrator',
    description: '玩家选定场景和难度后的开场正文指令。',
    variables: ['{{caseName}}', '{{sceneDescPart}}', '{{difficulty}}'],
    defaultText: START_GAME_PROMPT,
    icon: 'play',
  },
  {
    id: 'action-protocol',
    name: '行动回合协议',
    stage: 'turn',
    role: 'narrator',
    description: '普通回合的正文/登记/选项/节奏/结案时机约束。',
    variables: [],
    defaultText: ACTION_PROTOCOL,
    icon: 'message',
  },
  {
    id: 'truth-protocol',
    name: '真相生成协议',
    stage: 'truth_generate',
    role: 'director',
    description: '导演环节:生成自洽真相、证据闭环、误导强度。',
    variables: [],
    defaultText: TRUTH_PROTOCOL,
    icon: 'sparkles',
  },
  {
    id: 'truth-review',
    name: '真相审查官',
    stage: 'truth_review',
    role: 'reviewer',
    description: '独立审查官:检查形态、逻辑、证据、误导强度与设计期解法。',
    variables: ['{{truthJson}}'],
    defaultText: REVIEW_TRUTH_PROMPT,
    icon: 'shield',
  },
  {
    id: 'truth-revise',
    name: '真相修正',
    stage: 'truth_revise',
    role: 'director',
    description: '按独立审查意见定向修正真相;输出完整 CaseTruth。',
    variables: ['{{truthJson}}', '{{reviewAdvice}}'],
    defaultText: TRUTH_REVISE_PROMPT,
    icon: 'refresh',
  },
  {
    id: 'reasoning-prompt',
    name: '推理复盘',
    stage: 'reasoning',
    role: 'narrator',
    description: '玩家提交推理后的转述、自洽性判断与反馈指令。',
    variables: ['{{hypothesis}}'],
    defaultText: REASONING_PROMPT,
    icon: 'brain',
  },
  {
    id: 'accuse-prompt',
    name: '最终指控',
    stage: 'accuse',
    role: 'judge',
    description: '终局揭示 + 后日谈 + accuse 判定指令。',
    variables: ['{{accusation}}'],
    defaultText: ACCUSE_PROMPT,
    icon: 'gavel',
  },
]

const PROMPT_ORDER = [
  'engine-skeleton',
  'gm-rules',
  'scene-protocol',
  'truth-protocol',
  'truth-review',
  'truth-revise',
  'start-game-prompt',
  'action-protocol',
  'reasoning-prompt',
  'judge-claim',
  'accuse-prompt',
  'clue-graph',
]

/** 按实际数据流向排序(治理中心提示词页) */
export const PROMPT_DEFS: PromptDef[] = [...PROMPT_DEFS_RAW].sort(
  (a, b) => PROMPT_ORDER.indexOf(a.id) - PROMPT_ORDER.indexOf(b.id),
)

export type PipelineStageDef = StageDef

/**
 * 兼容导出:治理中心的阶段目录(内置阶段类型)。
 * 用户可编辑的流程实例在 stage-registry 的 PipelineTopology 中。
 */
export const PIPELINE_STAGES: PipelineStageDef[] = STAGE_CATALOG
