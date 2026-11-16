/**
 * 回合控制器 —— 引擎的「大脑」
 * 职责:组装消息(规则+快照+历史)、驱动 AI 工具调用循环、维护会话。
 * 每个玩家动作 = 一次 runTurn:请求 → 执行工具 → 再请求 → ... → 直到 AI 给出最终文本。
 */

import { applyTool, createInitialState, checkApExhausted } from './state'
import { buildSystemPrompt, formatNarrativeAnchor, formatTruthMemo } from './prompt'
import { formatNarratorView } from './narrator-view'
import { CASE_DESIGN_CONTRACT } from '../governance/case-design-contract'
import { buildEvidenceSnapshot, formatDiscoverableEvidenceHints, syncEvidenceDiscovery, type EvidenceSnapshot } from './evidence'
import {
  DEFAULT_CONTEXT_TOKEN_BUDGET,
  buildContext,
  mergeNarrativeMemory,
  planHistoryWindow,
  toGameStateView,
  type ContextBuildStats,
  type NarrativeMemory,
} from '../domain/context-builder'
import { buildNpcKnowledge } from '../domain/npc-knowledge'
import { loadPrompt } from './prompt-loader'
import {
  getPipelineNode,
  getRuntimeSubTopology,
  loadPipelineTopology,
  resolvePipelineStageBinding,
  type PipelineNode,
  type PipelineTopology,
} from '../governance/stage-registry'
import { createStageExecutorRegistry, type StageExecutor } from '../governance/stage-executors'
import {
  createMemoryCheckpointStore,
  PipelineRuntime,
  type PipelineCheckpoint,
  type PipelineRuntimeResult,
} from '../governance/pipeline-runtime'
import type {
  HumanGateDecision,
  OrchestratorContext,
  StageExecution,
} from '../governance/pipeline-types'
import { truthResumePhaseError, type PipelinePauseState } from './pipeline-protocol'
import type { LlmConfig } from '../config'
import { ROUND_LIMITS, TOOL_BY_NAME } from './tools'
import { getEffectiveTools } from '../governance/tool-schema-registry'
import { chatCompletion, type LlmMessage, type StreamCallbacks } from './llm'
import { logChat } from '../log'
import {
  appendTranscriptEntry,
  formatPlayerEntry,
  transcriptToMessages,
  type TranscriptEntry,
  type TranscriptStage,
} from './transcript'
import type { GameState, Difficulty, CaseTruth } from './types'

/** 单回合内工具调用循环上限(防死循环;也限制 AI 一回合连续推进多个剧情) */
const MAX_TOOL_ROUNDS = 4
/** 发送给 AI 的历史条数上限(滑动窗口,控制上下文) */
const HISTORY_LIMIT = 12

/** 调试开关:DEBUG_TOOLS=1 打印工具调用日志 */
const g = globalThis as { debug?: { includes: (s: string) => boolean }; process?: { env?: Record<string, string | undefined> } }
if (g.process?.env?.DEBUG_TOOLS) {
  g.debug = { includes: (s) => s === 'tools' }
}

/** 会话:引擎状态 + 消息历史 */
export interface GameSession {
  state: GameState
  messages: LlmMessage[]
  /**
   * 完整叙事 transcript(玩家输入原文 + AI 完整正文)。
   * 叙事阶段用它全量重建 messages;NarrativeMemory 只做索引,不替代正文。
   */
  transcript: TranscriptEntry[]
  /** 本局 id:Trace / Turn 记录按此分组 */
  runId: string
  /** 增量对话流:已记录的消息数(用于聊天式日志去重;裁剪后自动校正) */
  msgLogged?: number
  /** 剧情彩蛋候选池(注入游戏回合 system,让 AI 在正文中让旧案人物客串;不进入真相结构) */
  easterEggPool?: string
  /** 生图开关(false=关闭):关闭时隐藏 add_scene_image 工具与协议引导,AI 完全不知道配图功能 */
  sceneImageTool?: boolean
  /** 回合序号(模块内自增;turnId = runId:stage:seq,用于幂等与 Trace) */
  turnSeq?: number
  /** 证据视图快照(narrative=可进 prompt;director=仅供审查/调试) */
  evidenceSnapshot?: EvidenceSnapshot
  /**
   * Pipeline Runtime 暂停点(Game State Machine 与 Runtime 的恢复协议)。
   * undefined = 无暂停;存在时状态机应展示 gate,玩家决定后调用 resumeGenerateTruth。
   */
  pipelinePause?: PipelinePauseState
  /** 历史压缩记忆(只驻留内存;按回合持续合并被裁掉的消息) */
  narrativeMemory?: NarrativeMemory
  /** 最近一次上下文构建统计(Trace/调试用) */
  lastContextStats?: ContextBuildStats
  /** true=叙事阶段使用完整 transcript(不摘要、不丢弃玩家正文) */
  fullNarrativeContext?: boolean
}

/** 新建会话 */
export function newSession(): GameSession {
  const state = createInitialState()
  const session: GameSession = {
    state,
    messages: [],
    transcript: [],
    msgLogged: 0,
    runId: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    turnSeq: 0,
    fullNarrativeContext: true,
    evidenceSnapshot: buildEvidenceSnapshot(state),
  }
  return session
}

/** 回合开始:写入 turnId(幂等键)并清空上一回合的派生快照;返回 turnId */
function beginTurn(session: GameSession, stage: string): string {
  session.turnSeq = (session.turnSeq ?? 0) + 1
  const turnId = `${session.runId}:${stage}:${session.turnSeq}`
  session.state = { ...session.state, turnId }
  return turnId
}

/** 刷新会话级证据视图(仅用于前端/调试;narrative 才允许进 prompt) */
function refreshEvidenceSnapshot(session: GameSession): void {
  session.evidenceSnapshot = buildEvidenceSnapshot(session.state)
}

/* ---------------- 流程拓扑绑定 ---------------- */

/** 取当前拓扑中的阶段节点(同 stageId 多实例时取第一个)。 */
function pipelineNode(stage: string): PipelineNode | undefined {
  return getPipelineNode(loadPipelineTopology(), stage)
}

/** 阶段绑定的提示词 id(节点被删除/未配置时回退代码默认 id)。 */
function stagePromptId(stage: string, fallback: string): string {
  return resolvePipelineStageBinding(pipelineNode(stage), fallback).promptId
}

/** 阶段绑定的提示词正文(治理中心覆盖优先,其次代码默认值)。 */
async function stagePromptText(stage: string, fallbackId: string, fallbackText: string): Promise<string> {
  const id = stagePromptId(stage, fallbackId)
  // 绑定到其它 promptId 时不能拿当前阶段的默认文本充数(否则文本与 id 不一致)
  return loadPrompt(id, id === fallbackId ? fallbackText : '')
}

interface StageBinding {
  promptId: string
  temperature?: number
  maxTokens?: number
  cfg?: LlmConfig
}

/**
 * 解析阶段节点绑定的 prompt/model/参数:
 * - promptId:节点绑定 → fallback;
 * - model:节点绑定 → 阶段路由 → 角色 → 全局选择;
 * - params:阶段路由 ← 节点覆盖。
 * 节点被删除时全部回退旧路由,保证默认流程行为不变。
 */
function stageBinding(stage: string, fallbackPromptId: string): StageBinding {
  const binding = resolvePipelineStageBinding(pipelineNode(stage), fallbackPromptId)
  return {
    promptId: binding.promptId,
    temperature: binding.params.temperature,
    maxTokens: binding.params.maxTokens,
    cfg: binding.cfg ?? undefined,
  }
}

/**
 * 历史裁剪(滑动窗口)
 * 关键:tool 消息必须紧跟其前导 assistant(tool_calls) 消息,裁剪不能把链截断,
 * 否则会产生「孤儿 tool 消息」,API 会拒绝(400)。
 *
 * Phase 3:被裁掉的旧消息不再直接丢弃——先合并进 session.narrativeMemory
 * (action/body + 关键事件索引 + NPC 原话来源),再物理裁剪,保证长局 NPC 不失忆。
 */
function trimHistory(session: GameSession): void {
  const plan = planHistoryWindow(session.messages, { maxMessages: HISTORY_LIMIT })
  if (plan.start === 0) return
  const startTurn = Math.max(1, session.state.turnCount - Math.ceil(session.messages.length / 2) + 1)
  session.narrativeMemory = mergeNarrativeMemory(
    session.narrativeMemory ?? null,
    plan.droppedMessages,
    toGameStateView(session.state),
    { startTurn },
  )
  session.messages = session.messages.slice(plan.start)
}

/**
 * 组装发送给 AI 的消息:ContextBuilder 三层
 * system = 规则 + 叙事备忘录 + 彩蛋池;
 * user   = Game State 快照 + 叙事可见证据 + NPC 可见知识 + Narrative Memory(仅历史被压缩时);
 * 之后   = Event History 滑动窗口。
 * 默认窗口 12 条/token 预算 24K,与旧行为在短局中逐字节一致(不注入记忆段)。
 */
async function buildMessages(session: GameSession, stage = 'turn'): Promise<LlmMessage[]> {
  const narrativeStage = stage === 'turn' || stage === 'opening' || stage === 'reasoning' || stage === 'accuse'
  const fullNarrative = narrativeStage && session.fullNarrativeContext !== false
  if (!fullNarrative) trimHistory(session)
  // 增量对话流(chat.jsonl):记录上次记录之后新增的消息(像聊天记录,无冗余;
  // 裁剪删掉旧消息后校正计数,已记录的不重复)
  const from = Math.min(session.msgLogged ?? 0, session.messages.length)
  if (session.messages.length > from) {
    const added = session.messages.slice(from)
    session.msgLogged = session.messages.length
    void logChat({ ts: new Date().toISOString(), kind: 'req', added })
  }
  const system = await buildSystemPrompt()
  // 叙事模型只看证据视图 + 必要设定片段;完整 truth 不进入游戏回合 prompt
  // (导演/审查/终局结算走 formatTruthMemo,见 generateTruth / accuse)
  const evidenceSnapshot = buildEvidenceSnapshot(session.state)
  session.evidenceSnapshot = evidenceSnapshot
  const memo = session.state.caseTruth ? formatNarratorView(session.state.caseTruth, evidenceSnapshot.director) : ''
  // 剧情彩蛋候选池:注入游戏回合上下文,让 AI 在正文中让旧案人物客串(不进入案件结构)
  const eggPool = session.easterEggPool ?? ''
  // 叙事阶段注入「本回合可发现核心证据」菜单:让模型用稳定 ID 登记,避免正文写了但 evidenceDiscovered 为空
  const evidenceHints = stage === 'turn' || stage === 'opening' ? formatDiscoverableEvidenceHints(session.state) : ''
  const settingMemo = [memo, eggPool, evidenceHints].filter(Boolean).join('\n\n')
  const result = buildContext({
    stage,
    system,
    gameState: toGameStateView(session.state),
    evidence: evidenceSnapshot.narrative,
    npcKnowledge: buildNpcKnowledge({ truth: session.state.caseTruth, evidence: evidenceSnapshot.narrative }),
    history: session.messages,
    narrativeMemory: fullNarrative ? null : session.narrativeMemory ?? null,
    settingMemo,
    includeMechanics: !fullNarrative,
    // 叙事阶段不设 token 预算:模型上下文能装多少就给多少
    tokenBudget: fullNarrative ? Number.MAX_SAFE_INTEGER : DEFAULT_CONTEXT_TOKEN_BUDGET,
    maxHistoryMessages: fullNarrative ? Number.MAX_SAFE_INTEGER : HISTORY_LIMIT,
  })
  session.lastContextStats = result.stats
  return result.messages as LlmMessage[]
}

