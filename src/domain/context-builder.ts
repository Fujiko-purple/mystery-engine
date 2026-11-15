/**
 * ContextBuilder —— 三层上下文组装(纯 TypeScript,不依赖 React / 不调用 LLM)。
 *
 * 三层:
 * 1. Game State   当前事实:AP/线索/疑点/关系/场景 + 叙事可见证据 + NPC 可见知识;
 * 2. Event History 最近消息:玩家行动 + 正文,按 token 预算保留最近窗口;
 * 3. Narrative Memory 历史压缩:action/body 摘要 + 关键事件索引 + NPC 原话来源,
 *    在历史被裁掉后继续注入,保证长局 NPC 不失忆、前后设定不漂移。
 *
 * 安全边界:
 * - 只接收 EvidenceRegistry 的 narrative 视图;director-only / 未发现证据不会进入正文上下文;
 * - NPC 知识只渲染 visibleFacts,hiddenFacts(秘密/凶手身份)永不进入 prompt;
 * - 摘要只由历史正文/玩家行动确定性生成,不把完整 truth 塞进上下文。
 */

import { CLUE_ICONS, type ClueCategory, type GameState } from '../engine/types'
import type { EvidenceView } from './evidence-registry'
import { visibleNpcKnowledge, type NpcKnowledge, type NpcKnowledgeView } from './npc-knowledge'

/** 默认上下文预算(粗略 token;中文 1 字≈1 token,英文 4 字符≈1 token) */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 24_000
/** 完整叙事 transcript 的预算(百万上下文模型);只用于叙事阶段 */
export const FULL_CONTEXT_TOKEN_BUDGET = 400_000
/** 无论上下文多满,都给历史留一点最低空间(让模型看到最近一轮行动) */
export const MIN_HISTORY_TOKENS = 256

/** 与 engine/llm.ts 的 LlmMessage 结构兼容(避免领域层依赖 LLM 实现) */
export interface ContextMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
  tool_call_id?: string
}

/** Game State 层的结构化视图(从 GameState 投影,不直接依赖可变状态) */
export interface GameStateView {
  caseName: string
  sceneName: string
  difficulty: string | null
  turnCount: number
  ap: number
  maxAp: number
  negativeImpacts: number
  maxNegativeImpacts: number
  clues: ReadonlyArray<{ id: string; category: string; text: string; isKey: boolean }>
  suspicions: ReadonlyArray<{ id: string; text: string; resolved: boolean }>
  clueLinks: ReadonlyArray<{ fromId: string; toId: string; relation: string; note?: string }>
}

/** 从引擎状态投影为 ContextBuilder 的只读视图 */
export function toGameStateView(state: GameState): GameStateView {
  return {
    caseName: state.caseName || state.sceneName || '未定',
    sceneName: state.sceneName,
    difficulty: state.difficulty,
    turnCount: state.turnCount,
    ap: state.ap,
    maxAp: state.maxAp,
    negativeImpacts: state.negativeImpacts,
    maxNegativeImpacts: state.maxNegativeImpacts,
    clues: state.clues.map((clue) => ({ id: clue.id, category: clue.category, text: clue.text, isKey: clue.isKey })),
    suspicions: state.suspicions.map((item) => ({ id: item.id, text: item.text, resolved: item.resolved })),
    clueLinks: state.clueLinks.map((link) => ({ fromId: link.fromId, toId: link.toId, relation: link.relation, note: link.note })),
  }
}

/** 从历史消息抽取的事件(Event History 层的结构化索引) */
export interface ContextEvent {
  /** 原始消息序号(同一会话内稳定;用于摘要去重) */
  seq: number
  role: 'action' | 'narration'
  text: string
  /** 识别到的 NPC 说话人 */
  speaker?: string
  /** 识别到的 NPC 原话 */
  quote?: string
  sourceTurn?: number
  /** 关键事件(action 一律算;正文含关键信号/NPC 原话也算) */
  important: boolean
}

