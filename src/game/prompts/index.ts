/**
 * 默认提示词注册表。
 *
 * 设计约束：
 * - 提示词正文以 src/game/prompts/*.md 为人读源，由 scripts/game-prompts-sync.ts
 *   同步为 prompts.generated.ts；注册表不手写正文，避免 Markdown 与代码漂移。
 * - 只依赖字符串，不依赖 domain/engine 类型，方便在纯 Node 测试中导入。
 * - 治理中心后续可基于本注册表做覆盖与版本记录。
 */
import { PROMPT_TEXTS } from './prompts.generated'
import { PROMPT_IDS, type PromptId } from './ids'

export { PROMPT_IDS }
export type { PromptId }

/** 提示词所在阶段（与状态机阶段 id 对齐）。 */
export type PromptStage =
  | 'system'
  | 'scene_generate'
  | 'truth_generate'
  | 'truth_review'
  | 'truth_revise'
  | 'opening'
  | 'turn'
  | 'state_sync'
  | 'reasoning'
  | 'accuse'
  | 'accusation_rebound'
  | 'epilogue'
  | 'format_repair'

export interface PromptDef {
  /** 稳定 id，也是 Markdown 文件名。 */
  id: PromptId
  /** 注入阶段。 */
  stage: PromptStage
  /** 治理中心展示标题。 */
  title: string
  /** 治理中心展示说明。 */
  description: string
  /** 默认正文；与 Markdown 镜像同源。 */
  defaultText: string
  /** 正文中可替换的占位符，例如 {{caseName}}。 */
  variables: readonly string[]
}

interface PromptMeta {
  id: PromptId
  stage: PromptStage
  title: string
  description: string
  variables: readonly string[]
}

const PROMPT_META: readonly PromptMeta[] = [
  {
    id: 'engine-skeleton',
    stage: 'system',
    title: '引擎骨架 / GM 核心法则',
    description: '固定 System 前缀：状态只读、正文过程、信息不对称、NPC 演绎、Risk 判定、注入围栏。',
    variables: [],
  },
  {
    id: 'gm-rules',
    stage: 'system',
    title: '游戏规则 / 玩家偏好',
    description: '固定 System 偏好：现实逻辑、对话优先、现代背景、轻小说文风与人物尺度。',
    variables: [],
  },
  {
    id: 'scene-protocol',
    stage: 'scene_generate',
    title: '场景候选生成协议',
    description: '一次生成 50-100 字导语与 3 个不同题材、带具体时空/人物钩子/初始异常的场景候选。',
    variables: [],
  },
  {
    id: 'truth-protocol',
    stage: 'truth_generate',
    title: '真相蓝图生成协议',
    description: '生成完整 CaseBlueprint：零剧透、CharacterKernel、accessPaths、validProofPaths、minEvidenceFloor、套路规避。',
    variables: ['{{difficulty}}', '{{tropeHistory}}', '{{riskBand}}'],
  },
  {
    id: 'truth-review',
    stage: 'truth_review',
    title: '真相独立审查官',
    description: '独立冷酷审查 8 条契约（含玩家身份），固定输出 PASS|FAIL 与修改意见，不调用工具。',
    variables: ['{{blueprintJson}}', '{{playerHook}}', '{{tropeHistory}}', '{{riskBand}}'],
  },
  {
    id: 'truth-revise',
    stage: 'truth_revise',
    title: '真相定向修正',
    description: '只按审查意见修正，提交完整 CaseBlueprint，不重写无关内容。',
    variables: ['{{blueprintJson}}', '{{playerHook}}', '{{reviewAdvice}}', '{{riskBand}}'],
  },
  {
    id: 'start-game-prompt',
    stage: 'opening',
    title: '原子开局',
    description: '一次 start_game 完成开场正文、选项、首批证据、笔记、疑点与初始地点。',
    variables: ['{{caseName}}', '{{sceneDesc}}', '{{difficulty}}'],
  },
  {
    id: 'action-protocol',
    stage: 'turn',
    title: '行动回合协议',
    description: '一次 submit_turn 原子提交：body 优先、单一剧情节拍、证据 ID 同步、NPC/Risk 增量按需填写。',
    variables: [],
  },
  {
    id: 'state-sync',
    stage: 'state_sync',
    title: '状态补全补丁',
    description: '主模型漏填 submit_turn 结构化字段时，按玩家原文与候选资料补 JSON 补丁；这是语义字段补全，不是格式修复；不改写正文，不发明事实。',
    variables: [],
  },
  {
    id: 'reasoning-prompt',
    stage: 'reasoning',
    title: '思维殿堂 / 推理复盘',
    description: '只看 PlayerView，用第二人称 💭 内心独白校验已知证据自洽性，不对照真相判错，不推进回合。',
    variables: [],
  },
  {
    id: 'verdict-judge-prompt',
    stage: 'accuse',
    title: '终局裁决',
    description: '基于 L3 JudgeView 一次完成主张理解与语义裁决，提交 submit_verdict，不写状态与结局。',
    variables: [],
  },
  {
    id: 'accusation-rebound-prompt',
    stage: 'accusation_rebound',
    title: '指认回弹 / 现场反应',
    description: '指认被驳回后写现场反应、选项与 Risk 增量；不解锁证据、不移动、不宣布结局；Risk 由模型按剧本/难度/NPC/失败历史裁量并说明理由。',
    variables: [],
  },
  {
    id: 'epilogue-prompt',
    stage: 'epilogue',
    title: '结局后日谈',
    description: '按 win/lose_wrong_target/lose_insufficient/social_fail 写纯正文后日谈，有余韵，不输出工具。',
    variables: ['{{outcome}}', '{{endingSummary}}'],
  },
  {
    id: 'format-repair',
    stage: 'format_repair',
    title: '格式修复（共享）',
    description: '所有阶段的格式修复调用共用这一份 system：只修结构、字段类型、缺失必填项与输出格式；不改正文、不改真相、不新增事实、只调用当前阶段原工具一次。',
    variables: [],
  },
]

export const PROMPT_DEFS: readonly PromptDef[] = PROMPT_META.map((meta) => {
  const defaultText = PROMPT_TEXTS[meta.id]
  if (!defaultText) throw new Error('缺少提示词默认正文: ' + meta.id)
  return { ...meta, defaultText }
})

const PROMPT_BY_ID = new Map<string, PromptDef>(PROMPT_DEFS.map((def) => [def.id, def]))

/** 按 id 取提示词；未知 id 返回 undefined，由调用方决定报错策略。 */
export function getPrompt(id: string): PromptDef | undefined {
  return PROMPT_BY_ID.get(id)
}