/** 场景配图引导句(仅生图开关开启时拼入回合协议;关闭时替换为空,AI 完全不知道配图功能) */
const SCENE_IMAGE_HINT =
  '**仅当进入新的场景/关键地点或出现值得配图的重大画面(案发现场/关键物证/环境剧变/重要发现)时,调用 add_scene_image 用一句画面描述登记(地点/光线/氛围/关键物证,30-80字,贴合正文细节)。不要只配开局一张,关键物证与重要场景都要配;也不要每回合都配——普通调查/对话推进不配图,一局 2-4 张。**'

/** 常规回合协议:注入到每条玩家行动消息末尾,约束模型行为 */
export const ACTION_PROTOCOL = `
【本回合协议】(引擎强制,必须逐条遵守)
1. 单次提交:本回合**只调用一次 submit_turn**,在 body 里提交完整正文、在 options 里提交 1-4 个选项,以及所有状态变化。不要调用 set_options/add_clue/add_suspicion/add_link/award_ap/add_negative_impact 等分散工具。
2. 正文:body 必须包含完整叙事,以玩家本回合行动开头转述过程——「你到了 X 之后…」「你推开 X 的门…」「你俯下身检查…」,先写过程,再写发现与结果:玩家翻开了什么、看到了什么细节、NPC 说了什么原话(用引号)、环境发生了什么变化。严禁跳过过程直接给结果、严禁以总结句或氛围句开场、严禁输出「已生成回应完毕」「等待玩家下一步行动」「请做出你的选择」等占位文本,严禁用「已登记…」「正文已在上一段呈现」「接下来…由你决定」「请继续调查」等总结-指导式文本代替叙事。
3. 登记(按 submit_turn 字段):
   - 预生成核心证据被查实 → unlockedEvidenceIds(填【案件世界事实·叙事者视图】里证据行开头的方括号 ID,如 ev-1;必须满足解锁条件);
   - 自由探索/风味线索/次要观察 → notes(category/text,最多 5 条,不绑定核心证据);
   - 兼容字段 clues(可带 evidenceRef):仅在无法用 unlockedEvidenceIds/notes 表达时使用,不要与上面两项重复登记同一事实;
   - 新疑问 → suspicions;线索间因果/矛盾/支持 → links(fromRef/toRef/relation/note);已查明疑点 → resolvedSuspicions;
   - 关键突破 → awardAp(amount/reason);玩家鲁莽行为 → negativeImpact(reason);场景移动 → scene {name,desc}(玩家明确说「去/前往/回到某地」时必须填写,不要继续用旧场景);需要配图 → sceneImage。
   正文写了而字段没写,视为遗漏。
4. 选项:options 提供 1-4 个下一步行动,每项 cost 0 或 1;正文中严禁出现任何选项列表(「选项:」、数字/字母序号都不允许)。
5. 节奏:一次玩家行动只推进一个剧情步骤——最多 2 条线索、最多 1 个疑点、最多推进 1 个事件;禁止一回合连续完成多个调查目标。
6. 结案时机:当真相以「玩家眼前可见的关键揭示动作」当面揭示(凶手当面承认/人赃并获/铁证当众出示)时,正文完整描写揭示过程;不要自行调用 accuse——最终指控由玩家在界面发起并确认,你只负责把揭示过程写完整。
7. 校验失败:如果 submit_turn 返回错误,按错误修正字段后重新调用 submit_turn;不要改用旧工具。
`

/** 真相预生成协议:单独一次「导演环节」,禁止正文,只准提交真相 */
export const TRUTH_PROTOCOL = `

【真相预生成协议】(引擎强制,必须遵守)
1. 本回合唯一目标:构思完整案件真相,通过 save_case_outline 一次性提交。禁止输出正文,禁止调用其他工具。
2. 真相必须自洽:truth 能解释 premise 的一切异常,并且必须严格贴合玩家看到的场景描述(sceneDesc)、人物(如有)和物件;不能只按案件名另起一套人物/地点。keyEvidence 每条都指向真相,线索→结论唯一闭环。**证据可以是对话/证词矛盾/人物关系,也可以是物件/记录/时间线**(无 NPC 的日常解谜尤其允许纯物证闭环);物证要少而精、可理解,且必须是玩家生活常识内能理解的东西(严禁把核心推理建立在专业物件上)。
3. 按故事形态自选 caseType:murder=凶案 / mystery=悬疑谜案 / daily=日常轻推理。日常轻推理不需要凶手和手法——一个角色、一条关键证据也成立;不要为了凑结构硬编多余角色或证据。
4. 套路规避:结合【历史案件套路】提示,新案件的诡计/核心人物/设定不得与已玩案件雷同;允许变体,但手法机制与核心人物必须变化。若剧情只容纳一个角色,该角色就是核心,不必强行加人。
5. 严格遵守难度与误导强度(误导是反转体验的核心,强度按难度分级):
   - 简单:证据明显,误导 0-1 条且浅(稍加查证即识破),提示主动,玩家不易走偏。
   - 标准:误导 1-2 条且「半深」——基于事实、表面站得住,玩家正常调查会信以为真,但留有一两处可反转的暗门(细节矛盾/行动轨迹冲突/遗留物与本人不符),玩家查深才能识破。AI 顺着玩家自洽推理推进,不主动纠偏。
   - 困难:误导最多 3 条且「查不透」——误导证据链在玩家可查范围内完整站得住(身形相似、遗留物貌似吻合、可疑话语、动机表面成立),真相的关键证据藏在玩家「没想到要查」的地方;误导对象被玩家调查时维持可疑假象,洗清只发生在玩家找到更深层矛盾证据时。AI 允许玩家在错误方向走到头,反转更彻底。
6. 先想清楚再提交,不要重复调用 save_case_outline 提交多份真相。
7. 设计期解法要可审查:每条核心证据尽量给 accessPaths(sourceType/sourceId/conditionText,来源只能是 npc/location/item_combine);顶层给 minimalSolutionPath(description + requiredEvidenceIds + 可选 estimatedAp),它必须是「至少一条完整可玩解法」,只用于审查,不是运行时死锁检测。

${CASE_DESIGN_CONTRACT}`

/** 真相生成专用工具列表:只暴露 truthOnly 工具(save_case_outline) */
async function truthTools() {
  return (await getEffectiveTools()).filter((t) => TOOL_BY_NAME[t.function.name]?.truthOnly)
}

/** 游戏回合工具:生图开关关闭时剔除 add_scene_image——AI 完全不知道配图功能(省 token/不白调) */
async function gameTools(session: GameSession, stage = 'turn') {
  // 工具 schema 从 registry 读取（description/parameters 可被治理中心覆盖，executor 不变）
  const allTools = await getEffectiveTools()
  // 游戏回合可用工具:排除 truthOnly 工具(真相生成专用,开局/回合中不暴露——
  // 实测 AI 在开局会重复调 save_case_outline,虽无害但污染回合工具日志)
  const GAME_TOOLS = allTools.filter((t) => !TOOL_BY_NAME[t.function.name]?.truthOnly)
  // 阶段白名单:普通回合只给 submit_turn(一次提交),推理只给反馈工具,终局只给 accuse
  const allowed: Record<string, string[]> = {
    turn: ['submit_turn', 'add_scene_image', 'add_easter_egg'],
    reasoning: ['feedback_mind_palace'],
    accuse: ['accuse', 'add_scene_image'],
    scene_generate: ['set_scene_options'],
    // 开场只允许 start_game / set_options / 初始线索;禁止 submit_turn 覆盖开场正文
    opening: ['start_game', 'set_options', 'add_clue', 'add_suspicion', 'add_scene_image', 'add_easter_egg'],
  }
  const names = allowed[stage]
  const base = names ? GAME_TOOLS.filter((t) => names.includes(t.function.name)) : GAME_TOOLS
  return session.sceneImageTool === false ? base.filter((t) => t.function.name !== 'add_scene_image') : base
}

/** 真相生成失败分类:network(网络)/ api(API 错误)/ content(内容多次不过) */
export class TruthError extends Error {
  kind: 'network' | 'api' | 'content'
  constructor(kind: 'network' | 'api' | 'content', message: string) {
    super(message)
    this.kind = kind
  }
}

/** 把底层异常分类成用户可理解的错误类型 */
function classifyError(e: unknown): TruthError {
  const msg = e instanceof Error ? e.message : String(e)
  if (/fetch failed|abort|timeout|超时|ECONN|ETIMEDOUT/i.test(msg)) {
    return new TruthError('network', `网络连接失败,请检查网络后重试。(${msg})`)
  }
  if (/LLM 请求失败/.test(msg)) {
    return new TruthError('api', `API 错误: ${msg}`)
  }
  return new TruthError('content', msg)
}

/** 场景选择回合协议 */
export const SCENE_PROTOCOL = `

【本回合协议】(引擎强制)
1. 正文:只输出 50-100 字的「开局导语」——以主持人口吻渲染氛围与期待(如「灯下,三份卷宗摊开在旧木桌上…」),**严禁展开任何具体剧情、人物对话或案件细节**。具体案件设定全部交给 set_scene_options 的场景描述。
2. 调用 set_scene_options 提供 3 个类型各异、设定显著不同的场景选项(类别覆盖 日常/悬疑/犯罪 三种)。
3. 场景描述质量:每个候选 desc 必须简洁具体,包含明确时间与封闭/半封闭空间、1-2 个具体人物或身份关系钩子、一个令人在意的初始异常(反常对话/失踪物件/可疑痕迹);严禁写成空洞泛化的背景介绍。`

