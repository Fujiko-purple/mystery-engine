/**
 * 引擎核心类型定义
 * 这里的每个类型都对应游戏中的一个「确定性要素」——由引擎管理,
 * AI 只能通过工具调用来改变它们,不能直接输出格式。
 */

/** 游戏阶段 */
export type GamePhase =
  | 'lobby' // 主菜单(等待玩家点开始,不触发任何 AI 调用)
  | 'scene-select' // 开局选择场景
  | 'difficulty-select' // 选择难度
  | 'playing' // 正式调查中
  | 'final-call' // AP 耗尽后的最终决断:只能推理/指控/查看笔记
  | 'ended' // 游戏结束

/** 难度(文案由引擎固定渲染,AI 不参与) */
export type Difficulty = '简单' | '标准' | '困难'

/** 线索分类(对应原提示词 4.4 的分类图标规则) */
export type ClueCategory = '物证' | '证言' | '时间线' | '技术数据' | '推理' | '关键发现'

/** 分类 → 图标映射(关键发现用 🎯 与奖励通知一致,区别于线索栏标题的 🔑) */
export const CLUE_ICONS: Record<ClueCategory, string> = {
  物证: '🔍',
  证言: '👤',
  时间线: '⏱️',
  技术数据: '💻',
  推理: '💭',
  关键发现: '🎯',
}

/** 一条线索 */
export interface Clue {
  id: string
  category: ClueCategory
  text: string
  /** 是否关键线索(完整案卷中优先展示) */
  isKey: boolean
  /** 本轮新增标记(🔔),回合结束时清除 */
  isNew: boolean
  /** 关联的 EvidenceRegistry 证据 ID(引擎按线索文本匹配;旧数据可缺省) */
  evidenceId?: string
  /** 风味线索:只进笔记,不参与 EvidenceRegistry 自动匹配 */
  noEvidence?: boolean
}

/** 一条疑点 */
export interface Suspicion {
  id: string
  text: string
  resolved: boolean
  isNew: boolean
}

/** 线索关系符号(与原提示词图例一致) */
export type LinkRelation = '→' | '←' | '↔' | '✓' | '⊗' | '@' | '🗣️' | '❓'

/** 线索之间的关系(引擎渲染关系图的数据源) */
export interface ClueLink {
  fromId: string
  toId: string
  relation: LinkRelation
  note?: string
  /** 本轮新增(回合结束清除,用于关系图高亮) */
  isNew?: boolean
}

/** 选项类型 */
export type OptionKind =
  | 'action' // AI 生成的内容选项(A/B/C/D)
  | 'free' // 自由行动(固定)
  | 'mind-palace' // 思维殿堂(固定)
  | 'switch-scene' // 切换场景(固定)

/** 玩家可用选项(引擎渲染成按钮) */
export interface GameOption {
  id: string
  kind: OptionKind
  text: string
  /** AP 消耗 */
  cost: number
  disabled?: boolean
}

/** 开局/切换时的场景选项(三个) */
export interface SceneOption {
  index: number
  category: string // 日常/悬疑/犯罪
  name: string
  desc: string
}

/** 思维殿堂状态 */
export interface MindPalaceState {
  /** 最近一次反馈模式:引导调查 / 纠错 / 结案 */
  mode: 'guide' | 'correct' | 'complete' | null
  /** AI 的最新反馈文本 */
  feedback: string
  /** 逻辑完备后出现「指认凶手」入口 */
  accuseAvailable: boolean
}

/**
 * 案件形态:凶案 / 悬疑谜案 / 日常轻推理
 * AI 按故事结构自选,引擎不预设——推理不一定要有谋杀(《二钱铜币》式日常也是推理)
 */
export type CaseType = 'murder' | 'mystery' | 'daily'

/**
 * 设计期解锁路径:某条核心证据可以从哪里、以什么条件被获得。
 * 只用于设计审查(生成 AI / Reviewer 检查解法是否成立),
 * 不是运行时死锁检测数据,不进入玩家状态。缺省 = 未声明。
 */
export interface CaseAccessPath {
  /** 路径 ID(可选;同一条证据内唯一,供设计审查引用) */
  id?: string
  /** 来源类型:NPC 对话 / 地点调查 / 道具组合 */
  sourceType: 'npc' | 'location' | 'item_combine'
  /** 来源 ID(引用 npcs[].name / 场景 / 道具) */
  sourceId: string
  /** 触发该路径的条件描述(设计审查用自然语言) */
  conditionText: string
  /** 该来源敌对时路径是否阻断(设计审查用;不是运行时判定) */
  blockedWhenHostile?: boolean
}

