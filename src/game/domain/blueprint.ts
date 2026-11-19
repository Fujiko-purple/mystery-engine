/**
 * 案件蓝图（CaseBlueprint）——唯一权威的世界事实。
 *
 * 依赖铁律：本文件只含类型、常量与纯函数；零外部依赖、零 React、零网络、零 I/O。
 * 语义边界：蓝图回答「世界是什么」，不回答「玩家能看到什么」。
 * 任何面向玩家/叙事/审查/裁判的裁剪都在 src/game/engine/projection.ts 完成。
 */

/** 案件形态：凶案 / 悬疑谜案 / 日常轻推理 */
export type CaseType = 'murder' | 'mystery' | 'daily'

/** 难度：只影响 Risk 上限与生成取向，不再是行动点预算 */
export type Difficulty = '简单' | '标准' | '困难'

/**
 * 案件规模提示（对蓝图的合理补充，可选）：
 * - micro：0 NPC 纯物证 / 单房间微案
 * - standard：单 NPC 或少量 NPC 的常规案件
 * - ensemble：多人多地点群像
 * 仅作为生成与审查提示，不参与任何运行时判定。
 */
export type CaseScale = 'micro' | 'standard' | 'ensemble'

/** 证据分类（玩家可见标签，本身不得剧透） */
export type EvidenceCategory = '证言' | '物证' | '记录' | '矛盾'

/** 解锁路径来源类型 */
export type AccessSourceType = 'location' | 'npc' | 'confront' | 'document'

/** NPC 初始态度；运行期还会演化出 hostile / fled（见 state.ts） */
export type NpcInitialAttitude = 'cooperative' | 'guarded'

export const CASE_TYPES: readonly CaseType[] = ['murder', 'mystery', 'daily']
export const DIFFICULTIES: readonly Difficulty[] = ['简单', '标准', '困难']
export const CASE_SCALES: readonly CaseScale[] = ['micro', 'standard', 'ensemble']
export const EVIDENCE_CATEGORIES: readonly EvidenceCategory[] = ['证言', '物证', '记录', '矛盾']
export const ACCESS_SOURCE_TYPES: readonly AccessSourceType[] = ['location', 'npc', 'confront', 'document']

export function isCaseType(value: unknown): value is CaseType {
  return typeof value === 'string' && (CASE_TYPES as readonly string[]).includes(value)
}

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value)
}

export function isCaseScale(value: unknown): value is CaseScale {
  return typeof value === 'string' && (CASE_SCALES as readonly string[]).includes(value)
}

export function isEvidenceCategory(value: unknown): value is EvidenceCategory {
  return typeof value === 'string' && (EVIDENCE_CATEGORIES as readonly string[]).includes(value)
}

export function isAccessSourceType(value: unknown): value is AccessSourceType {
  return typeof value === 'string' && (ACCESS_SOURCE_TYPES as readonly string[]).includes(value)
}

/**
 * 难度 -> Risk 基数（不是固定上限）。
 * 生成 AI 用「基数 + 案件复杂度加成」得到本局 maxRisk：
 * 简单 4~7 / 标准 3~6 / 困难 2~5。
 * Risk 是唯一全局压力指标，没有 AP。
 */
export const RISK_MAX_BY_DIFFICULTY: Record<Difficulty, number> = {
  简单: 4,
  标准: 3,
  困难: 2,
}

/** 案件越长/越大，允许在基数上加的复杂度上限 */
export const RISK_COMPLEXITY_BONUS_MAX = 3

export interface RiskBand {
  min: number
  max: number
}

/** 当前难度的风险带；改规则只改这里，prompt/UI/校验都从这里取。 */
export function riskBandForDifficulty(difficulty: Difficulty): RiskBand {
  const base = RISK_MAX_BY_DIFFICULTY[difficulty]
  return { min: base, max: base + RISK_COMPLEXITY_BONUS_MAX }
}

/** 给提示词/UI 用的人话风险带，例如「2–5」。 */
export function riskBandText(difficulty: Difficulty): string {
  const band = riskBandForDifficulty(difficulty)
  return band.min + '–' + band.max
}

/** 生成期校验：maxRisk 是否落在该难度的风险带内。 */
export function isRiskInBand(maxRisk: number, difficulty: Difficulty): boolean {
  const band = riskBandForDifficulty(difficulty)
  return Number.isFinite(maxRisk) && Number.isInteger(maxRisk) && maxRisk >= band.min && maxRisk <= band.max
}

/** 旧档/迁移兜底：只返回难度基数，不是固定上限。 */
export function maxRiskForDifficulty(difficulty: Difficulty): number {
  return RISK_MAX_BY_DIFFICULTY[difficulty]
}