/**
 * 核心回合循环(入口):发送 → 执行工具 → 回传结果 → 再发送,直到无工具调用
 * countTurn=true 时回合数 +1(仅玩家行动类入口)
 * protocol:注入到消息末尾的回合协议(离模型注意力最近,遵循度最高)
 * 正文兜底:工具循环超限且无正文时,强制回弹一轮「只输出正文」的请求。
 *
 * 失败回滚:AP 预扣、玩家消息、工具改状态都发生在请求前/请求间。任何异常
 * (网络失败/API 400/超时)都必须回滚到回合开始前——否则玩家白扣 AP,
 * 历史里还会留下一条没被回应的行动,重试时 AI 看到重复指令(实测扣两次 AP)。
 */
async function runTurn(
  session: GameSession,
  userContent: string,
  countTurn = false,
  protocol?: string,
  callbacks: StreamCallbacks = {},
  preserveLastText = false,
  stage = 'turn',
  transcriptPlayer?: string,
): Promise<GameState> {
  const stateBefore = session.state
  // 必须拷贝数组:buildMessages 里的 trimHistory 会整体替换 session.messages,
  // 用 length 记长度会在裁剪后回滚出错(数组变短,length 赋值会补出空洞)
  const messagesBefore = session.messages.slice()
  const transcriptBefore = session.transcript.slice()
  const msgLoggedBefore = session.msgLogged ?? 0
  const narrativeMemoryBefore = session.narrativeMemory
  const contextStatsBefore = session.lastContextStats
  try {
    return await runTurnInner(session, userContent, countTurn, protocol, callbacks, preserveLastText, stage, transcriptPlayer)
  } catch (e) {
    session.state = stateBefore
    session.messages = messagesBefore
    session.transcript = transcriptBefore
    session.msgLogged = msgLoggedBefore
    session.narrativeMemory = narrativeMemoryBefore
    session.lastContextStats = contextStatsBefore
    throw e
  }
}

const NARRATIVE_STAGES = new Set<TranscriptStage>(['opening', 'turn', 'reasoning', 'accuse'])

function isNarrativeStage(stage: string): stage is TranscriptStage {
  return NARRATIVE_STAGES.has(stage as TranscriptStage)
}

/** 用完整 transcript 重建当前消息链(只保留玩家输入 + 正文,不含工具协议)。 */
function syncMessagesFromTranscript(session: GameSession): void {
  session.messages = transcriptToMessages(session.transcript)
  session.msgLogged = session.messages.length
}

/**
 * 回合成功后提交 transcript:
 * - 完整 transcript 模式(叙事默认):把本回合「玩家原文 + AI 完整正文」追加进 transcript,
 *   再用 transcript 全量重建 messages——工具调用/引擎修正/选项列表都不会留在上下文里;
 * - 旧压缩模式(fullNarrativeContext=false,仅测试基线):保留原滑动窗口 + NarrativeMemory 行为。
 *
 * 关键:玩家输入和正文都不摘要、不截断;只裁剪工具协议和冗余状态。
 */
function commitTranscript(
  session: GameSession,
  before: LlmMessage[],
  userContent: string,
  finalText: string,
  stage = 'turn',
  transcriptPlayer?: string,
): void {
  if (session.fullNarrativeContext !== false && isNarrativeStage(stage)) {
    const player = formatPlayerEntry(stage, transcriptPlayer ?? extractAction(userContent))
    session.transcript = appendTranscriptEntry(session.transcript, {
      turnId: String(session.state.turnId ?? ''),
      // 玩家行动/最终指控在 finishTurn 之前提交,回合号要预加 1;开局/推理不增加回合数
      turnNumber: session.state.turnCount + (stage === 'turn' || stage === 'accuse' ? 1 : 0),
      stage,
      player,
      narration: finalText,
    })
    syncMessagesFromTranscript(session)
    return
  }
  // 旧压缩模式:后续 buildMessages 的 trimHistory 会继续维护 NarrativeMemory
  const action =
    stage === 'reasoning'
      ? '提交推理'
      : stage === 'accuse'
        ? '最终指控'
        : stage === 'opening'
          ? '开局'
          : extractAction(userContent) || userContent
  let base = before
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i]
    if (message.role === 'user' && String(message.content ?? '').startsWith(userContent)) {
      base = session.messages.slice(0, i)
      break
    }
  }
  session.messages = [...base, { role: 'user', content: action }, { role: 'assistant', content: finalText }]
  // 不在收尾时裁剪:保留完整的「行动/正文」对,下一次 buildMessages 会整对裁掉并写入 Narrative Memory
  session.msgLogged = session.messages.length
}

/** 实际回合循环(异常由 runTurn 统一回滚) */
async function runTurnInner(
  session: GameSession,
  userContent: string,
  countTurn = false,
  protocol?: string,
  callbacks: StreamCallbacks = {},
  preserveLastText = false,
  stage = 'turn',
  transcriptPlayer?: string,
): Promise<GameState> {
  // 完整 transcript 模式:每回合开始先用 transcript 重建消息链,清掉上一回合的
  // 工具协议/引擎修正/选项兜底残留(玩家输入与正文原文在 transcript 中完整保留)
  if (session.fullNarrativeContext !== false && isNarrativeStage(stage)) syncMessagesFromTranscript(session)
  // 回合身份:每次 runTurn 一个新 turnId;submit_turn 用它做幂等,异常回滚时随 stateBefore 一起恢复
  beginTurn(session, stage)
  // 本回合开始前的干净历史:成功后把本回合压成「玩家行动 → 正文」两条,
  // 工具调用/工具结果只留在 logs/trace,不再污染下一轮上下文。
  const historyBefore = session.messages.slice()
  // 生图开关关闭:协议里的 add_scene_image 引导替换为空(AI 完全不知道配图功能)
  // 只有普通行动回合使用 ACTION_PROTOCOL;开局/推理/指控各有自己的提示词，
  // 不能把 submit_turn 协议塞给只暴露 start_game/feedback/accuse 的阶段。
  const protocolSource = protocol ?? (stage === 'turn' ? await stagePromptText('turn', 'action-protocol', ACTION_PROTOCOL) : '')
  const proto = protocolSource.replaceAll('__SCENE_IMAGE_HINT__', session.sceneImageTool === false ? '' : SCENE_IMAGE_HINT)
  // 推理/指控/开局不需要选项兜底,正文序号不按选项列表误判
  const noOptionsRound = protocol === '' || stage !== 'turn'
  const narrativeEvidence = buildEvidenceSnapshot(session.state).narrative
  const truthAnchor = session.state.caseTruth ? '\n\n' + formatNarrativeAnchor(session.state.caseTruth, narrativeEvidence) : ''
  session.messages.push({ role: 'user', content: userContent + proto + truthAnchor })
  // 剧情彩蛋引导:有候选池时,在玩家消息末尾提示可让旧案人物客串(离注意力最近,遵循度高;
  // 真相生成不走 runTurn,故彩蛋不污染真相结构)
  const eggHint = session.easterEggPool
    ? '\n【彩蛋·可选】若正文氛围合适,可让 system 中【彩蛋·可选】列的旧案人物以「路人/角落身影/随口一提」客串一次,并调用 add_easter_egg 登记。可不用。'
    : ''
  if (eggHint) {
    const last = session.messages[session.messages.length - 1]
    last.content = `${last.content}${eggHint}`
  }
  // 玩家动作提前提取(不依赖消息历史——长工具回合裁剪历史后会导致 action 丢失)
  const playerAction = extractAction(userContent)
  // 自动扣费(确定性,不再依赖 AI 调 spend_ap):玩家行动回合在请求前扣除
  if (countTurn) autoChargeAp(session, userContent)
  let finalText = ''
  let finalReasoning: string | null = null
  /** submit_turn 的一次性正文:命中后本回合不再请求模型 */
  let submittedBody = ''
  /** AI 本轮是否提供过选项(未提供时引擎回弹强制补调 set_options) */
  let hasSetOptions = false
  /** 正文是否被 max_tokens 截断(推理思考过长挤掉正文预算)——截断正文必须重写 */
  let truncated = false
  /** 本回合 singleton 工具已执行过(如 set_options,重复调用不再执行防空转) */
  const singletonUsed = new Set<string>()
  /** 连续「无正文 + 纯 set_options」轮数(≥2 视为空转,提前结束循环) */
  let emptyRounds = 0
  /** 回合节奏硬限制:防 AI 单回合工具调用超标(实测《深夜电台》回合 4 出现 14 次调用) */
  const used = new Map<string, number>()
  /** 本回合是否切换了场景(set_scene 调用过→正文合并用替换而非拼接) */
  let sceneSwitched = false

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    // 终局守卫:工具已把 phase 置为 ended(accuse/负面满→社交失败)后,不再发起新的 AI 请求
    if (session.state.phase === 'ended') break
    const binding = stageBinding(stage, ({ turn: 'action-protocol', opening: 'start-game-prompt', scene_generate: 'scene-protocol', reasoning: 'reasoning-prompt', accuse: 'accuse-prompt' } as Record<string, string>)[stage] ?? '')
    const { content, toolCalls, reasoning, truncated: isTruncated } = await chatCompletion(await buildMessages(session, stage), await gameTools(session, stage), { stage, promptId: binding.promptId, temperature: binding.temperature, maxTokens: binding.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId }, callbacks, binding.cfg)
    truncated = truncated || !!isTruncated
    // 记录思维链(取最后一次回复的,供前端诊断查看)
    if (reasoning) finalReasoning = reasoning

    if (toolCalls.length > 0) {
      // 记录正文(如有),AI 可能边写正文边调工具
      if (content?.trim()) {
        finalText = mergeBodyText(finalText, content.trim(), sceneSwitched)
        emptyRounds = 0
      }
      // 空转检测:无正文且本轮只有重复的「选项工具」→ 提前结束(AI 在浪费请求)
      if (content?.trim() || toolCalls.some((t) => !TOOL_BY_NAME[t.name]?.isOptionsTool)) {
        emptyRounds = 0
      } else {
        emptyRounds++
        if (emptyRounds >= 2) break
      }
      // 1. 回传 assistant 消息(含原始 tool_calls,API 要求)
      session.messages.push({ role: 'assistant', content, tool_calls: toolCalls.map((t) => t.raw) })
      // 2. 逐个执行工具,结果作为 tool 消息回传(DEBUG_TOOLS=1 时打印调用日志)
      if (g.debug?.includes('tools')) {
        console.log('[工具调用]', toolCalls.map((t) => `${t.name}(${JSON.stringify(t.args)})`).join(' | '))
      }
      for (let i = 0; i < toolCalls.length; i++) {
        const call = toolCalls[i]
        // 终局守卫:某个工具已把 phase 置为 ended(accuse/负面满→社交失败)后,
        // 同批剩余工具不再执行;但必须补全 tool 消息——否则 assistant(tool_calls)
        // 留下孤儿 tool_calls,下回合 API 400
        if (session.state.phase === 'ended') {
          // 例外:add_scene_image 只登记画面描述、不改变游戏状态——终局(指控/后日谈)后
          // 仍放行,供「后日谈配图」使用(否则 accuse 同批的 add_scene_image 会被拦截,
          // 结局图永远生成不了)
          if (call.name === 'add_scene_image') {
            const { state, result } = applyTool(session.state, call)
            session.state = state
            session.messages.push({ role: 'tool', tool_call_id: call.id, content: result.ok ? '已执行' : `执行失败: ${result.error}` })
            continue
          }
          for (let j = i; j < toolCalls.length; j++) {
            session.messages.push({ role: 'tool', tool_call_id: toolCalls[j].id, content: '引擎已拒绝:游戏已结束,不再执行工具。' })
          }
          break
        }
        const meta = TOOL_BY_NAME[call.name]
        // 场景切换工具:正文合并用替换而非拼接(从注册表元数据判断,不硬编码工具名)
        if (meta?.isSceneChange) sceneSwitched = true
        // 同回合只执行一次的工具:重复调用回弹提示(防 AI 空转)
        if (meta?.singleton) {
          // 提示明确「本回合尚未结束」——实测 AI 会误解为「以后都不用调工具」导致空转
          if (singletonUsed.has(call.name)) {
            session.messages.push({ role: 'tool', tool_call_id: call.id, content: `${call.name} 本回合已调用过,无需重复。本回合尚未结束——可继续调用其他工具,或直接输出正文结束本回合。` })
            continue
          }
        }
        // 节奏硬限制:add_clue/resolve 等超限直接拒绝执行(机制优于堆指令)
        const limit = ROUND_LIMITS[call.name]
        if (limit !== undefined) {
          const n = (used.get(call.name) ?? 0) + 1
          if (n > limit) {
            session.messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: `引擎已拒绝:本回合 ${call.name} 调用已达上限(${limit} 次)。节奏控制——一次行动只推进一个剧情步骤,剩余内容留给玩家后续回合推进。`,
            })
            continue
          }
          used.set(call.name, n)
        }
        const { state, result } = applyTool(session.state, call)
        session.state = state
        // 只有成功执行才占用 singleton;失败允许模型修正后重试
        if (result.ok && meta?.singleton) singletonUsed.add(call.name)
        if (result.ok && meta?.isOptionsTool) hasSetOptions = true
        if (call.name === 'submit_turn' && result.ok) {
          submittedBody = String(call.args.body ?? '').trim()
        }
        session.messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result.ok ? (result.feedback ?? '已执行') : `执行失败: ${result.error}`,
        })
      }
      // 游玩记录:本轮工具调用摘要
      callbacks.onTools?.(toolCalls.map((t) => ({ name: t.name, args: t.args })))
      // submit_turn 已一次性交齐正文+状态:不再请求下一轮
      if (submittedBody) {
        finalText = submittedBody
        break
      }
      continue // 进入下一轮请求(AI 看到工具结果后继续)
    }

    // 3. 无工具调用 → 这是最终回复
    if (content?.trim()) {
      finalText = mergeBodyText(finalText, content.trim(), sceneSwitched)
    }
    // 正文质量保障(空/占位/夹带选项/截断/重复开头 → 回弹重写)
    const quality = await ensureQualityText(session, finalText, finalReasoning, { truncated, noOptionsRound }, callbacks, stage)
    finalText = quality.text
    finalReasoning = quality.reasoning
    // 推理/指控回合无需选项兜底(指控漏调 accuse 时不该被带偏成普通回合)
    if (!noOptionsRound) await ensureOptions(session, countTurn, hasSetOptions, callbacks, stage)
    // 回合收尾:最终 AP 归零才开放终局判定(中途扣费又被奖励恢复不误触发)
    session.state = checkApExhausted(session.state)
    commitTranscript(session, historyBefore, userContent, finalText, stage, transcriptPlayer)
    return finishTurn(session, finalText, countTurn, finalReasoning, playerAction, preserveLastText)
  }

  // 4. 超限保护:正文为空/占位/夹带选项列表/被截断/与上回合重复时,回弹一轮「只准输出正文」的请求(不提供工具)
  //    终局(accuse/社交失败)后不再重写正文/补选项——胜负已定,避免额外 AI 请求污染历史
  if (session.state.phase !== 'ended') {
    // 正文质量保障(空/占位/夹带选项/截断/重复开头 → 回弹重写)
    const quality = await ensureQualityText(session, finalText, finalReasoning, { truncated, noOptionsRound }, callbacks, stage)
    finalText = quality.text
    finalReasoning = quality.reasoning
    if (!noOptionsRound) await ensureOptions(session, countTurn, hasSetOptions, callbacks, stage)
  }
  session.state = checkApExhausted(session.state)
  commitTranscript(session, historyBefore, userContent, finalText, stage, transcriptPlayer)
  // 终局(指控/社交失败)回合:保留上一回合剧情正文(否则 phase 置 ended 后这里把 lastText 覆盖为空,主正文区被清空)
  return finishTurn(session, finalText, countTurn, finalReasoning, playerAction, preserveLastText)
}

