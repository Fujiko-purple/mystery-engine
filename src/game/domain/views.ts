/**
 * 四层视野的投影类型（L0 / L1 / L2 / L3）。
 *
 * 依赖铁律：纯类型；零外部依赖、零 React、零网络。
 * 白名单原则：每个视图只声明允许出现的字段；投影函数逐字段构造，绝不 spread 源对象。
 */

import type {
  CaseScale,
  CaseType,
  Difficulty,
  EvidenceCategory,
  KeyEvidence,
  Location,
  NpcDefinition,
  Protagonist,
  RiskRules,
  UITerminology,
  VerdictSpec,
  WorldTruth,
} from './blueprint'
import type {
  EndingOutcome,
  EvidenceLinkRelation,
  GamePhase,
  NpcAttitude,
} from './state'

/* ------------------------------------------------------------------ */
/* L0：玩家视图                                                        */
/* ------------------------------------------------------------------ */

export interface PlayerLocationView {
  id: string
  name: string
  /** 只投影 publicDesc；hiddenDetails 绝不进入 L0 */
  publicDesc: string
  visited: boolean
  current: boolean
}

export interface PlayerNpcView {
  id: string
  name: string
  /** 公开身份，严禁剧透 */
  publicIdentity: string
  attitude: NpcAttitude
  /** 仅当该地点已去过时给出；否则为 null（不泄露 NPC 去向） */
  locationId: string | null
}

export interface PlayerEvidenceView {
  evidenceId: string
  title: string
  category: EvidenceCategory
  factText: string
  sources: string[]
  isNew: boolean
}

export interface PlayerNoteView {
  id: string
  category: string
  text: string
  isNew: boolean
}

export interface PlayerSuspicionView {
  id: string
  text: string
  resolved: boolean
  resolutionNote?: string
  isNew: boolean
}

export interface PlayerLinkView {
  fromId: string
  toId: string
  relation: EvidenceLinkRelation
  note: string
  isNew: boolean
}

export interface PlayerMindPalaceView {
  mode: 'guide' | 'correct' | 'complete' | null
  feedback: string
  history: Array<{ hypothesis: string; feedback: string; turnId: string }>
}

export interface PlayerEndingView {
  outcome: EndingOutcome
  title: string
  summary: string
  epilogueText: string
  /** 只给数量，不给未解锁证据 ID/标题（防剧透） */
  missedEvidenceCount: number
  truthRevealedToPlayer: boolean
}

/**
 * L0 只暴露身份的一句话；完整五字段只留在蓝图与 L1/审查提示词里。
 * 这样 PlayerView 在物理层面就不携带 connection/stake/access/limits。
 */
export interface PlayerProtagonistView {
  role: string
}

/**
 * L0：前端 UI 唯一可见视图。
 * 绝不包含：worldTruth、未解锁 keyEvidence（正文/标题）、secret、pressureRule、
 * verdictSpec、isRedHerring、hiddenDetails、NPC trust/hostility。
 */
export interface PlayerView {
  caseName: string
  caseType: CaseType
  difficulty: Difficulty | null
  phase: GamePhase
  uiTerminology: UITerminology
  premise: {
    sceneName: string
    sceneDesc: string
    openingHook: string
    /** 玩家身份（旧案件可能缺失；L0 只含 role） */
    protagonist?: PlayerProtagonistView
  }
  currentLocationId: string | null
  /** 当前地点 + 已去地点（只含 publicDesc） */
  locations: PlayerLocationView[]
  /** 已接触 NPC（公开身份 + 实时态度） */
  npcs: PlayerNpcView[]
  discoveredEvidence: PlayerEvidenceView[]
  notes: PlayerNoteView[]
  suspicions: PlayerSuspicionView[]
  links: PlayerLinkView[]
  risk: number
  maxRisk: number
  lastRiskReason: string | null
  options: string[]
  mindPalace: PlayerMindPalaceView
  turnCount: number
  ending: PlayerEndingView | null
}