/**
 * 最小解法路径:至少一条完整可玩的解法(设计审查用)。
 * requiredEvidenceIds 引用 keyEvidence[].id;estimatedAp 是预估 AP 消耗。
 */
export interface MinimalSolutionPath {
  /** 解法描述:从开场到关键结论的完整步骤 */
  description: string
  /** 该解法必须发现的证据 ID(引用 keyEvidence[].id;允许为空数组=零证据凭结论) */
  requiredEvidenceIds: string[]
  /** 预估 AP 消耗(可选;给出时必须 > 0) */
  estimatedAp?: number
}

/**
 * 案件真相(真相预生成的结构化产出,GM 的导演本)
 * 结构校验是「最小完整集」:形态无关字段必填,数量零强制(轻推理一条关键证据也成立)
 */
export interface CaseTruthEvidence {
  /** 稳定证据 ID(领域层判定引用;缺省时 EvidenceRegistry 按序号生成 ev-1/ev-2…) */
  id?: string
  /** 线索原文/摘要 */
  evidence: string
  /** 这条线索如何指向真相 */
  pointsTo: string
  /** 证据别名(玩家表述/线索登记中的不同叫法) */
  aliases?: string[]
  /** 线索分类(缺省「关键发现」) */
  category?: ClueCategory
  /** 解锁条件(缺省=初始可发现;由 EvidenceRegistry 执行) */
  unlock?: {
    /** 必须先发现的证据 ID */
    requiredEvidenceIds?: string[]
    /** 必须先发现的线索 ID(现有 state.clues[].id) */
    requiredClues?: string[]
    /** 已完成的行动(自由文本,归一化后比较) */
    requiredActions?: string[]
    /** 必须处于的场景 */
    requiredScene?: string
    /** 必须已接触的 NPC */
    requiredNpc?: string
  }
  /** 设计期解锁路径(可选;只用于设计审查,不是运行时死锁检测) */
  accessPaths?: CaseAccessPath[]
}

export interface CaseTruth {
  /** 案件形态 */
  caseType: CaseType
  /** 案件名(与场景名一致) */
  caseName: string
  /** 核心谜题:什么怪事/秘密/异常(一句话) */
  premise: string
  /** 真相解释:完整自洽,能解释 premise 的一切异常 */
  truth: string
  /** 关键证据:≥1 条,每条 = 线索 + 它如何揭示真相 */
  keyEvidence: CaseTruthEvidence[]
  /** 关键角色:≥1 个(一人分饰多角时 1 个也成立) */
  npcs: Array<{
    name: string
    identity: string
    secret?: string
    /** 可选场景归属(NPC Knowledge 按当前场景过滤;缺省=不限制) */
    scene?: string
  }>
  /** 凶手与动机(仅 murder/mystery 形态) */
  murderer?: { identity: string; motive: string }
  /** 手法机制(仅 murder/mystery 形态,物理/化学/机械原理,必须可验证) */
  method?: { trick: string; preparation?: string; sceneEvidence?: string[] }
  /** 误导线索(基于事实,0-N 条,按难度) */
  redHerrings?: string[]
  /** 剧情推进节点(轻推理 1-2 个,大案 3 阶段) */
  timeline?: Array<{ phase: string; goal: string; keyBeats: string[]; missPenalty?: string }>
  /** 是否由本次 AI 预生成(运行时真相);测试夹具/旧存档不设,用于判定策略 */
  minEvidenceFloor?: number
  generated?: boolean
  /**
   * 结构化终局目标别名(领域层;可选)。
   * 提供时只按此表匹配指认对象;缺省时回退 murderer.identity + npcs[].name(兼容旧真相)。
   */
  targetAliases?: string[]
  /** 结构化结论别名(领域层;可选;与 truth 文本共同参与结论匹配) */
  conclusionAliases?: string[]
  /**
   * 必须发现的证据 ID(引用 keyEvidence[].id;领域层;可选)。
   * 缺省时=全部 keyEvidence(兼容旧真相),且必须全部在终局指控中被引用。
   */
  requiredEvidenceIds?: string[]
  /**
   * 最小解法路径(可选;设计审查用)。
   * 若提供,必须描述「至少一条完整可玩解法」;不参与运行时判定。
   */
  minimalSolutionPath?: MinimalSolutionPath
}

/** 游戏结束结算信息 */
export interface EndingInfo {
  /** 胜负三态。AP 耗尽不是独立结局类型,只是「触发最终判定」的方式,最终仍由 accuse 判为 win/lose */
  result: 'win' | 'lose' | 'social-fail'
  title: string
  summary: string
  stats: {
    turnCount: number
    cluesFound: number
    keyCluesFound: number
  }
}