/**
 * 正文质量保障:检测最终正文是否不合格(被截断/空泛占位/夹带选项列表/与上回合重复开头),
 * 不合格则回弹一轮「只输出正文」的强制请求(forceRewrite)。
 * 推理/指控回合(noOptionsRound)正文是主人公的推理梳理,含「1./2./3.」序号属正常,
 * 不按「夹带选项列表」误判。
 * @returns 校验(必要时重写)后的正文与思维链;思维链仅在重写返回新值时更新
 */
async function ensureQualityText(
  session: GameSession,
  finalText: string,
  finalReasoning: string | null,
  opts: { truncated: boolean; noOptionsRound: boolean },
  callbacks: StreamCallbacks,
  stage = 'turn',
): Promise<{ text: string; reasoning: string | null }> {
  const needsRewrite =
    opts.truncated ||
    isPlaceholderText(finalText) ||
    (!opts.noOptionsRound && hasOptionList(finalText)) ||
    hasRepeatPrefix(finalText, session.state.lastText)
  if (!needsRewrite) return { text: finalText, reasoning: finalReasoning }
  const rewrite = await forceRewrite(session, callbacks, stage)
  return { text: rewrite.text, reasoning: rewrite.reasoning ?? finalReasoning }
}

/** 强制重写:正文为空/占位时,回弹一轮「只输出正文」(不提供工具),要求写实际内容 */
async function forceRewrite(
  session: GameSession,
  callbacks: StreamCallbacks,
  stage = 'turn',
): Promise<{ text: string; reasoning: string | null }> {
  session.messages.push({
    role: 'user',
    content:
      '【引擎强制】你的正文为空、只是占位话、夹带了选项列表、被截断、过短、或与上一回合重复开头!请立即输出有效的正文:第一段直接描写玩家刚才行动的直接结果——被问的 NPC 如何回应(原话)、看到了什么细节、现场发生了什么。严禁以总结句或氛围句开场(如"雨幕中,案情逐渐成形");严禁用"已登记…""正文已在上一段呈现""接下来…由你决定""请继续调查"等总结-指导式文本代替叙事——必须让玩家经历调查过程(翻开了什么、看到了什么、环境如何);严禁复制上一回合的句子开头。禁止输出"已生成回应完毕""等待玩家下一步行动"等占位文本;严禁在正文中列出选项(禁止「选项:」和 "1. 2. 3." 这类序号,选项由引擎生成)。本轮不允许调用任何工具,只输出正文。',
  })
  const binding = stageBinding(stage, stage === 'turn' ? 'action-protocol' : '')
  const retry = await chatCompletion(await buildMessages(session, stage), [], { stage, promptId: binding.promptId || undefined, temperature: binding.temperature, maxTokens: binding.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId }, callbacks, binding.cfg)
  const text = retry.content?.trim() ?? ''
  return {
    text: retry.truncated || isPlaceholderText(text) ? '(AI 未产生有效回复,请重试)' : text,
    reasoning: retry.reasoning,
  }
}

/**
 * 自动扣费(确定性,spend_ap 工具已移除——扣费不再依赖 AI):
 * - 自由行动:一律 1 AP
 * - 选项:按 AI 在 set_options 标注的 cost(0=免费追问,1=扣 1)
 * - 推理/指控/开局/切换:0(不匹配选项文本且非自由行动)
 */
function autoChargeAp(session: GameSession, userContent: string): void {
  const action = extractAction(userContent)
  let cost = 0
  if (action.startsWith('自由行动:')) {
    cost = 1
  } else {
    cost = session.state.options.find((o) => o.text === action)?.cost ?? 0
  }
  if (cost > 0) {
    session.state = { ...session.state, ap: Math.max(0, session.state.ap - cost) }
  }
}

/**
 * 引擎兜底回弹:注入一条指令消息 → 再请求一轮 → 执行返回的工具调用(若有)。
 * 用于「AI 漏调必需工具」的补调场景(漏调 set_options / 漏调 start_game)。
 * 注意:此路径不经过 runTurn 的 singleton / ROUND_LIMITS 守卫——它是引擎自己发起的补调。
 */
async function retryWithTools(session: GameSession, instruction: string, callbacks: StreamCallbacks, stage = 'turn'): Promise<void> {
  session.messages.push({ role: 'user', content: instruction })
  const binding = stageBinding(stage, '')
  const retry = await chatCompletion(await buildMessages(session, stage), await gameTools(session, stage), { stage, promptId: binding.promptId || undefined, temperature: binding.temperature, maxTokens: binding.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId }, callbacks, binding.cfg)
  if (retry.toolCalls.length > 0) {
    session.messages.push({ role: 'assistant', content: retry.content, tool_calls: retry.toolCalls.map((t) => t.raw) })
    for (const call of retry.toolCalls) {
      const { state, result } = applyTool(session.state, call)
      session.state = state
      session.messages.push({ role: 'tool', tool_call_id: call.id, content: result.ok ? '已执行' : `错误: ${result.error}` })
    }
  } else {
    session.messages.push({ role: 'assistant', content: retry.content ?? '' })
  }
}

/**
 * 引擎兜底:玩家行动回合若 AI 忘了调 set_options,回弹一轮强制补调,
 * 保证选项按钮永远有内容(否则会出现「正文更新了、选项还是旧的」)。
 */
async function ensureOptions(
  session: GameSession,
  countTurn: boolean,
  hasSetOptions: boolean,
  callbacks: StreamCallbacks,
  stage = 'turn',
): Promise<void> {
  if (!countTurn || hasSetOptions || session.state.phase === 'ended') return
  const optionsTool = (await gameTools(session, stage)).find((t) => TOOL_BY_NAME[t.function.name]?.isOptionsTool)?.function.name ?? 'set_options'
  await retryWithTools(
    session,
    optionsTool === 'submit_turn'
      ? '【引擎】请立即调用 submit_turn:把本轮完整正文放进 body,并在 options 里提供 1-4 个下一步行动选项;不要输出工具之外的正文。'
      : `【引擎】你还没有调用 ${optionsTool} 提供下一轮的行动选项!请立即调用 ${optionsTool} 提供 1-4 个选项,不需要输出正文。`,
    callbacks,
    stage,
  )
}

