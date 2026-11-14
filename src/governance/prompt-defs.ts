/**
 * 治理中心的阶段提示词目录:默认文本来自引擎常量;可编辑覆盖存 config/prompt-overrides.json。
 * 这里只做元数据与默认值,不参与引擎执行。
 */

import {
  ACCUSE_PROMPT,
  ACTION_PROTOCOL,
  REASONING_PROMPT,
  REVIEW_TRUTH_PROMPT,
  SCENE_PROTOCOL,
  START_GAME_PROMPT,
  TRUTH_PROTOCOL,
} from '../engine/game'
import { SKELETON } from '../engine/prompt'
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

export const PROMPT_DEFS: PromptDef[] = [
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
    description: '独立审查官:检查形态、逻辑、证据、误导强度。',
    variables: ['{{truthJson}}'],
    defaultText: REVIEW_TRUTH_PROMPT,
    icon: 'shield',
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

export interface PipelineStageDef {
  id: string
  name: string
  promptId: string
  role: string
  description: string
  kind: 'llm' | 'human' | 'validate' | 'state' | 'archive'
  icon: IconName
}

export const PIPELINE_STAGES: PipelineStageDef[] = [
  { id: 'scene_generate', name: '场景生成', promptId: 'scene-protocol', role: 'director', description: '生成 3 个场景/案件候选', kind: 'llm', icon: 'map' },
  { id: 'scene_select', name: '玩家选场景 + 难度', promptId: '', role: 'human', description: '玩家选择前提与难度', kind: 'human', icon: 'users' },
  { id: 'truth_generate', name: '真相生成', promptId: 'truth-protocol', role: 'director', description: '生成导演备忘录', kind: 'llm', icon: 'sparkles' },
  { id: 'truth_review', name: '真相审查', promptId: 'truth-review', role: 'reviewer', description: '独立审查官 PASS/FAIL', kind: 'llm', icon: 'shield' },
  { id: 'truth_revise', name: '真相修正', promptId: 'truth-protocol', role: 'director', description: '按审查意见修正,最多 2 次', kind: 'llm', icon: 'refresh' },
  { id: 'opening', name: '开场正文', promptId: 'start-game-prompt', role: 'narrator', description: 'start_game + 开场', kind: 'llm', icon: 'play' },
  { id: 'turn', name: '行动回合', promptId: 'action-protocol', role: 'narrator', description: '正文 + 工具 + 选项(循环)', kind: 'llm', icon: 'message' },
  { id: 'reasoning', name: '推理复盘', promptId: 'reasoning-prompt', role: 'narrator', description: '自洽性反馈', kind: 'llm', icon: 'brain' },
  { id: 'accuse', name: '最终指控', promptId: 'accuse-prompt', role: 'judge', description: '终局判定 + 后日谈', kind: 'llm', icon: 'gavel' },
  { id: 'archive', name: '归档', promptId: '', role: 'state', description: 'case.json + images', kind: 'archive', icon: 'archive' },
]