/** 剧情彩蛋事件(正文层客串标记,不进入线索系统/案件结构) */
export interface EasterEgg {
  name: string
  scene?: string
}

/**
 * 终局判定审计记录:由 JudgmentEngine 产出(不含完整真相文本),
 * 供 Trace / 结局解释 / 测试使用。AI 的 result 只是 fallback。
 */
export interface JudgmentRecord {
  /** 判定发生时所属回合 */
  turnId: string
  /** 玩家/工具给出的指认对象 */
  target: string
  targetMatched: boolean
  conclusionMatched: boolean
  evidenceMatched: boolean
  success: boolean
  /** 未被引用/未发现的必需证据 ID */
  missingEvidenceIds: string[]
  /** 判定时已发现的证据数量(审计用) */
  discoveredEvidenceCount?: number
  /** 案件最低证据门槛(0 = 明确允许零证据凭结论) */
  evidenceFloor?: number
  /** 是否达到最低证据门槛 */
  evidenceFloorMet?: boolean
  /** 本次判定实际采纳的引用(归一化为证据 ID) */
  citedClueIds: string[]
  reason: string
  confidence: number
  /** judgment-engine=确定性引擎;ai-fallback=旧真相/无 truth 时的兼容路径 */
  decidedBy: 'judgment-engine' | 'ai-fallback' | 'ai-judge'
}

/** 完整游戏状态 —— 引擎的唯一数据源 */
export interface ClaimVerdict {
  success: boolean
  reason: string
  targetMatched: boolean
  conclusionMatched: boolean
  evidenceMatched: boolean
  citedClueIds: string[]
  confidence: number
  decidedBy: 'ai-judge' | 'judgment-engine'
  /** 判定时缺失的必需证据(审计/叙事定向) */
  missingEvidenceIds?: string[]
  /** 判定时已发现证据数 */
  discoveredEvidenceCount?: number
  /** 案件最低证据门槛 */
  evidenceFloor?: number
}

export interface GameState {
  phase: GamePhase
  difficulty: Difficulty | null
  sceneOptions: SceneOption[]
  /** 案件名:开局选定后固定,档案/重玩/防同质化以此为准(不随地点移动变化) */
  caseName: string
  /** 当前地点:set_scene 会随剧情移动更新 */
  sceneName: string
  sceneDesc: string

  /** 核心数值 */
  ap: number
  maxAp: number
  negativeImpacts: number
  maxNegativeImpacts: number

  /** 收集要素 */
  clues: Clue[]
  suspicions: Suspicion[]
  clueLinks: ClueLink[]

  /** 本轮可用选项 */
  options: GameOption[]

  /** 思维殿堂 */
  mindPalace: MindPalaceState

  /** 本局案件真相(真相预生成产出;null = 未生成/生成失败) */
  caseTruth: CaseTruth | null

  /** 最近一次 AI 文本 */
  lastText: string
  /** AI 思维链(deepseek reasoning_content / anthropic thinking),前端可展开查看 */
  lastReasoning: string | null
  /** 玩家上轮动作确认(回复顶部) */
  lastAction: string
  /** 奖励通知(🎯 关键发现),回合内展示后清除 */
  lastReward: string | null
  /** 警告通知(⚠️ 负面影响等) */
  lastWarning: string | null
  /** 本回合剧情彩蛋事件(前端 🍀 标记;每回合收尾清除) */
  easterEggs: EasterEgg[]
  /** 本回合 AI 描述的场景画面(add_scene_image 登记,生图提示词;回合收尾消费后清除) */
  scenePrompt: string

  /** 当前回合标识:runTurn 开始时由引擎写入,submit_turn 用它做幂等 */
  turnId?: string
  /** 最近一次成功 submit_turn 的回合 ID(同一回合重复提交直接返回,不重复写状态) */
  lastSubmitTurnId?: string
  /** 已发现证据 ID 快照(EvidenceRegistry;旧存档/旧真相缺省=[]) */
  evidenceDiscovered?: string[]
  /** 最近一次终局判定(确定性引擎产出;Trace / Ending 解释用) */
  lastJudgment?: JudgmentRecord | null
  /** 解析/判定 AI 预裁决结果,由程序在 accuse 工具中采纳后清空 */
  pendingClaimVerdict?: ClaimVerdict | null

  turnCount: number
  ending: EndingInfo | null
}

/** 工具调用(AI 输出) */
export interface ToolCall {
  name: string
  args: Record<string, unknown>
}

/** 工具执行结果 */
export type ToolResult =
  | { ok: true; feedback?: string }
  | { ok: false; error: string }