/**
 * 检测正文是否夹带选项列表:AI 常犯的错误是把 set_options 的选项又抄进正文。
 * 信号:显式「选项:」标题;或连续 ≥3 个以序号(数字/A./-)开头的行。
 * (推理反馈的「1. 凶手:…2. 手法:…」不含「选项:」且多成段,不触发)
 */
function hasOptionList(text: string): boolean {
  if (/选项\s*[:：]/.test(text)) return true
  const lines = text.split('\n').map((l) => l.trim())
  let seq = 0
  for (const l of lines) {
    if (/^(\d+[\.、)]|[A-D][\.、])\s*/.test(l)) {
      seq++
      if (seq >= 3) return true
    } else if (!l || /^-{3,}\s*$/.test(l)) {
      // 空行/分隔线不打断序号组(「--- 选项:」格式中间常有空行)
      // 故意不清零:连续序号可跨空行累计,成段正文不受影响
    } else {
      seq = 0
    }
  }
  return false
}

/** 检测正文是否为「空泛占位」:空、纯过渡句、占位话、总结-指导型、过短 */
function isPlaceholderText(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  // 占位/空泛模式(如「已生成回应完毕」「等待玩家下一步行动」「请做出你的选择」)
  if (/(已生成|回应完毕|等待玩家|等待你的选择|请做出你的选择|选项已列出|下一步行动)/.test(t)) return true
  // 总结-指导型空泛(「正文已在上一段呈现」「已登记你找到…」「接下来…由你决定」
  // 「请继续调查」——AI 写机制层面的回合总结,而不是叙事)
  if (/正文已在|已登记你|请继续调查|由你决定|行动方向已经为你准备好|本回合已/.test(t)) return true
  // 引擎通知格式混入正文(「🎯 关键发现!…行动点 +1」——AI 复述线索时模仿引擎格式,
  // 关键发现内容已自动登记进状态栏,正文只允许写发现过程)
  if (/行动点|AP\s*[+\-−]|🎯\s*关键发现!/.test(t)) return true
  // 过短(少于 60 字)——只拦「一句话糊弄」极端情况;
  // 有效但精炼的正文(80-100 字)按风格放行(字数不是质量标准)
  return t.length < 60
}

/**
 * 多轮工具循环正文合并
 * 策略:内容优先——新内容一律拼接(流式期间玩家看到 A+B,最终必须是 A+B,
 * 否则「流式后段消失」);仅两类情况替换:
 * 1. replace=true(本轮回合调用了 set_scene,场景切换,新场景替换旧场景)
 * 2. 两段重复(公共前缀 ≥12 或互相包含——AI 重写同一段)
 */
function mergeBodyText(prev: string, cur: string, replace = false): string {
  if (!prev) return cur
  // 场景切换:新场景正文直接替换旧场景——若按长度取较长者,旧场景正文更长的
  // 情况会保留旧场景,导致正文与 sceneName 错位
  if (replace) return cur
  const a = prev.trim()
  const b = cur.trim()
  // 公共前缀≥12 / 互相包含 / 行级内容重叠(工具循环 AI 重写相似正文) → 视为重复,保留较长者
  if (hasSamePrefix(a, b, 12) || a.includes(b) || b.includes(a) || bodyOverlaps(a, b)) {
    return cur.length > prev.length ? cur : prev
  }
  return `${prev}\n\n${cur}`
}

/** 行级内容重叠检测:工具循环里 AI 每轮重写相似正文时,公共前缀/包含查不出
 * (措辞略异)——若 b 的多数行(≥40%,按前 15 字)在 a 中已有相同内容,视为重复 */
function bodyOverlaps(a: string, b: string): boolean {
  const aLines = new Set(a.split('\n').map((s) => s.trim()).filter((s) => s.length >= 8))
  if (aLines.size === 0) return false
  const bLines = b.split('\n').map((s) => s.trim()).filter((s) => s.length >= 8)
  if (bLines.length === 0) return false
  let hit = 0
  for (const bl of bLines) {
    const key = bl.slice(0, 15)
    if ([...aLines].some((al) => al.startsWith(key) || key.startsWith(al.slice(0, 15)))) hit++
  }
  return hit / bLines.length >= 0.4
}

/** 两段文本公共前缀长度(重复检测) */
function hasSamePrefix(a: string, b: string, min: number): boolean {
  let common = 0
  const max = Math.min(a.length, b.length, 40)
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) common++
    else break
  }
  return common >= min
}

/** 检测正文是否与上一回合正文重复开头(AI 复制旧文本糊弄,
 * 实测《停摆的钟表行》两回合都以「夜风从门缝里灌进来」开头)
 */
function hasRepeatPrefix(text: string, lastText: string): boolean {
  if (!lastText) return false
  const a = text.trim()
  const b = lastText.trim()
  let common = 0
  const max = Math.min(a.length, b.length, 40)
  for (let i = 0; i < max; i++) {
    if (a[i] === b[i]) common++
    else break
  }
  return common >= 12
}

/** 从回合消息中提取玩家动作(去掉协议与前缀) */
function extractAction(content: string): string {
  const idx = content.indexOf('【本回合协议】')
  const base = idx >= 0 ? content.slice(0, idx) : content
  return base
    .replace(/^【行动】玩家:/, '')
    .replace(/^【[^】]*】/, '')
    .trim()
}

/** 回合收尾:更新正文/思维链/玩家动作/回合数
 * 注意:不在本回合清除 isNew(新内容标注)——玩家需要看完整轮状态栏;
 * isNew 由 store wrap 在下一回合开始时清除(标注保持到玩家做出下个行动) */
function finishTurn(
  session: GameSession,
  finalText: string,
  countTurn: boolean,
  finalReasoning: string | null,
  playerAction: string,
  /** 非叙事回合(推理反馈/最终指控)为 true 时保留上回合正文:AI 输出是反馈/判定,
   *  已由 ReasoningPanel/Ending 单独展示,覆盖成它会挤掉玩家正在看的剧情正文(#9) */
  preserveLastText = false,
): GameState {
  // 证据发现可能在本回合发生:同步到 state.evidenceDiscovered 并刷新会话视图
  session.state = syncEvidenceDiscovery({
    ...session.state,
    lastText: preserveLastText ? session.state.lastText : finalText,
    lastReasoning: finalReasoning,
    lastAction: playerAction,
    turnCount: countTurn ? session.state.turnCount + 1 : session.state.turnCount,
  })
  refreshEvidenceSnapshot(session)
  return session.state
}

/** 真相审查官 prompt(治理中心可编辑;{{truthJson}} 会被替换) */
export const REVIEW_TRUTH_PROMPT = `【真相审查】请扮演独立的逻辑审查官(不是生成者本人),按清单严格审查以下案件真相 JSON:
{{truthJson}}
审查清单:
1. 按 caseType 检查形态结构:murder/mystery 查凶手动机与手法是否成立;daily 查谜题机制是否自洽、玩家能否通过关键证据自然推理出来。
2. truth 能否解释 premise 的一切异常?有无无法解释的遗漏?
3. keyEvidence 每条是否「线索→结论」闭环,且结论唯一指向真相?有无牵强联想?是否过度依赖物证(玩家无法直观理解的专业物件/长篇细节)?关键证据是否以对话/证词矛盾/人物关系为主?
4. 误导(若有)是否基于事实、有解除方法?按难度核对强度:难度越高误导越深(标准=查深可识破;困难=误导链在可查范围内站得住、只留细节暗门);误导必须「能支撑错误结论」(否则玩家不会信、没有反转)又「留有一两处细节暗门供查深识破」(否则玩家无从洗清)。
5. 整体有无逻辑矛盾?玩家按 keyEvidence 调查,能否以当前难度合理地解出真相?
6. 设计期解法审查:每条核心证据的 accessPaths 是否指向真实存在的 npc/location/item_combine、条件是否能在游戏中被触发?minimalSolutionPath 是否给出、requiredEvidenceIds 是否都存在于 keyEvidence、estimatedAp 是否在当前难度与 AP 预算内?至少存在一条完整可玩解法;允许单证人/纯物证/无证人。缺少 minimalSolutionPath 或 accessPaths 明显不可达时判 FAIL。
输出固定格式,禁止输出其他内容:
审查结论:PASS 或 FAIL
修改意见:(FAIL 时给出具体问题清单供修正;PASS 时留空)

${CASE_DESIGN_CONTRACT}`

/** 真相修正 prompt(治理中心可编辑;{{truthJson}} / {{reviewAdvice}} 会被替换) */
export const TRUTH_REVISE_PROMPT = `【真相修正】你是案件作者,正在按独立审查官的 FAIL 意见修正当前真相。
【当前真相】
{{truthJson}}
【审查意见】
{{reviewAdvice}}
修正要求:
1. 只修改审查意见指出的问题;未被点名的设定、人物、证据 ID 尽量保持稳定,不要整篇重写或另起一套故事。
2. 修正后仍必须是完整 CaseTruth:结构、事实自洽、证据闭环、NPC 知识边界、误导强度都要满足契约。
3. accessPaths 与 minimalSolutionPath 必须同步修正,不能只改 truth 文本。
4. 必须调用 save_case_outline 一次性提交完整修正版;禁止输出玩家可见正文、解释或其他工具。
5. 不要为了通过审查而删掉关键证据/关键人物;如果审查意见本身与 CaseDesignContract 冲突,以契约为准并在修改中保持最小改动。

${CASE_DESIGN_CONTRACT}`

/** 推理复盘 prompt(治理中心可编辑;{{hypothesis}} 会被替换) */
export const REASONING_PROMPT = `【推理复盘】玩家向主人公陈述了推理:{{hypothesis}}。
正文:以主人公的视角**自然转述**这次推理——不是机械复述玩家原文,而是把推理融入当下的剧情语境:主人公是在什么情境下想到这些、以怎样的心理活动把线索串联起来,用符合他性格/口吻/文风的方式表达(「我认为凶手是X,因为…」的动机/手法/证据融入叙事)。然后辩证自洽性:引用的线索能否支撑结论、内部有无矛盾。若自洽,主人公确信这是真相(即使真相可能不同,主人公无从得知);若有明显矛盾,主人公自己发现。用 💭 内心描写,不直接说出真凶身份。
反馈:调用 feedback_mind_palace 验证推理「自洽性」——判断玩家推理在已发现线索下是否说得通,不对照案件真相(真相取决于关键线索,由终局判定揭晓)。本回合无需提供选项。`