/** 题材自适应 UI 话术：避免「日常推理」出现「指认凶手」等出戏文案 */
export interface UITerminology {
  /** 终局按钮文案 */
  actionLabel: string
  /** 指认对象标签 */
  targetLabel: string
  /** 结论标签 */
  conclusionLabel: string
}

export const DEFAULT_UI_TERMINOLOGY: Record<CaseType, UITerminology> = {
  murder: {
    actionLabel: '最终指控',
    targetLabel: '指认凶手',
    conclusionLabel: '作案手法与动机',
  },
  mystery: {
    actionLabel: '揭晓谜底',
    targetLabel: '核心人物/症结',
    conclusionLabel: '真实经过',
  },
  daily: {
    actionLabel: '说出真相',
    targetLabel: '关键缘由/对象',
    conclusionLabel: '事情原委',
  },
}

/** 返回一份可安全修改的默认话术副本（纯函数，不暴露共享引用） */
export function defaultUiTerminology(caseType: CaseType): UITerminology {
  const source = DEFAULT_UI_TERMINOLOGY[caseType]
  return {
    actionLabel: source.actionLabel,
    targetLabel: source.targetLabel,
    conclusionLabel: source.conclusionLabel,
  }
}

/**
 * 玩家身份（premise.protagonist）——唯一权威的玩家入口。
 *
 * 只回答「玩家为什么在场、与谁有关、为什么必须查下去、凭什么调查、明确不知道什么」；
 * 不写姓名、不写固定性别、不写秘密身份。L0 可见；旧蓝图可以没有该字段。
 */
export interface Protagonist {
  /**
   * 一句可直接展示给玩家的身份描述（身份 + 在场理由，像 NPC 的 publicIdentity）。
   * 不写姓名、性别、秘密；其余字段只进模型提示词，不在 UI 展开。
   */
  role: string
  /** 与案件或核心人物的关系 */
  connection: string
  /** 为什么必须把这件事查下去 */
  stake: string
  /** 凭什么能进入现场、询问人物、翻看记录 */
  access: string
  /** 明确不知道什么，防止玩家全知 */
  limits: string
}

/** 身份字段的稳定顺序；校验、投影与 UI 都按这一份顺序读取。 */
export const PROTAGONIST_FIELDS: readonly (keyof Protagonist)[] = [
  'role',
  'connection',
  'stake',
  'access',
  'limits',
]

/** 旧档/异常数据兜底：只要有一个字段有内容，就认为可以展示身份卡。 */
export function hasProtagonistContent(value: Partial<Protagonist> | null | undefined): boolean {
  if (!value) return false
  return PROTAGONIST_FIELDS.some((field) => typeof value[field] === 'string' && (value[field] as string).trim().length > 0)
}

/** 案件起点：Player 可见，Reviewer 必须审查此块绝对无剧透 */
export interface Premise {
  sceneName: string
  /** 玩家选场景时的描述锚点 */
  sceneDesc: string
  /** 初始悬念引子 */
  openingHook: string
  initialLocationId: string
  /**
   * 玩家身份：唯一权威入口。旧蓝图没有该字段时，UI 显示「未记录身份」，不补写。
   */
  protagonist?: Protagonist
  /**
   * 对蓝图的合理补充：与顶层 caseName 同步的冗余字段，
   * 方便只拿到 premise 的 UI / 提示词片段直接引用。缺省时以顶层为准。
   */
  caseName?: string
}

export interface TimelineEvent {
  time: string
  event: string
  actors: string[]
}

/** 【世界客观事实】L1/L2/L3 可见，L0 绝不可见 */
export interface WorldTruth {
  /** 完整真相总述 */
  summary: string
  /** 诡计/误会/秘密的运作机制 */
  coreMechanism: string
  /** 动机或事件根本成因 */
  motiveOrRootCause: string
  timeline: TimelineEvent[]
}

/** 空间舞台边界 */
export interface Location {
  id: string
  name: string
  /** L0 玩家可见 */
  publicDesc: string
  /** L1 导演可见：仔细调查可见的隐藏细节 */
  hiddenDetails: string
  connectedIds: string[]
}

/** 精简 CharacterKernel：高信噪比，禁止长篇小传 */
export interface CharacterPersonality {
  /** 3-4 个关键词 */
  traits: string[]
  /** 一句话腔调 */
  speechStyle: string
  /** 最看重什么 & 最怕暴露什么 */
  valuesAndFears: string
}

/** 分压力情境的反应倾向（固定倾向，不固定台词） */
export interface PressureRule {
  /** 温和询问 */
  calm: string
  /** 被证据逼近 */
  pressed: string
  /** 被当众铁证戳穿 */
  exposed: string
  /** 被无端冤枉 */
  wronglyAccused: string
}

export interface Relationship {
  targetNpcId: string
  relation: string
  attitudeNote: string
}