/** 历史压缩里保留的单个回合(action + body) */
export interface NarrativeTurnMemory {
  action: string
  body: string
  sourceTurn?: number
}

/** NPC 原话索引(带来源回合,避免长局丢来源) */
export interface NpcStatementMemory {
  speaker: string
  quote: string
  sourceTurn?: number
}

/** Narrative Memory 层 */
export interface NarrativeMemory {
  /** 滚动摘要(不是新事实,只用于保持前后一致) */
  summary: string
  /** 被压缩回合的 action/body */
  turns: NarrativeTurnMemory[]
  /** 关键事件索引(含 NPC 原话) */
  keyEvents: ContextEvent[]
  /** NPC 原话索引(保留说话人与来源回合) */
  npcStatements: NpcStatementMemory[]
  /** 未解疑点(来自 Game State,帮助模型记住悬而未决的线) */
  unresolvedThreads: string[]
  /** 已压缩的消息条数 */
  compactedMessages: number
}

/** ContextBuilder 输入 */
export interface ContextRequest {
  /** 阶段 id(turn/opening/truth_generate…;只用于统计/trace) */
  stage: string
  /** 已组装好的 system 提示词(规则骨架 + 治理中心覆盖) */
  system: string
  /** Game State 层 */
  gameState: GameStateView
  /** 叙事可见证据(EvidenceRegistry.visible();director-only 会被再次过滤) */
  evidence?: readonly EvidenceView[]
  /** NPC 知识(内部使用 visibleNpcKnowledge 过滤 hiddenFacts) */
  npcKnowledge?: readonly NpcKnowledge[]
  /** 最近消息窗口(Event History) */
  history?: readonly ContextMessage[]
  /** 历史压缩记忆(未被压缩则为空) */
  narrativeMemory?: NarrativeMemory | null
  /** 附在 system 尾部的设定片段(叙事备忘录/彩蛋池) */
  settingMemo?: string
  /** 是否把 AP/负面等机制数据放进叙事状态层;叙事 AI 应为 false */
  includeMechanics?: boolean
  /** 总 token 预算;默认 DEFAULT_CONTEXT_TOKEN_BUDGET */
  tokenBudget?: number
  /** 历史消息条数硬上限(默认 12,与旧 HISTORY_LIMIT 一致) */
  maxHistoryMessages?: number
}

/** 上下文构建统计(Trace / 测试断言用) */
export interface ContextBuildStats {
  stage: string
  budget: number
  estimatedTokens: number
  overBudget: boolean
  systemTokens: number
  gameStateTokens: number
  memoryTokens: number
  historyTokens: number
  historyMessages: number
  droppedHistoryMessages: number
  compactedMessages: number
  evidenceVisible: number
  npcVisible: number
  npcHiddenFacts: number
}

export interface ContextBuildResult {
  messages: ContextMessage[]
  stats: ContextBuildStats
}

/** 粗略 token 估算:中文/CJK 1 字≈1 token,ASCII/其他 4 字符≈1 token */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0
  let cjk = 0
  let other = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0x4e00 && code <= 0x9fff) cjk++
    else other++
  }
  return Math.ceil(cjk + other / 4)
}

/** 单条消息的 token 估算(含角色/工具调用的结构开销) */
export function estimateMessageTokens(message: ContextMessage): number {
  let tokens = 4 + estimateTokens(message.content)
  for (const call of message.tool_calls ?? []) {
    tokens += 8 + estimateTokens(call.function?.name) + estimateTokens(call.function?.arguments)
  }
  return tokens
}

export function estimateMessagesTokens(messages: readonly ContextMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0)
}

export interface HistoryWindowPlan {
  /** 保留窗口的起始下标;此前消息应被压缩进 Narrative Memory */
  start: number
  /** 被压缩的消息条数(= start) */
  dropped: number
  keptTokens: number
  droppedMessages: ContextMessage[]
}