/** 最终指控 prompt(治理中心可编辑;{{accusation}} 会被替换) */
export const ACCUSE_PROMPT = `【最终指控】玩家已在确认卡确认主张:{{accusation}}。
你的任务只有两件:①写完整结局正文;②调用 accuse 提交结局摘要与已发现证据引用。最终胜负已由 judge-claim 判定 AI 完成、由引擎应用,accuse 只负责结算与叙事,不要自行改判。
【正文】按下方【最终判定结果】选择方向,但不要改判:
- success=true:完整写出真相揭示/指认成功;被指认者的反应(慌张、挣扎、沉默或认罪,必须符合其身份、秘密与当场压力)、其他 NPC 的反应、主角的收束与后日谈;
- success=false:完整写出 NPC 的辩驳/嘲讽/反问、被冤枉者或旁观者的反应、主角的失误与代价,以及世界观内的后果;不得把未证实的真相写成已被揭穿。
所有 NPC 反应必须遵守导演本中的人物身份、秘密、立场和当前场景,不要凭空新增人物或设定。无凶手的谜案写真相余韵;凶案写对话、反应与后续交流。若想为后日谈配一张画面(如对峙/揭示真相的时刻),可调用 add_scene_image 描述。本回合无需提供选项。
【结算纪律】accuse 的 target/conclusion/evidence 按玩家主张填写;citedClueIds 必须引用【玩家已发现证据】里的证据 ID,不得引用未发现证据;summary 写完整结局摘要(剧情核心/手法/核心人物/结构特点),不要写胜负判断。`

/** 开局 prompt(治理中心可编辑) */
export const START_GAME_PROMPT = `【开局】玩家选择了场景《{{caseName}}》{{sceneDescPart}},难度:{{difficulty}}。请调用 start_game 开始游戏,并生成完整开场:初始环境描写(含第一个可观察的线索)、1-2 个主要疑点;然后必须调用 set_options 提供第一组行动选项(1-4 个,cost 0/1)。
【一致性】必须严格使用导演备忘录(caseTruth)中的核心人物、NPC 姓名、关键物件与真相;场景描述只用于环境/地点描写,严禁另起一套人物或改名。`

/* ---------------- 对外入口 ---------------- */

/** 开局:请求三个场景选项(historyTopics 为历史案件列表,用于防同质化) */
export async function requestSceneOptions(session: GameSession, historyTopics = '', callbacks: StreamCallbacks = {}): Promise<GameState> {
  const historyNote = historyTopics
    ? `\n【历史案件】(你已主持过以下案件,新案件的主题/谜题/设定不得与它们雷同,务必创新):${historyTopics}`
    : ''
  const protocol = await stagePromptText('scene_generate', 'scene-protocol', SCENE_PROTOCOL)
  return runTurn(
    session,
    `【开局】游戏开始,请提供三个场景选项。${historyNote}`,
    false,
    protocol,
    callbacks,
    false,
    'scene_generate',
  )
}

/** 场景选定后进入难度选择(纯流程切换,无需 AI 参与) */
export function enterDifficultySelect(session: GameSession): GameState {
  session.state = { ...session.state, phase: 'difficulty-select' }
  return session.state
}

/** 从难度选择返回场景选择(纯流程,无 AI 调用,可随时返回) */
export function backToSceneSelect(session: GameSession): GameState {
  session.state = { ...session.state, phase: 'scene-select' }
  return session.state
}

/** 玩家选定难度后一次性开局(场景+难度一起给 AI,只生成一次) */
export async function startGame(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: StreamCallbacks = {},
): Promise<GameState> {
  const caseName = session.state.caseName || session.state.sceneName || '未命名案件'
  const sceneDesc = session.state.sceneDesc
  const template = await stagePromptText('opening', 'start-game-prompt', START_GAME_PROMPT)
  // 开局属于叙事阶段:用 NarratorView 给完整世界事实(不含胜负判据),防自由行动穿帮
  const evidenceSnapshot = buildEvidenceSnapshot(session.state)
  const memo = session.state.caseTruth
    ? `\n\n${formatNarratorView(session.state.caseTruth, evidenceSnapshot.director)}`
    : ''
  const content = template
    .replace('{{caseName}}', caseName)
    .replace('{{sceneDescPart}}', sceneDesc ? `(${sceneDesc})` : '')
    .replace('{{difficulty}}', difficulty) + memo
  await runTurn(
    session,
    content,
    false,
    undefined,
    callbacks,
    false,
    'opening',
    `场景《${caseName}》 难度:${difficulty}`,
  )

  // 兜底:AI 漏调 start_game 时强制回弹补调(否则阶段不切换,界面停留在难度选择)
  if (session.state.phase !== 'playing') {
    await retryWithTools(
      session,
      '【引擎】你还没有调用 start_game 工具!请立即调用 start_game(难度已确定),本回合无需重复输出正文,直接开始游戏。',
      callbacks,
      'opening',
    )
  }
  // 开局也必须保证有第一组选项:开局不走 countTurn,ensureOptions 的常规入口不会触发
  if (session.state.phase === 'playing' && session.state.options.length === 0) {
    await ensureOptions(session, true, false, callbacks, 'opening')
  }
  // 选项兜底会向 messages 追加引擎指令/工具消息;transcript 模式下落盘前重建,保证快照干净
  if (session.fullNarrativeContext !== false) syncMessagesFromTranscript(session)
  // 回放动作覆盖:开局消息是引擎指令(「玩家选择了场景…请调用 start_game」),
  // 直接显示会泄漏指令原文,换成简短的人类可读描述
  session.state = { ...session.state, lastAction: `开局:场景《${caseName}》 难度:${difficulty}` }
  return session.state
}

/** 常规回合:玩家选择选项或自由行动 */
export function playerAction(session: GameSession, actionText: string, callbacks: StreamCallbacks = {}): Promise<GameState> {
  if (session.state.phase !== 'playing') return Promise.resolve(session.state)
  // 未知行动(不是当前选项/不是自由行动)直接拒绝,避免绕过 AP
  const cleanAction = extractAction(`【行动】玩家:${actionText}`)
  if (!cleanAction.startsWith('自由行动:') && !session.state.options.some((o) => o.text === cleanAction)) {
    session.state = { ...session.state, lastWarning: '该行动不在当前选项中;请选择选项或使用「自由行动:…」。' }
    return Promise.resolve(session.state)
  }
  // AP 耗尽:调查类行动(选项/自由行动)不再执行——这是最后机会,只允许提交推理或最终指控
  if (session.state.ap <= 0) {
    session.state = { ...session.state, lastWarning: '行动点已耗尽——这是最后机会:提交推理或发起最终指控。' }
    return Promise.resolve(session.state)
  }
  return runTurn(session, `【行动】玩家:${actionText}`, true, undefined, callbacks, false, 'turn')
}

/**
 * 推理复盘:玩家提交推理,AI 以主人公视角写推理梳理 + 引导式反馈
 * (0 AP,不消耗回合、不计回合数)
 * - 正文:主人公内心对推理的梳理(用 💭),不直接判定对错
 * - 反馈:feedback_mind_palace 引导式——引用线索让主人公自己发现矛盾,不直接说真凶
 * - preserveLastText=false:正文显示本次推理梳理(原 #9 保留旧剧情,改为协议引导叙事)
 */
export async function mindPalaceSubmit(session: GameSession, hypothesis: string, callbacks: StreamCallbacks = {}): Promise<GameState> {
  if (session.state.phase === 'ended') return session.state
  const template = await stagePromptText('reasoning', 'reasoning-prompt', REASONING_PROMPT)
  await runTurn(
    session,
    template.replace('{{hypothesis}}', hypothesis),
    false,
    '',
    callbacks,
    false,
    'reasoning',
    hypothesis,
  )
  // 兜底:模型只写正文、漏调 feedback_mind_palace 时强制补一轮
  if (!session.state.mindPalace.mode || !session.state.mindPalace.feedback) {
    await retryWithTools(
      session,
      '【引擎】你还没有调用 feedback_mind_palace!请立即调用它,给出 mode(guide/correct/complete)和 feedback,不要只输出正文。',
      callbacks,
      'reasoning',
    )
  }
  if (session.fullNarrativeContext !== false) syncMessagesFromTranscript(session)
  // 推理全文不放「行动」行(太长且玩家刚提交过),显示简短动作
  session.state = { ...session.state, lastAction: '提交推理' }
  return session.state
}

/** 最终指控 */
export async function accuse(
  session: GameSession,
  accusation: string,
  callbacks: StreamCallbacks = {},
  /** 结构化引用(未来 UI/测试可直接传玩家勾选的证据 ID) */
  structured?: { citedClueIds?: string[] },
): Promise<GameState> {
  if (session.state.phase === 'ended') return session.state
  const template = await stagePromptText('accuse', 'accuse-prompt', ACCUSE_PROMPT)
  const snapshot = buildEvidenceSnapshot(session.state)
  // 终局阶段可以看完整真相(AI 只写结局叙事;胜负仍由 JudgmentEngine 在 accuse 工具内判定)
  const memo = session.state.caseTruth ? '\n\n' + formatTruthMemo(session.state.caseTruth) : ''
  const evidenceLines = snapshot.narrative
    .map((item) => `· ${item.id} [${item.discovered ? '已发现' : item.disclosure}] ${item.label}`)
    .join('\n')
  const evidenceNote = evidenceLines ? `\n\n【玩家已发现证据(accuse.citedClueIds 须引用这些 ID)】\n${evidenceLines}` : ''
  const citationNote = structured?.citedClueIds?.length
    ? `\n\n【玩家勾选引用的证据 ID】${structured.citedClueIds.join('、')}`
    : ''
  const pendingVerdict = session.state.pendingClaimVerdict
  const verdictNote = pendingVerdict
    ? `\n\n【最终判定结果(引擎已应用,叙事 AI 不得改判)】\nresult: ${pendingVerdict.success ? 'success(胜利)' : 'fail(失败)'}\nreason: ${pendingVerdict.reason}\n目标匹配: ${pendingVerdict.targetMatched ? '是' : '否'} / 结论匹配: ${pendingVerdict.conclusionMatched ? '是' : '否'} / 证据匹配: ${pendingVerdict.evidenceMatched ? '是' : '否'}\n引用证据: ${pendingVerdict.citedClueIds?.join('、') || '无'}\n缺失证据: ${pendingVerdict.missingEvidenceIds?.join('、') || '无'}\n请按 result 写对应方向;result/胜负已定,不要重判,也不要把失败写成胜利。`
    : ''
  await runTurn(
    session,
    template.replace('{{accusation}}', accusation) + memo + verdictNote + evidenceNote + citationNote,
    true,
    '',
    callbacks,
    false,
    'accuse',
    accusation,
  )
  // 兜底:模型只写后日谈、漏调 accuse 时强制补一轮结算
  if (String(session.state.phase) !== 'ended') {
    await retryWithTools(
      session,
      '【引擎】你还没有调用 accuse!请立即调用 accuse,提交 target/conclusion/evidence/result/summary/citedClueIds,完成终局结算。',
      callbacks,
      'accuse',
    )
  }
  if (session.fullNarrativeContext !== false) syncMessagesFromTranscript(session)
  // 「行动」行只显示简短动作,不把引擎协议全文(「正文:判定结算后…」)回显成行动
  session.state = { ...session.state, lastAction: '最终指控' }
  refreshEvidenceSnapshot(session)
  return session.state
}