/** 仅当该 NPC 是真凶/核心主谋时存在 */
export interface AntagonistSpec {
  /** 行事逻辑 */
  logic: string
  /** 什么核心证据组合会使其心理崩溃 */
  breakingPoint: string
  /** 什么极端情况下会逃跑/切断所有交流 */
  escapeCondition: string
}

export interface NpcDefinition {
  id: string
  name: string
  /** L0 可见身份，严禁剧透 */
  publicIdentity: string
  initialLocationId: string
  personality: CharacterPersonality
  /** 隐瞒的真相：L1+ 可见，L0 绝不可见 */
  secret: string
  /** 知道什么 / 绝不知道什么 */
  knowledgeScope: string
  initialAttitude: NpcInitialAttitude
  pressureRule: PressureRule
  relationships: Relationship[]
  antagonistSpec?: AntagonistSpec
}

/**
 * 设计期解锁路径：用于叙事披露 + 可选的运行时物理/在场硬门槛。
 * 旧蓝图可以只有 conditionText；以下 required* 全部可选，未填就按软路径处理。
 */
export interface AccessPath {
  id: string
  sourceType: AccessSourceType
  /** locationId / npcId / 文档 ID */
  sourceId: string
  /** 解锁所需玩家行动（自然语言） */
  conditionText: string
  /** 纯物理证据：玩家必须在该地点才能发现 */
  requiredLocationId?: string
  /** 当面询问/对峙：NPC 必须在玩家当前地点且未 fled */
  requiredNpcId?: string
  /** 前置实锤：这些证据必须已发现（AND） */
  requiredEvidenceIds?: string[]
  /** 允许通过转述/间接获得；为 true 时地点/NPC 条件不硬拒 */
  allowProxy?: boolean
}

/** 核心与误导证据节点 */
export interface KeyEvidence {
  /** 稳定 ID，如 ev-1 */
  id: string
  /** L0 可见简短标题，严格无剧透 */
  title: string
  category: EvidenceCategory
  /** 发现后记入档案的完整事实内容 */
  evidence: string
  /** L1/L2/L3 可见：真正指向的逻辑推论 */
  pointsTo: string
  isRedHerring: boolean
  /** 若为误导，哪些证据能戳破它 */
  debunkedByIds?: string[]
  accessPaths: AccessPath[]
}

/** 警戒/鲁莽值规则：替代 AP 的唯一行为约束 */
export interface RiskRules {
  maxRisk: number
  /** 白名单保护区（常规探索 / 基于已获证据的质疑绝不扣分） */
  protectedActions: string[]
  /** 明确踩线规则 */
  triggers: string[]
}

export interface VerdictProofPath {
  description: string
  /** 组内证据满足（AND 关系） */
  requiredEvidenceIds: string[]
}

/** 终局裁决标准：严格隔离在 L2/L3，绝不进入 NarratorView */
export interface VerdictSpec {
  /** 凶手 / 核心对象 / 真相症结 */
  target: string
  /** 核心机制与结论基准 */
  coreConclusion: string
  /** 支持多条合法推理路径（OR 关系） */
  validProofPaths: VerdictProofPath[]
  /** 硬底线：至少需发现并援引的核心证据数 */
  minEvidenceFloor: number
}

/** 跨局防重复指纹 */
export interface TropeFingerprint {
  settingTag: string
  mechanismTag: string
  twistTag: string
}

/** 案件蓝图：不可变，全部分支共享同一份 */
export interface CaseBlueprint {
  caseId: string
  caseType: CaseType
  caseName: string
  /** 规模提示（可选补充字段） */
  scale?: CaseScale
  uiTerminology: UITerminology
  premise: Premise
  worldTruth: WorldTruth
  locations: Location[]
  /** 允许为 []，即 0 NPC 纯物件/日志解谜 */
  npcs: NpcDefinition[]
  keyEvidence: KeyEvidence[]
  riskRules: RiskRules
  verdictSpec: VerdictSpec
  tropeFingerprint: TropeFingerprint
}

/** 按 ID 查地点（纯函数，找不到返回 null） */
export function findLocation(blueprint: CaseBlueprint, locationId: string | null | undefined): Location | null {
  if (!locationId) return null
  return blueprint.locations.find((item) => item.id === locationId) ?? null
}

/** 按 ID 查 NPC（纯函数，找不到返回 null） */
export function findNpc(blueprint: CaseBlueprint, npcId: string | null | undefined): NpcDefinition | null {
  if (!npcId) return null
  return blueprint.npcs.find((item) => item.id === npcId) ?? null
}

/** 按 ID 查证据（纯函数，找不到返回 null） */
export function findKeyEvidence(blueprint: CaseBlueprint, evidenceId: string | null | undefined): KeyEvidence | null {
  if (!evidenceId) return null
  return blueprint.keyEvidence.find((item) => item.id === evidenceId) ?? null
}