/**
 * 计算历史窗口:先按条数上限,再按 token 预算从最新往回保留。
 * 关键约束:窗口不能以 tool 消息开头,否则会产生「孤儿 tool」导致 API 400。
 */
export function planHistoryWindow(
  messages: readonly ContextMessage[],
  options: { maxMessages?: number; tokenBudget?: number } = {},
): HistoryWindowPlan {
  const total = messages.length
  const maxMessages = options.maxMessages ?? Number.POSITIVE_INFINITY
  let start = Math.max(0, total - maxMessages)
  if (options.tokenBudget !== undefined) {
    let used = 0
    let i = total - 1
    for (; i >= start; i--) {
      const tokens = estimateMessageTokens(messages[i])
      if (used + tokens > options.tokenBudget) break
      used += tokens
    }
    start = Math.max(start, i + 1)
  }
  // tool 消息必须紧跟 assistant(tool_calls);窗口起点在 tool 上时向前丢到非 tool
  while (start < total && messages[start]?.role === 'tool') start++
  // 尽量从玩家行动(user)开始窗口,避免把「上一回合正文」和「下一回合行动」拆成两半;
  // 被跳过的旧消息会由调用方压缩进 Narrative Memory,不会凭空丢失。
  if (start < total && messages[start]?.role === 'assistant') {
    for (let i = start + 1; i < total; i++) {
      if (messages[i].role === 'user') {
        start = i
        break
      }
    }
  }
  const kept = messages.slice(start)
  return {
    start,
    dropped: start,
    keptTokens: estimateMessagesTokens(kept),
    droppedMessages: messages.slice(0, start),
  }
}

/** 把引擎状态投影为旧版快照文本(保持既有格式,默认行为不变) */
function renderSnapshotLines(state: GameStateView, limits: RenderLimits, includeMechanics = true): string[] {
  const lines: string[] = []
  lines.push('【当前游戏状态】(只读权威数据,编号供工具引用)')
  lines.push(
    `案件: ${state.caseName || state.sceneName || '未定'} | 当前地点: ${state.sceneName || '未定'}${state.difficulty ? ` | 难度: ${state.difficulty}` : ''} | 回合: ${state.turnCount}`,
  )
  if (includeMechanics) lines.push(`行动点: ${state.ap}/${state.maxAp} | 负面影响: ${state.negativeImpacts}/${state.maxNegativeImpacts}`)

  if (state.clues.length) {
    lines.push('已发现线索:')
    for (const [i, clue] of state.clues.slice(0, limits.clues).entries()) {
      const icon = CLUE_ICONS[clue.category as ClueCategory] ?? '🔍'
      lines.push(`[${i + 1}] ${icon} ${clue.category}: ${clue.text}${clue.isKey ? ' (关键)' : ''}`)
    }
    if (state.clues.length > limits.clues) lines.push(`…(已省略 ${state.clues.length - limits.clues} 条线索,完整内容以调查板为准)`)
  }
  if (state.suspicions.length) {
    lines.push('待解疑点:')
    for (const [i, item] of state.suspicions.slice(0, limits.suspicions).entries()) {
      lines.push(`[${i + 1}] ❓ ${item.text}${item.resolved ? ' (已解决)' : ''}`)
    }
    if (state.suspicions.length > limits.suspicions) lines.push(`…(已省略 ${state.suspicions.length - limits.suspicions} 条疑点)`)
  }
  if (state.clueLinks.length) {
    lines.push('已知线索关系:')
    const indexById = new Map(state.clues.map((clue, i) => [clue.id, i]))
    let shown = 0
    for (const link of state.clueLinks) {
      const fromIndex = indexById.get(link.fromId)
      const toIndex = indexById.get(link.toId)
      if (fromIndex === undefined || toIndex === undefined) continue
      if (shown >= limits.links) break
      shown++
      lines.push(`[${fromIndex + 1}] ${link.relation} [${toIndex + 1}]${link.note ? ` (${link.note})` : ''}`)
    }
    if (shown < state.clueLinks.length) lines.push(`…(已省略 ${state.clueLinks.length - shown} 条关系)`)
  }
  return lines
}