/* ---------------- 真相流程:StageExecutor + PipelineRuntime ---------------- */

interface TruthFlowVars {
  truth: CaseTruth | null
  review: { pass: boolean; advice: string }
  lastError: string
  metrics: { truthAttempts: number; reviseAttempts: number }
  directorNotes?: string
  run: {
    runId: string
    caseName: string
    sceneDesc: string
    difficulty: Difficulty
    historyTopics: string
    truthStart: number
  }
}

function readTruthFlowVars(ctx: OrchestratorContext): TruthFlowVars {
  const rawRun = (ctx.vars.run ?? {}) as Partial<TruthFlowVars['run']>
  const rawReview = ctx.vars.review as TruthFlowVars['review'] | undefined
  const rawMetrics = ctx.vars.metrics as TruthFlowVars['metrics'] | undefined
  return {
    truth: (ctx.vars.truth as CaseTruth | null) ?? null,
    review: rawReview ?? { pass: true, advice: '' },
    lastError: typeof ctx.vars.lastError === 'string' ? ctx.vars.lastError : '',
    metrics: rawMetrics ?? { truthAttempts: 0, reviseAttempts: 0 },
    directorNotes: typeof ctx.vars.directorNotes === 'string' ? ctx.vars.directorNotes : undefined,
    run: {
      runId: rawRun.runId ?? '',
      caseName: rawRun.caseName ?? '',
      sceneDesc: rawRun.sceneDesc ?? '',
      difficulty: rawRun.difficulty ?? '标准',
      historyTopics: rawRun.historyTopics ?? '',
      truthStart: typeof rawRun.truthStart === 'number' ? rawRun.truthStart : 0,
    },
  }
}

function truthFlowVars(vars: TruthFlowVars): Record<string, unknown> {
  return {
    truth: vars.truth,
    review: vars.review,
    lastError: vars.lastError,
    metrics: vars.metrics,
    directorNotes: vars.directorNotes,
    run: vars.run,
  }
}

/** 把真相协议注入消息历史;恢复执行时已存在则不重复注入。 */
function ensureTruthProtocolMessage(
  session: GameSession,
  defaultTruthProtocol: string,
  truthToolName: string,
  run: TruthFlowVars['run'],
  notes?: string,
): void {
  const already = session.messages.some(
    (m) => m.role === 'user' && String(m.content ?? '').startsWith('【真相预生成】'),
  )
  if (already) return
  const noteText = notes?.trim() ? `\n【流程补充上下文】${notes}` : ''
  const sceneLine = run.sceneDesc ? `\n【玩家看到的场景描述】${run.sceneDesc}` : ''
  const historyNote = run.historyTopics ? `\n${run.historyTopics}` : ''
  session.messages.push({
    role: 'user',
    content: `【真相预生成】玩家选择了场景《${run.caseName}》,难度:${run.difficulty}。请构思本局完整真相,调用 ${truthToolName} 提交。${sceneLine}${historyNote}` + defaultTruthProtocol + noteText,
  })
}

interface TruthExecutorDeps {
  session: GameSession
  callbacks: StreamCallbacks
  truthToolName: string
  defaultTruthProtocol: string
}

/**
 * 创建真相段执行器(truth_generate/review/revise + custom)。
 * 执行器不关闭持有 truth/review——全部从 ctx.vars 读写,
 * 因此可以从 checkpoint 恢复后继续执行。
 */
function createTruthStageExecutors(deps: TruthExecutorDeps): StageExecutor[] {
  const { session, callbacks, truthToolName, defaultTruthProtocol } = deps

  function nodeChatOptions(node: PipelineNode, fallbackPromptId: string) {
    const binding = resolvePipelineStageBinding(node, fallbackPromptId)
    return {
      promptId: binding.promptId,
      temperature: binding.params.temperature,
      maxTokens: binding.params.maxTokens,
      cfg: binding.cfg ?? undefined,
    }
  }

  const truthExecutor: StageExecutor = {
    id: 'truth',
    name: '真相执行器',
    stages: ['truth_generate', 'truth_confirm', 'truth_review', 'truth_revise'],
    execute: async (node, ctx): Promise<StageExecution> => {
      if (node.stageId === 'truth_generate') {
        const vars = readTruthFlowVars(ctx)
        ensureTruthProtocolMessage(session, defaultTruthProtocol, truthToolName, vars.run, vars.directorNotes)
        for (let attempt = 0; attempt < 3 && !vars.truth; attempt++) {
          vars.metrics.truthAttempts++
          try {
            const opts = nodeChatOptions(node, 'truth-protocol')
            const { toolCalls } = await chatCompletion(
              await buildMessages(session, node.stageId),
              await truthTools(),
              { stage: 'truth_generate', promptId: opts.promptId, temperature: opts.temperature, maxTokens: opts.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId },
              callbacks,
              opts.cfg,
            )
            const call = toolCalls.find((t) => t.name === truthToolName)
            if (!call) {
              // 没调/调错工具:补齐消息链后回弹
              pushRawTools(session, toolCalls, `本回合只能调用 ${truthToolName} 提交真相`)
              session.messages.push({
                role: 'user',
                content: `【引擎】你还没有通过 ${truthToolName} 提交真相!请立即构思并提交,本轮不需要输出正文。`,
              })
              continue
            }
            session.messages.push({ role: 'assistant', content: null, tool_calls: [call.raw] })
            const { state, result } = applyTool(session.state, call)
            session.state = state
            session.messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: result.ok ? '真相已接收。' : `执行失败: ${result.error}`,
            })
            if (result.ok && state.caseTruth) {
              vars.truth = state.caseTruth
            } else {
              vars.lastError = result.ok ? '真相未写入状态' : result.error
            }
          } catch (e) {
            throw classifyError(e)
          }
        }
        if (!vars.truth) {
          return { status: 'failed', message: `真相结构校验多次未通过: ${vars.lastError || 'AI 未提交真相'}`, vars: truthFlowVars(vars) }
        }
        return { status: 'ok', output: vars.truth, vars: truthFlowVars(vars) }
      }

      if (node.stageId === 'truth_confirm') {
        const vars = readTruthFlowVars(ctx)
        const truth = vars.truth
        if (!truth) return { status: 'failed', message: '真相尚未生成，无法确认' }
        if (ctx.human) {
          if (ctx.human.action === 'cancel') {
            return { status: 'failed', message: '玩家取消了真相确认', vars: truthFlowVars(vars) }
          }
          return { status: 'ok', output: truth, vars: truthFlowVars(vars) }
        }
        const keyEvidenceCount = truth.keyEvidence?.length ?? 0
        return {
          status: 'waiting',
          gate: {
            title: '确认案件真相',
            description: `案件前提：${truth.premise}\n关键证据：${keyEvidenceCount} 条`,
            input: 'choice',
            options: [
              { id: 'accept', label: '确认并继续审查' },
              { id: 'cancel', label: '取消本次生成' },
            ],
            context: { premise: truth.premise, keyEvidenceCount },
          },
        }
      }

      if (node.stageId === 'truth_review') {
        const vars = readTruthFlowVars(ctx)
        if (!vars.truth) return { status: 'failed', message: '真相尚未生成,无法审查' }
        try {
          vars.review = await reviewTruth(session, vars.truth, callbacks, node)
        } catch (e) {
          throw classifyError(e)
        }
        return { status: 'ok', output: vars.review, vars: truthFlowVars(vars) }
      }

      if (node.stageId === 'truth_revise') {
        const vars = readTruthFlowVars(ctx)
        if (!vars.truth) return { status: 'failed', message: '真相尚未生成,无法修正' }
        const reviseBinding = resolvePipelineStageBinding(node, 'truth-revise')
        const reviseTemplate = await loadPrompt(reviseBinding.promptId, TRUTH_REVISE_PROMPT)
        for (let attempt = 0; attempt < 2 && !vars.review.pass; attempt++) {
          vars.metrics.reviseAttempts++
          const truthJson = JSON.stringify(vars.truth, null, 1)
          const reviseContent = reviseTemplate.includes('{{reviewAdvice}}')
            ? reviseTemplate.replace('{{truthJson}}', truthJson).replace('{{reviewAdvice}}', vars.review.advice)
            : reviseTemplate + '\n\n【审查意见】\n' + vars.review.advice
          session.messages.push({ role: 'user', content: reviseContent })
          try {
            const opts = nodeChatOptions(node, 'truth-revise')
            const { toolCalls } = await chatCompletion(
              await buildMessages(session, node.stageId),
              await truthTools(),
              { stage: 'truth_revise', promptId: opts.promptId, temperature: opts.temperature, maxTokens: opts.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId },
              callbacks,
              opts.cfg,
            )
            const call = toolCalls.find((t) => t.name === truthToolName)
            if (!call) {
              pushRawTools(session, toolCalls, `本回合只能调用 ${truthToolName} 提交修正后的真相`)
              session.messages.push({
                role: 'user',
                content: `【引擎】请根据审查意见调用 ${truthToolName} 提交修正后的完整真相。`,
              })
              continue
            }
            session.messages.push({ role: 'assistant', content: null, tool_calls: [call.raw] })
            const { state, result } = applyTool(session.state, call)
            session.state = state
            session.messages.push({
              role: 'tool',
              tool_call_id: call.id,
              content: result.ok ? '修正后的真相已接收。' : `执行失败: ${result.error}`,
            })
            if (result.ok && state.caseTruth) {
              vars.truth = state.caseTruth
              vars.review = { pass: true, advice: '' } // 修正后仅结构校验,直接接受
            }
          } catch (e) {
            throw classifyError(e)
          }
        }
        if (!vars.review.pass) {
          return { status: 'failed', message: `真相审查未通过且修正失败: ${vars.review.advice.slice(0, 200)}`, vars: truthFlowVars(vars) }
        }
        return { status: 'ok', output: vars.truth, vars: truthFlowVars(vars) }
      }

      return { status: 'failed', message: `未知真相阶段: ${node.stageId}` }
    },
  }

  const customExecutor: StageExecutor = {
    id: 'custom',
    name: '自定义阶段执行器',
    stages: ['custom'],
    execute: async (node, ctx): Promise<StageExecution> => {
      if (!node.promptId) return { status: 'skipped', message: '自定义阶段未选择提示词' }
      const prompt = await loadPrompt(node.promptId, '')
      if (!prompt.trim()) return { status: 'skipped', message: `提示词 ${node.promptId} 为空` }
      const opts = nodeChatOptions(node, node.promptId)
      const content = `【流程阶段·${node.name ?? node.stageId}】\n${prompt}`
      session.messages.push({ role: 'user', content })
      const result = await chatCompletion(
        await buildMessages(session, node.stageId),
        [],
        { stage: node.stageId, promptId: opts.promptId, temperature: opts.temperature, maxTokens: opts.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId },
        callbacks,
        opts.cfg,
      )
      const text = result.content?.trim() ?? ''
      session.messages.push({ role: 'assistant', content: text })
      const prev = typeof ctx.vars.directorNotes === 'string' ? ctx.vars.directorNotes : ''
      const directorNotes = [prev, text].filter(Boolean).join('\n')
      return { status: 'ok', output: text, vars: { directorNotes } }
    },
  }

  return [truthExecutor, customExecutor]
}

