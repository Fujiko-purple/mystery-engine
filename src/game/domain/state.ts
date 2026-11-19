/**
 * 运行时权威状态（GameState）。
 *
 * 依赖铁律：纯类型 + 纯函数；零外部依赖、零 React、零网络、零 I/O。
 * 状态主权：phase / risk / NPC 状态 / 证据 / 笔记 / 疑点 / 结局只能由确定性引擎修改。
 *
 * 与旧引擎的关键差异：
 * - 没有 AP / maxAp / final-call（phase 只有五个值）；
 * - negativeImpacts 被唯一全局压力指标 risk / maxRisk 取代；
 * - 证据拆成「去重的核心证据 discoveredEvidence」+「自由观察 notes」；
 * - NPC 态度是四态 cooperative / guarded / hostile / fled，单个 NPC 翻脸不结束游戏。
 */

import type { CaseBlueprint, Difficulty, EvidenceCategory } from './blueprint'
import { clampRisk } from './risk'

/** 游戏阶段：绝无 AP / final-call */
export type GamePhase = 'lobby' | 'scene-select' | 'difficulty-select' | 'playing' | 'ended'

export const GAME_PHASES: readonly GamePhase[] = [
  'lobby',
  'scene-select',
  'difficulty-select',
  'playing',
  'ended',
]

export function isGamePhase(value: unknown): value is GamePhase {
  return typeof value === 'string' && (GAME_PHASES as readonly string[]).includes(value)
}

/** 开局三选一的场景候选 */
export interface SceneOption {
  caseName: string
  sceneName: string
  sceneDesc: string
  genreHint: string
  /**
   * 玩家入口（一句话）：玩家为什么会在这个现场、以什么身份进入案件。
   * 只是入口提示，不是完整身份；完整身份在蓝图 premise.protagonist。
   * 旧档/旧候选可以没有该字段。
   */
  playerHook?: string
}

/** NPC 运行期态度：单个 NPC 翻脸/跑路不结束游戏 */
export type NpcAttitude = 'cooperative' | 'guarded' | 'hostile' | 'fled'

export const NPC_ATTITUDES: readonly NpcAttitude[] = ['cooperative', 'guarded', 'hostile', 'fled']

export function isNpcAttitude(value: unknown): value is NpcAttitude {
  return typeof value === 'string' && (NPC_ATTITUDES as readonly string[]).includes(value)
}

/** NPC 运行态 */
export interface NpcRuntimeState {
  npcId: string
  locationId: string
  attitude: NpcAttitude
  /** 该 NPC 态度变化或重要表态记录 */
  recentNotes: string[]
  /**
   * 对 GameState 的合理补充：玩家是否已正式接触过该 NPC。
   * 投影据此决定是否把公开身份放进 L0；缺省（旧档）时按「所在地是否已去过」推断。
   */
  met?: boolean
}

/** 已解锁核心证据（按 evidenceId 去重，多次发现合并 sources） */
export interface DiscoveredEvidence {
  /** 对应 CaseBlueprint.keyEvidence.id */
  evidenceId: string
  title: string
  category: EvidenceCategory
  /** 发现后记入档案的完整事实内容 */
  factText: string
  discoveredAtTurnId: string
  /** 支持多次发现合并去重：["第1回合:询问老周", "第4回合:查看记录"] */
  sources: string[]
  isNew: boolean
}

/** 自由观察笔记：只进笔记，不参与证据判定 */
export interface FlavorNote {
  id: string
  category: string
  text: string
  turnId: string
  isNew: boolean
}

/** 疑点 */
export interface Suspicion {
  id: string
  text: string
  resolved: boolean
  resolutionNote?: string
  isNew: boolean
}

export type EvidenceLinkRelation = '支撑' | '矛盾' | '关联'

export const EVIDENCE_LINK_RELATIONS: readonly EvidenceLinkRelation[] = ['支撑', '矛盾', '关联']

export function isEvidenceLinkRelation(value: unknown): value is EvidenceLinkRelation {
  return typeof value === 'string' && (EVIDENCE_LINK_RELATIONS as readonly string[]).includes(value)
}

/** 证据/笔记之间的关系 */
export interface EvidenceLink {
  /** evidenceId 或 noteId */
  fromId: string
  toId: string
  relation: EvidenceLinkRelation
  note: string
  isNew: boolean
}

/** 结局类型 */
export type EndingOutcome = 'win' | 'lose_wrong_target' | 'lose_insufficient' | 'social_fail'

export const ENDING_OUTCOMES: readonly EndingOutcome[] = [
  'win',
  'lose_wrong_target',
  'lose_insufficient',
  'social_fail',
]

export function isEndingOutcome(value: unknown): value is EndingOutcome {
  return typeof value === 'string' && (ENDING_OUTCOMES as readonly string[]).includes(value)
}