/** 叙事可见证据:只列玩家可见部分;不输出 pointsTo/description 结论 */
function renderEvidenceLines(evidence: readonly EvidenceView[], limit: number): string[] {
  const visible = evidence.filter((item) => item.disclosure !== 'director-only')
  if (!visible.length || limit <= 0) return []
  const lines = ['【叙事可见证据】(只列玩家可见部分;discovered=已发现,hint=可暗示,未发现结论不得说出):']
  for (const item of visible.slice(0, limit)) {
    lines.push(`- [${item.discovered ? '已发现' : '可暗示'}] ${item.label}`)
  }
  if (visible.length > limit) lines.push(`…(已省略 ${visible.length - limit} 条证据)`)
  return lines
}

/** NPC 可见知识:只渲染 visibleFacts;hiddenFacts 永不进入这里 */
function renderNpcLines(views: readonly NpcKnowledgeView[], limit: number): string[] {
  const visible = views.filter((view) => view.visibleFacts.length > 0)
  if (!visible.length || limit <= 0) return []
  const lines = ['【NPC 可见知识】(只含玩家可感知的事实;隐藏秘密不在上下文中):']
  for (const view of visible) {
    const identity = view.identity ? `(${view.identity})` : ''
    lines.push(`- ${view.name}${identity}:${view.visibleFacts.join(';')}`)
  }
  return lines
}

interface RenderLimits {
  clues: number
  suspicions: number
  links: number
  evidence: number
  npcFacts: number
}

/** Game State 层完整渲染(默认不截断;预算不足时按 RenderLimits 收缩) */
export function renderGameStateLayer(
  state: GameStateView,
  evidence: readonly EvidenceView[],
  npcViews: readonly NpcKnowledgeView[],
  limits: RenderLimits = { clues: 100, suspicions: 50, links: 80, evidence: 60, npcFacts: 8 },
  includeMechanics = true,
): string {
  const lines = [
    ...renderSnapshotLines(state, limits, includeMechanics),
    ...renderEvidenceLines(evidence, limits.evidence),
    ...renderNpcLines(npcViews, limits.npcFacts),
  ]
  return lines.join('\n')
}

const PROTOCOL_PREFIX = /^【(本回合协议|真相预生成|流程阶段|审查未通过|引擎|切换场景)】/
const KEY_EVENT_RE = /(关键|线索|证据|真相|凶手|承认|揭露|发现|找到|翻开|矛盾|血迹|日志|失踪|机关|逆转|突破)/

/** 从消息正文提取玩家行动(去掉协议/引擎前缀);非游戏消息返回空串 */
function extractActionText(raw: string | null): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  if (PROTOCOL_PREFIX.test(text)) return ''
  const quoted = text.indexOf('【本回合协议】')
  const base = quoted >= 0 ? text.slice(0, quoted) : text
  return base
    .replace(/^【行动】玩家:/, '')
    .replace(/^【[^】]*】/, '')
    .trim()
}

const SPEAKER = '([\\u4e00-\\u9fa5A-Za-z0-9·]{2,6}?)'
const SPEECH_VERB =
  '(?:压低声音|放低声音|提高声音|沉声|低声|轻声|冷冷地|淡淡地|缓缓地|平静地|不耐烦地)?(?:冷笑道|苦笑道|笑着说|笑道|说道|说|问道|问|答道|答|喊道|喊|开口|回答|反问|补充|提醒|嘟囔|念叨)(?:道|着|说)?'
const QUOTE_PATTERNS: RegExp[] = [
  new RegExp(`${SPEAKER}${SPEECH_VERB}\\s*[:：]?\\s*[「“"]([^」”"]{1,160})[」”"]`, 'g'),
  new RegExp(`[「“"]([^」”"]{1,160})[」”"]\\s*[，,]?\\s*${SPEAKER}${SPEECH_VERB}`, 'g'),
]