function truthRuntimeTopology(): PipelineTopology {
  const sub = getRuntimeSubTopology(loadPipelineTopology())
  if (!sub || sub.nodes.length === 0) {
    throw new TruthError('content', '流程拓扑缺少可执行的真相阶段,请检查治理中心流程设置')
  }
  return sub
}

interface TruthFlowOptions {
  initialVars?: Record<string, unknown>
  checkpoint?: PipelineCheckpoint
  decision?: HumanGateDecision
}

interface TruthFlowOutcome {
  run: PipelineRuntimeResult
  truth: CaseTruth | null
  review: { pass: boolean; advice: string }
  lastError: string
}

async function runTruthFlow(session: GameSession, callbacks: StreamCallbacks, options: TruthFlowOptions): Promise<TruthFlowOutcome> {
  const topology = truthRuntimeTopology()
  const truthToolName = Object.values(TOOL_BY_NAME).find((d) => d.truthOnly)?.name ?? 'save_case_outline'
  const defaultTruthProtocol = await loadPrompt('truth-protocol', TRUTH_PROTOCOL)
  const runtime = new PipelineRuntime({
    topology,
    executors: createStageExecutorRegistry(createTruthStageExecutors({ session, callbacks, truthToolName, defaultTruthProtocol })),
    store: createMemoryCheckpointStore(),
    runIdPrefix: `${session.runId}-truth`,
  })
  const run = options.checkpoint
    ? await runtime.resume(options.checkpoint, options.decision)
    : await runtime.run({ initialVars: options.initialVars })
  const vars = run.context.vars as Partial<TruthFlowVars>
  return {
    run,
    truth: (vars.truth as CaseTruth | null) ?? null,
    review: (vars.review as TruthFlowVars['review']) ?? { pass: true, advice: '' },
    lastError: typeof vars.lastError === 'string' ? vars.lastError : '',
  }
}

/**
 * 收尾:waiting → 把 checkpoint/gate 挂到会话上(供 Game State Machine 恢复);
 * 失败/成功 → 清暂停点并抛业务错误或返回真相。
 */
function finalizeTruthFlow(session: GameSession, flow: TruthFlowOutcome): CaseTruth {
  if (flow.run.status === 'waiting') {
    if (!flow.run.checkpoint || !flow.run.gate) {
      throw new TruthError('content', '流程暂停但缺少检查点,无法恢复')
    }
    session.pipelinePause = { checkpoint: flow.run.checkpoint, gate: flow.run.gate }
    throw new TruthError('content', `真相流程暂停于「${flow.run.gate.title}」:等待玩家操作后恢复`)
  }
  session.pipelinePause = undefined
  if (flow.run.status !== 'completed') {
    const failed = Object.values(flow.run.results).find((r) => r.status === 'failed')
    if (failed?.error instanceof TruthError) throw failed.error
    throw new TruthError('content', flow.run.error || failed?.message || '真相流程执行失败')
  }
  if (!flow.truth) {
    throw new TruthError('content', `真相结构校验多次未通过: ${flow.lastError || 'AI 未提交真相'}`)
  }
  if (!flow.review.pass) {
    const reviseNode = getPipelineNode(loadPipelineTopology(), 'truth_revise')
    if (!reviseNode || !reviseNode.enabled) {
      throw new TruthError('content', '真相审查未通过,且治理中心已停用真相修正阶段')
    }
    throw new TruthError('content', `真相审查未通过且修正失败: ${flow.review.advice.slice(0, 200)}`)
  }
  return flow.truth
}

/** 清除导演环节消息(成功/失败都清;恢复暂停时保留)。 */
function cleanupDirectorMessages(session: GameSession, truthStart: number): void {
  // 按内容定位整个导演环节的起点(trimHistory 裁剪后 truthStart 索引会失效)。
  const markers = ['【真相预生成】', '【流程阶段·', '【真相审查】', '【审查未通过】']
  let cut = truthStart
  for (let i = 0; i < session.messages.length; i++) {
    const m = session.messages[i]
    if (m.role === 'user' && markers.some((prefix) => String(m.content ?? '').startsWith(prefix))) {
      cut = Math.min(cut, i)
    }
  }
  session.messages = session.messages.slice(0, cut)
}

/**
 * 真相预生成:选完难度后单独调用(导演环节,不进回合循环)。
 * 流程由治理中心的流程拓扑编排,由 PipelineRuntime 执行 truth 段:
 *   truth_generate(结构校验最多 3 次) → truth_review(FAIL → truth_revise;PASS → 结束)
 *   → truth_revise(按审查意见修正,最多 2 次)
 * 默认拓扑与旧行为完全一致;阶段可停用/删除/重排/加条件分支。
 * 失败:抛 TruthError(分类 network/api/content),绝不静默降级开局。
 * 暂停:把 checkpoint/gate 写入 session.pipelinePause,玩家决定后调用 resumeGenerateTruth。
 */
export async function generateTruth(
  session: GameSession,
  difficulty: Difficulty,
  historyTopics: string,
  callbacks: StreamCallbacks = {},
): Promise<CaseTruth> {
  const caseName = session.state.caseName || session.state.sceneName || '未命名案件'
  const sceneDesc = session.state.sceneDesc || ''
  const truthStart = session.messages.length
  const initialVars: Record<string, unknown> = {
    truth: null,
    review: { pass: true, advice: '' },
    lastError: '',
    metrics: { truthAttempts: 0, reviseAttempts: 0 },
    directorNotes: '',
    run: { runId: session.runId, caseName, sceneDesc, difficulty, historyTopics, truthStart },
    state: {
      phase: session.state.phase,
      turnCount: session.state.turnCount,
      ap: session.state.ap,
      difficulty,
    },
  }
  let paused = false
  try {
    const flow = await runTruthFlow(session, callbacks, { initialVars })
    if (flow.run.status === 'waiting') paused = true
    return finalizeTruthFlow(session, flow)
  } finally {
    if (!paused) cleanupDirectorMessages(session, truthStart)
  }
}

/**
 * Game State Machine → Runtime 的恢复入口:
 * 玩家对暂停闸门作出决定后调用;checkpoint 从 session.pipelinePause 读取。
 */
export async function resumeGenerateTruth(
  session: GameSession,
  decision: HumanGateDecision,
  callbacks: StreamCallbacks = {},
): Promise<CaseTruth> {
  const pause = session.pipelinePause
  if (!pause) throw new TruthError('content', '没有可恢复的真相流程暂停点')
  const phaseError = truthResumePhaseError(session.state.phase)
  if (phaseError) throw new TruthError('content', phaseError)
  const runMeta = (pause.checkpoint.vars.run ?? {}) as { truthStart?: number }
  const truthStart = typeof runMeta.truthStart === 'number' ? runMeta.truthStart : session.messages.length
  let paused = false
  try {
    const flow = await runTruthFlow(session, callbacks, { checkpoint: pause.checkpoint, decision })
    if (flow.run.status === 'waiting') paused = true
    return finalizeTruthFlow(session, flow)
  } finally {
    if (!paused) cleanupDirectorMessages(session, truthStart)
  }
}

/** 把 AI 的异常工具调用(非 save_case_outline)补齐消息链并回传拒绝反馈 */
function pushRawTools(session: GameSession, toolCalls: Array<{ raw: NonNullable<LlmMessage['tool_calls']>[number] }>, feedback: string): void {
  if (toolCalls.length > 0) {
    session.messages.push({ role: 'assistant', content: null, tool_calls: toolCalls.map((t) => t.raw) })
    for (const c of toolCalls) {
      session.messages.push({ role: 'tool', tool_call_id: c.raw.id, content: feedback })
    }
  }
}

/** 独立审查官:按形态清单检查真相,输出固定格式,引擎解析 PASS/FAIL */
async function reviewTruth(
  session: GameSession,
  truth: CaseTruth,
  callbacks: StreamCallbacks,
  node?: PipelineNode,
): Promise<{ pass: boolean; advice: string }> {
  const binding = resolvePipelineStageBinding(node, 'truth-review')
  const reviewTemplate = await loadPrompt(binding.promptId, binding.promptId === 'truth-review' ? REVIEW_TRUTH_PROMPT : '')
  session.messages.push({
    role: 'user',
    content: reviewTemplate.replace('{{truthJson}}', JSON.stringify(truth, null, 1)),
  })
  const retry = await chatCompletion(await buildMessages(session, 'truth_review'), [], { stage: 'truth_review', promptId: binding.promptId, temperature: binding.params.temperature, maxTokens: binding.params.maxTokens, runId: session.runId, turn: session.state.turnCount, turnId: session.state.turnId }, callbacks, binding.cfg ?? undefined)
  const text = retry.content ?? ''
  const pass = /审查结论\s*[:：]\s*PASS/i.test(text)
  const m = text.match(/修改意见\s*[:：]\s*([\s\S]*)/)
  return { pass, advice: m?.[1]?.trim().slice(0, 500) || (pass ? '' : '审查未通过,请重新审视真相设定(未给出具体意见)') }
}

/** 切换场景 */
export async function switchScene(session: GameSession, callbacks: StreamCallbacks = {}): Promise<GameState> {
  if (session.state.phase === 'ended') return session.state
  // 切换场景必须先进入 scene-select;set_scene_options 在 playing 会拒绝
  session.state = { ...session.state, phase: 'scene-select' }
  const protocol = await stagePromptText('scene_generate', 'scene-protocol', SCENE_PROTOCOL)
  return runTurn(
    session,
    '【切换场景】玩家请求切换场景(游戏状态将自动重置)。',
    false,
    protocol,
    callbacks,
    false,
    'scene_generate',
  )
}