export interface EndingInfo {
  outcome: EndingOutcome
  title: string
  /** 判定理由 */
  summary: string
  /** 终局正文 */
  epilogueText: string
  missedEvidenceIds: string[]
  /** 失败局默认 false，玩家点击「揭晓完整真相」后变 true */
  truthRevealedToPlayer: boolean
}

export interface MindPalaceHistoryEntry {
  hypothesis: string
  mode: string
  feedback: string
  turnId: string
}

/** 思维殿堂：0 成本无限次，不是解锁指控的前置条件 */
export interface MindPalaceState {
  mode: 'guide' | 'correct' | 'complete' | null
  feedback: string
  history: MindPalaceHistoryEntry[]
}

/** 完整游戏状态——引擎唯一数据源 */
export interface GameState {
  phase: GamePhase
  difficulty: Difficulty | null
  sceneOptions: SceneOption[]
  caseBlueprint: CaseBlueprint | null

  currentLocationId: string | null
  sceneName: string
  sceneDesc: string

  /** 唯一全局压力指标：警戒/鲁莽值 */
  risk: number
  maxRisk: number
  lastRiskReason: string | null

  /** 分角色运行态 */
  npcStates: Record<string, NpcRuntimeState>

  /** 线索分层：去重核心证据 + 自由观察笔记 */
  discoveredEvidence: Record<string, DiscoveredEvidence>
  notes: FlavorNote[]
  suspicions: Suspicion[]
  links: EvidenceLink[]

  /** 当前推荐行动（纯文本，无 cost） */
  options: string[]
  mindPalace: MindPalaceState

  lastText: string
  lastAction: string
  /** 玩家探索交互步数（不含推理） */
  turnCount: number
  /**
   * 指认被驳回的次数（AI 判输且进入回弹）。
   * 只作为后果 AI 与运行记录的历史参考，不参与任何程序硬判定；旧档缺省为 0。
   */
  failedAccusationCount: number
  ending: EndingInfo | null

  /**
   * 对 GameState 的合理补充：玩家已去过的地点 ID。
   * 只用于 L0 投影「当前/已去地点 publicDesc」，不参与任何判定。
   */
  visitedLocationIds: string[]
}

export function createEmptyMindPalace(): MindPalaceState {
  return { mode: null, feedback: '', history: [] }
}

/**
 * 开局前的最小权威状态（纯函数）。
 * 管线在 opening 成功后把 phase 推进到 playing；这里直接给出可游玩的初始盘面。
 */
export function createInitialGameState(blueprint: CaseBlueprint, difficulty: Difficulty | null): GameState {
  const npcStates: Record<string, NpcRuntimeState> = {}
  for (const npc of blueprint.npcs) {
    npcStates[npc.id] = {
      npcId: npc.id,
      locationId: npc.initialLocationId,
      attitude: npc.initialAttitude,
      recentNotes: [],
      met: npc.initialLocationId === blueprint.premise.initialLocationId,
    }
  }
  return {
    phase: 'playing',
    difficulty,
    sceneOptions: [],
    caseBlueprint: blueprint,
    currentLocationId: blueprint.premise.initialLocationId,
    sceneName: blueprint.premise.sceneName,
    sceneDesc: blueprint.premise.sceneDesc,
    risk: 0,
    maxRisk: blueprint.riskRules.maxRisk,
    lastRiskReason: null,
    npcStates,
    discoveredEvidence: {},
    notes: [],
    suspicions: [],
    links: [],
    options: [],
    mindPalace: createEmptyMindPalace(),
    lastText: '',
    lastAction: '',
    turnCount: 0,
    failedAccusationCount: 0,
    ending: null,
    visitedLocationIds: [blueprint.premise.initialLocationId],
  }
}

/**
 * 合并一条已发现证据：同一 evidenceId 只保留一张卡，sources 去重追加。
 * 纯函数：不修改 existing / incoming，返回新的 Record。
 */
export function mergeDiscoveredEvidence(
  existing: Record<string, DiscoveredEvidence>,
  incoming: DiscoveredEvidence,
): Record<string, DiscoveredEvidence> {
  const previous = existing[incoming.evidenceId]
  if (!previous) {
    return {
      ...existing,
      [incoming.evidenceId]: {
        ...incoming,
        sources: [...new Set(incoming.sources.filter((item) => item.trim().length > 0))],
      },
    }
  }
  const sources = [...new Set([...previous.sources, ...incoming.sources].filter((item) => item.trim().length > 0))]
  return {
    ...existing,
    [incoming.evidenceId]: {
      ...previous,
      // 首次发现时间/正文以旧卡为准，标题不漂移；只合并来源并点亮 isNew
      sources,
      isNew: true,
      factText: previous.factText || incoming.factText,
    },
  }
}

/** 把任意数值夹到 [0, maxRisk]；非有限数一律归零（纯函数） */
export function clampStateRisk(risk: number, maxRisk: number): number {
  return clampRisk(risk, maxRisk)
}