/** 从一段正文中提取 NPC 原话(说话人 + 引号内容);去重且保持出现顺序 */
export function extractNpcQuotes(text: string): Array<{ speaker: string; quote: string }> {
  const out: Array<{ speaker: string; quote: string }> = []
  const seen = new Set<string>()
  const source = String(text ?? '')
  for (const pattern of QUOTE_PATTERNS) {
    pattern.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = pattern.exec(source))) {
      const speaker = (match[1] ?? '').trim()
      const quote = (match[2] ?? '').trim()
      if (!quote || !speaker) continue
      const key = `${speaker}|${quote}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ speaker, quote })
    }
  }
  return out
}

function clip(text: string, max: number): string {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim()
  return normalized.length > max ? `${normalized.slice(0, max)}…` : normalized
}

/** 历史消息 -> 结构化事件(只识别玩家行动与正文,忽略 tool/协议消息) */
export function messagesToEvents(
  messages: readonly ContextMessage[],
  options: { startTurn?: number } = {},
): ContextEvent[] {
  const events: ContextEvent[] = []
  let turn = Math.max(1, Math.floor(options.startTurn ?? 1))
  for (let i = 0; i < messages.length; i++) {
    const message = messages[i]
    if (message.role === 'system' || message.role === 'tool') continue
    if (message.role === 'user') {
      const action = extractActionText(message.content)
      if (!action) continue
      const quotes = extractNpcQuotes(action)
      events.push({
        seq: i,
        role: 'action',
        text: action,
        speaker: quotes[0]?.speaker,
        quote: quotes[0]?.quote,
        sourceTurn: turn,
        important: true,
      })
      continue
    }
    // assistant:工具调用中间的正文也算叙事;空 content 跳过
    const body = String(message.content ?? '').trim()
    if (!body) continue
    const quotes = extractNpcQuotes(body)
    events.push({
      seq: i,
      role: 'narration',
      text: body,
      speaker: quotes[0]?.speaker,
      quote: quotes[0]?.quote,
      sourceTurn: turn,
      important: quotes.length > 0 || KEY_EVENT_RE.test(body),
    })
    turn++
  }
  return events
}

/** 事件按 action/body 配对成回合记忆 */
function turnsFromEvents(events: readonly ContextEvent[]): NarrativeTurnMemory[] {
  const turns: NarrativeTurnMemory[] = []
  let pending: ContextEvent | null = null
  for (const event of events) {
    if (event.role === 'action') {
      if (pending) turns.push({ action: pending.text, body: '', sourceTurn: pending.sourceTurn })
      pending = event
    } else {
      turns.push({ action: pending?.text ?? '', body: event.text, sourceTurn: event.sourceTurn ?? pending?.sourceTurn })
      pending = null
    }
  }
  if (pending) turns.push({ action: pending.text, body: '', sourceTurn: pending.sourceTurn })
  return turns
}

function eventKey(event: ContextEvent): string {
  return `${event.role}|${event.sourceTurn ?? ''}|${event.text}`
}

function statementKey(statement: NpcStatementMemory): string {
  return `${statement.speaker}|${statement.quote}|${statement.sourceTurn ?? ''}`
}

/** 超长记忆保留「开头 + 结尾」,避免长局只记住最近几回合而丢掉早期关键证词 */
function takeHeadTail<T>(items: readonly T[], max: number, head = 4): T[] {
  if (items.length <= max) return [...items]
  const headCount = Math.min(head, max)
  const tailCount = Math.max(0, max - headCount)
  return [...items.slice(0, headCount), ...items.slice(items.length - tailCount)]
}

export interface BuildNarrativeMemoryInput {
  existing?: NarrativeMemory | null
  events?: readonly ContextEvent[]
  state?: GameStateView
  maxTurns?: number
  maxKeyEvents?: number
  maxNpcStatements?: number
}

/** Narrative Memory 压缩策略:保留 action/body + 关键事件索引 + NPC 原话来源 */
export function buildNarrativeMemory(input: BuildNarrativeMemoryInput = {}): NarrativeMemory {
  const existing = input.existing ?? null
  const events = input.events ?? []
  const maxTurns = input.maxTurns ?? 40
  const maxKeyEvents = input.maxKeyEvents ?? 40
  const maxNpcStatements = input.maxNpcStatements ?? 24

  const turns = takeHeadTail([...(existing?.turns ?? []), ...turnsFromEvents(events)], maxTurns)

  const seenEvents = new Set<string>()
  const keyEvents: ContextEvent[] = []
  for (const event of [...(existing?.keyEvents ?? []), ...events.filter((item) => item.important)]) {
    const key = eventKey(event)
    if (seenEvents.has(key)) continue
    seenEvents.add(key)
    keyEvents.push(event)
  }

  const seenStatements = new Set<string>()
  const npcStatements: NpcStatementMemory[] = []
  const newStatements: NpcStatementMemory[] = events
    .filter((event) => event.quote && event.speaker)
    .map((event) => ({ speaker: event.speaker as string, quote: event.quote as string, sourceTurn: event.sourceTurn }))
  for (const statement of [...(existing?.npcStatements ?? []), ...newStatements]) {
    const key = statementKey(statement)
    if (seenStatements.has(key)) continue
    seenStatements.add(key)
    npcStatements.push(statement)
  }

  const unresolvedThreads = input.state
    ? input.state.suspicions.filter((item) => !item.resolved).map((item) => item.text).slice(0, 6)
    : (existing?.unresolvedThreads ?? [])

  const actionTrail = turns
    .slice(-8)
    .map((turn) => clip(turn.action, 26))
    .filter(Boolean)
  const lastBody = turns.length ? clip(turns[turns.length - 1].body, 80) : ''
  const summaryParts: string[] = []
  if (turns.length) summaryParts.push(`已压缩 ${turns.length} 个回合(最近行动:${actionTrail.join(' → ') || '无'})`)
  if (lastBody) summaryParts.push(`最近剧情:${lastBody}`)

  return {
    summary: summaryParts.join(';'),
    turns,
    keyEvents: takeHeadTail(keyEvents, maxKeyEvents, 6),
    npcStatements: takeHeadTail(npcStatements, maxNpcStatements, 4),
    unresolvedThreads,
    compactedMessages: (existing?.compactedMessages ?? 0) + events.length,
  }
}

/** 把一段被裁掉的消息合并进 Narrative Memory */
export function mergeNarrativeMemory(
  existing: NarrativeMemory | null | undefined,
  messages: readonly ContextMessage[],
  state?: GameStateView,
  options: { startTurn?: number } = {},
): NarrativeMemory {
  const events = messagesToEvents(messages, options)
  return buildNarrativeMemory({ existing, events, state })
}

/** Narrative Memory 层渲染;compact=true 时只保留摘要/疑点,用于预算不足时收缩 */
export function formatNarrativeMemory(memory: NarrativeMemory | null | undefined, options: { compact?: boolean } = {}): string {
  if (!memory) return ''
  const hasContent =
    memory.compactedMessages > 0 || memory.turns.length > 0 || memory.keyEvents.length > 0 || memory.npcStatements.length > 0
  if (!hasContent) return ''
  const lines: string[] = ['【叙事记忆·历史压缩】(只用于保持前后一致,不是新事实;不要向玩家复述)']
  lines.push(`- 已压缩 ${memory.compactedMessages} 条历史消息 / ${memory.turns.length} 个回合`)
  if (memory.summary) lines.push(`- 调查轨迹:${memory.summary}`)
  if (!options.compact) {
    if (memory.turns.length) {
      lines.push('- 已压缩回合的完整行动/正文(不要摘要,保留玩家事实):')
      for (const turn of memory.turns) {
        const label = turn.sourceTurn ? '第' + turn.sourceTurn + '回合' : '历史回合'
        lines.push('  · ' + label + ' 玩家:' + turn.action)
        if (turn.body) lines.push('    正文:' + turn.body)
      }
    }
    if (memory.keyEvents.length) {
      lines.push('- 关键事件索引(保留 action/body 与来源):')
      for (const event of takeHeadTail(memory.keyEvents, 10, 4)) {
        const turn = event.sourceTurn ? `[第${event.sourceTurn}回合] ` : ''
        if (event.role === 'action') lines.push(`  · ${turn}玩家行动:${clip(event.text, 60)}`)
        else if (event.quote) lines.push(`  · ${turn}${event.speaker ?? 'NPC'}原话:「${clip(event.quote, 100)}」`)
        else lines.push(`  · ${turn}剧情:${clip(event.text, 60)}`)
      }
    }
    if (memory.npcStatements.length) {
      lines.push('- NPC 原话索引(说话人 + 来源回合,长局不失忆):')
      for (const statement of takeHeadTail(memory.npcStatements, 8, 4)) {
        const turn = statement.sourceTurn ? `[第${statement.sourceTurn}回合] ` : ''
        lines.push(`  · ${turn}${statement.speaker}:「${clip(statement.quote, 100)}」`)
      }
    }
    if (memory.unresolvedThreads.length) {
      lines.push(`- 未解疑点:${memory.unresolvedThreads.map((item) => clip(item, 40)).join(';')}`)
    }
  } else {
    // 预算压缩时仍保留最早/最近几条 NPC 原话,避免长局丢关键证言
    if (memory.npcStatements.length) {
      lines.push('- 关键 NPC 原话索引:')
      for (const statement of takeHeadTail(memory.npcStatements, 8, 4)) {
        const turn = statement.sourceTurn ? `[第${statement.sourceTurn}回合] ` : ''
        lines.push(`  · ${turn}${statement.speaker}:「${clip(statement.quote, 100)}」`)
      }
    }
    if (memory.unresolvedThreads.length) {
      lines.push(`- 未解疑点:${memory.unresolvedThreads.map((item) => clip(item, 40)).join(';')}`)
    }
  }
  return lines.join('\n')
}

/**
 * 组装上下文(三层合并):
 * [system(规则+设定)] + [user(Game State + Narrative Memory)] + Event History 最近窗口。
 * 默认历史窗口 12 条(与旧行为一致);超预算时优先压缩历史,再压缩记忆/NPC/证据,最后才收缩状态列表。
 */
export function buildContext(request: ContextRequest): ContextBuildResult {
  const budget = Math.max(1, Math.floor(request.tokenBudget ?? DEFAULT_CONTEXT_TOKEN_BUDGET))
  const system = request.settingMemo ? `${request.system}\n\n${request.settingMemo}` : request.system
  const sourceHistory = request.history ?? []
  const maxHistoryMessages = request.maxHistoryMessages ?? 12
  const evidence = request.evidence ?? []
  const npcKnowledge = request.npcKnowledge ?? []

  const countPlan = planHistoryWindow(sourceHistory, { maxMessages: maxHistoryMessages })
  let history = sourceHistory.slice(countPlan.start)
  let memory = mergeNarrativeMemory(request.narrativeMemory ?? null, countPlan.droppedMessages, request.gameState, {
    startTurn: 1,
  })

  const baseNpcViews = visibleNpcKnowledge(npcKnowledge, { sceneName: request.gameState.sceneName, maxFactsPerNpc: 8 })
  let npcViews = baseNpcViews
  let stateText = renderGameStateLayer(request.gameState, evidence, npcViews, undefined, request.includeMechanics !== false)
  let memoryText = formatNarrativeMemory(memory)
  const systemTokens = estimateTokens(system)

  const limitSteps: RenderLimits[] = [
    { clues: 100, suspicions: 50, links: 80, evidence: 60, npcFacts: 8 },
    { clues: 15, suspicions: 8, links: 10, evidence: 12, npcFacts: 6 },
    { clues: 8, suspicions: 4, links: 5, evidence: 8, npcFacts: 4 },
    { clues: 4, suspicions: 2, links: 2, evidence: 4, npcFacts: 2 },
    { clues: 2, suspicions: 1, links: 1, evidence: 2, npcFacts: 1 },
  ]
  const historyFloor = Math.min(MIN_HISTORY_TOKENS, Math.floor(budget / 4))
  for (let i = 0; i < limitSteps.length; i++) {
    const limits = limitSteps[i]
    const fixed = systemTokens + estimateTokens(stateText) + estimateTokens(memoryText)
    if (fixed + historyFloor <= budget) break
    npcViews = visibleNpcKnowledge(npcKnowledge, { sceneName: request.gameState.sceneName, maxFactsPerNpc: limits.npcFacts })
    stateText = renderGameStateLayer(request.gameState, evidence, npcViews, limits, request.includeMechanics !== false)
    if (i >= 1) memoryText = formatNarrativeMemory(memory, { compact: true })
  }

  // 先按剩余预算规划历史窗口;被裁掉的部分进入记忆,下一轮再按新预算收敛
  for (let pass = 0; pass < 3; pass++) {
    const fixed = systemTokens + estimateTokens(stateText) + estimateTokens(memoryText)
    const historyBudget = Math.max(0, budget - fixed - 16)
    const plan = planHistoryWindow(history, { tokenBudget: historyBudget })
    if (plan.start === 0) break
    memory = mergeNarrativeMemory(memory, history.slice(0, plan.start), request.gameState, {
      startTurn: Math.max(1, request.gameState.turnCount - Math.ceil(history.length / 2) + 1),
    })
    memoryText = formatNarrativeMemory(memory)
    history = history.slice(plan.start)
  }

  // 最终兜底:仍超预算则从最旧历史开始丢,记忆用 compact 形式;系统/状态是硬层,不丢
  let guard = 0
  while (guard++ < 200) {
    const total = systemTokens + estimateTokens(stateText) + estimateTokens(memoryText) + estimateMessagesTokens(history)
    if (total <= budget) break
    if (history.length > 0) {
      memory = mergeNarrativeMemory(memory, history.slice(0, 1), request.gameState, {
        startTurn: Math.max(1, request.gameState.turnCount - Math.ceil(history.length / 2)),
      })
      memoryText = formatNarrativeMemory(memory, { compact: true })
      history = history.slice(1)
      continue
    }
    const compactMemory = formatNarrativeMemory(memory, { compact: true })
    if (estimateTokens(compactMemory) < estimateTokens(memoryText)) {
      memoryText = compactMemory
      continue
    }
    break
  }

  const userContent = memoryText ? `${stateText}\n\n${memoryText}` : stateText
  const messages: ContextMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
    ...history,
  ]
  const estimatedTokens =
    systemTokens + estimateTokens(userContent) + estimateMessagesTokens(history)
  const stats: ContextBuildStats = {
    stage: request.stage,
    budget,
    estimatedTokens,
    overBudget: estimatedTokens > budget,
    systemTokens,
    gameStateTokens: estimateTokens(stateText),
    memoryTokens: estimateTokens(memoryText),
    historyTokens: estimateMessagesTokens(history),
    historyMessages: history.length,
    droppedHistoryMessages: sourceHistory.length - history.length,
    compactedMessages: memory.compactedMessages,
    evidenceVisible: evidence.filter((item) => item.disclosure !== 'director-only').length,
    npcVisible: npcViews.length,
    npcHiddenFacts: npcViews.reduce((sum, item) => sum + item.hiddenFactCount, 0),
  }
  return { messages, stats }
}