/* ------------------------------------------------------------------ */
/* L1：叙事导演视图                                                    */
/* ------------------------------------------------------------------ */

/**
 * L1 静态视图：只由 CaseBlueprint 决定，与回合状态无关。
 * 用于 system 固定前缀，保证整局字节级稳定以命中 Prompt Cache。
 * 绝不包含：verdictSpec、tropeFingerprint、Reviewer 意见、历史 options、tool JSON。
 */
export interface NarratorStaticView {
  caseName: string
  caseType: CaseType
  scale?: CaseScale
  premise: {
    sceneName: string
    sceneDesc: string
    openingHook: string
    initialLocationId: string
    /** 玩家身份：NPC 称呼、态度与知识边界的唯一依据（旧案件可能缺失） */
    protagonist?: Protagonist
  }
  worldTruth: WorldTruth
  locations: Location[]
  npcs: NpcDefinition[]
  keyEvidence: KeyEvidence[]
  riskRules: RiskRules
}

export interface NarratorNpcSnapshot {
  npcId: string
  name: string
  locationId: string
  attitude: NpcAttitude
  /** 最近 5~8 条关键口供/态度锚点，防止长局口供漂移。 */
  recentNotes: string[]
}

export interface NarratorEvidenceRef {
  evidenceId: string
  title: string
}

export interface NarratorSuspicionRef {
  id: string
  text: string
}

/**
 * L1 动态视图：当前盘面的极简快照（10-15 行文本的数据形态）。
 * 只给「当前地点 / risk / NPC 实时态度 / 已解锁证据 ID+标题 / 未解决疑点」。
 */
export interface NarratorTurnView {
  caseName: string
  phase: GamePhase
  turnNumber: number
  currentLocationId: string | null
  currentLocationName: string
  sceneName: string
  sceneDesc: string
  risk: number
  maxRisk: number
  lastRiskReason: string | null
  npcs: NarratorNpcSnapshot[]
  discoveredEvidence: NarratorEvidenceRef[]
  unresolvedSuspicions: NarratorSuspicionRef[]
}

/**
 * 指认失败的回弹上下文。
 *
 * 只渲染在 accusation_rebound 的 user 消息里，不塞进 NarratorTurnView，
 * 因此不会破坏 opening / turn 共享的静态 system 前缀。
 */
export interface AccusationFailureContext {
  /** 裁决的失败类型；insufficient_evidence 已被程序门控拦下，不会进入回弹。 */
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  targetText: string
  conclusionText: string
  /** 裁决 AI 的判定说明：只给后果 AI 约束输出，提示词禁止向玩家复述。 */
  judgeReason: string
  /** 本局第几次指认失败（从 1 开始）。 */
  failedAccusationCount: number
  difficulty: Difficulty | null
}

/* ------------------------------------------------------------------ */
/* L3：终局裁判视图                                                    */
/* ------------------------------------------------------------------ */

/** 玩家自然语言主张 + 点击挂载的证据 */
export interface PlayerClaim {
  /** 玩家提交的原始主张（L3 只用于围栏读取，不直接拼进 system） */
  rawText?: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  /** 玩家提到但未匹配到已知 ID 的原句片段 */
  unmappedQuotes: string[]
}

export interface JudgeEvidenceItem {
  evidenceId: string
  title: string
  category: EvidenceCategory
  factText: string
}

/**
 * L3：终局裁判视图。
 * 只含 worldTruth + verdictSpec + 全量已发现证据 + 玩家主张；
 * 绝不包含多轮闲聊 transcript（判定只看客观真相与已入卷证据）。
 */
export interface JudgeView {
  caseName: string
  caseType: CaseType
  worldTruth: WorldTruth
  verdictSpec: VerdictSpec
  discoveredEvidence: JudgeEvidenceItem[]
  claim: PlayerClaim
}
