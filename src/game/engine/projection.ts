/**
 * 确定性投影器：CaseBlueprint + GameState -> L0 / L1 / L2 / L3。
 *
 * 铁律：
 * - 纯函数：不读全局、不写文件、不依赖 React/网络、不修改入参；
 * - 白名单：逐字段显式构造，绝不 spread 源对象，脏字段无法混入；
 * - 可序列化：输出只含 JSON 原生类型（string/number/boolean/array/plain object/null）。
 *
 * 视野边界：
 * - L0 PlayerView       绝不包含 worldTruth、未解锁证据、secret、pressureRule、verdictSpec、
 *                       isRedHerring、hiddenDetails、trust/hostility；
 * - L1 NarratorStatic  绝不包含 verdictSpec、tropeFingerprint、Reviewer 意见、历史 options、tool JSON；
 * - L2 ReviewerView     完整蓝图 + 设计契约 + 历史指纹；
 * - L3 JudgeView        worldTruth + verdictSpec + 已发现证据 + 玩家主张，绝不含 transcript。
 */

import type {
  AccessPath,
  CaseBlueprint,
  CharacterPersonality,
  KeyEvidence,
  Location,
  NpcDefinition,
  PressureRule,
  RiskRules,
  TropeFingerprint,
  UITerminology,
  VerdictProofPath,
  VerdictSpec,
  WorldTruth,
} from '../domain/blueprint'
import type { ProjectionSource } from '../domain/checkpoint'
import type {
  DiscoveredEvidence,
  EndingInfo,
  EvidenceLink,
  FlavorNote,
  MindPalaceHistoryEntry,
  NpcAttitude,
  Suspicion,
} from '../domain/state'
import { clampRisk } from '../domain/risk'
import type {
  CaseDesignContract,
  JudgeView,
  NarratorStaticView,
  NarratorTurnView,
  PlayerClaim,
  PlayerEndingView,
  PlayerEvidenceView,
  PlayerLinkView,
  PlayerLocationView,
  PlayerNpcView,
  PlayerNoteView,
  PlayerSuspicionView,
  PlayerView,
  ReviewerView,
} from '../domain/views'

/* ------------------------------------------------------------------ */
/* 深拷贝 / 白名单映射                                                 */
/* ------------------------------------------------------------------ */

function mapStringArray(values: readonly string[] | undefined): string[] {
  return Array.isArray(values) ? values.map((item) => String(item)) : []
}

function mapUiTerminology(value: UITerminology): UITerminology {
  return {
    actionLabel: String(value.actionLabel),
    targetLabel: String(value.targetLabel),
    conclusionLabel: String(value.conclusionLabel),
  }
}

function mapWorldTruth(value: WorldTruth): WorldTruth {
  return {
    summary: String(value.summary),
    coreMechanism: String(value.coreMechanism),
    motiveOrRootCause: String(value.motiveOrRootCause),
    timeline: Array.isArray(value.timeline)
      ? value.timeline.map((item) => ({
          time: String(item.time),
          event: String(item.event),
          actors: mapStringArray(item.actors),
        }))
      : [],
  }
}

function mapLocation(value: Location): Location {
  return {
    id: String(value.id),
    name: String(value.name),
    publicDesc: String(value.publicDesc),
    hiddenDetails: String(value.hiddenDetails),
    connectedIds: mapStringArray(value.connectedIds),
  }
}

function mapPersonality(value: CharacterPersonality): CharacterPersonality {
  return {
    traits: mapStringArray(value.traits),
    speechStyle: String(value.speechStyle),
    valuesAndFears: String(value.valuesAndFears),
  }
}

function mapPressureRule(value: PressureRule): PressureRule {
  return {
    calm: String(value.calm),
    pressed: String(value.pressed),
    exposed: String(value.exposed),
    wronglyAccused: String(value.wronglyAccused),
  }
}

function mapNpc(value: NpcDefinition): NpcDefinition {
  const mapped: NpcDefinition = {
    id: String(value.id),
    name: String(value.name),
    publicIdentity: String(value.publicIdentity),
    initialLocationId: String(value.initialLocationId),
    personality: mapPersonality(value.personality),
    secret: String(value.secret),
    knowledgeScope: String(value.knowledgeScope),
    initialAttitude: value.initialAttitude === 'guarded' ? 'guarded' : 'cooperative',
    pressureRule: mapPressureRule(value.pressureRule),
    relationships: Array.isArray(value.relationships)
      ? value.relationships.map((item) => ({
          targetNpcId: String(item.targetNpcId),
          relation: String(item.relation),
          attitudeNote: String(item.attitudeNote),
        }))
      : [],
  }
  if (value.antagonistSpec) {
    mapped.antagonistSpec = {
      logic: String(value.antagonistSpec.logic),
      breakingPoint: String(value.antagonistSpec.breakingPoint),
      escapeCondition: String(value.antagonistSpec.escapeCondition),
    }
  }
  return mapped
}

function mapEvidence(value: KeyEvidence): KeyEvidence {
  const mapped: KeyEvidence = {
    id: String(value.id),
    title: String(value.title),
    category: value.category,
    evidence: String(value.evidence),
    pointsTo: String(value.pointsTo),
    isRedHerring: value.isRedHerring === true,
    accessPaths: Array.isArray(value.accessPaths)
      ? value.accessPaths.map((item) => {
          const mappedPath: AccessPath = {
            id: String(item.id),
            sourceType: item.sourceType,
            sourceId: String(item.sourceId),
            conditionText: String(item.conditionText),
          }
          if (item.requiredLocationId != null) mappedPath.requiredLocationId = String(item.requiredLocationId)
          if (item.requiredNpcId != null) mappedPath.requiredNpcId = String(item.requiredNpcId)
          if (Array.isArray(item.requiredEvidenceIds)) mappedPath.requiredEvidenceIds = mapStringArray(item.requiredEvidenceIds)
          if (item.allowProxy != null) mappedPath.allowProxy = item.allowProxy === true
          return mappedPath
        })
      : [],
  }
  if (Array.isArray(value.debunkedByIds)) {
    mapped.debunkedByIds = mapStringArray(value.debunkedByIds)
  }
  return mapped
}

function mapRiskRules(value: RiskRules): RiskRules {
  return {
    maxRisk: Number.isFinite(value.maxRisk) ? Math.max(0, Math.trunc(value.maxRisk)) : 0,
    protectedActions: mapStringArray(value.protectedActions),
    triggers: mapStringArray(value.triggers),
  }
}

function mapProofPath(value: VerdictProofPath): VerdictProofPath {
  return {
    description: String(value.description),
    requiredEvidenceIds: mapStringArray(value.requiredEvidenceIds),
  }
}

function mapVerdictSpec(value: VerdictSpec): VerdictSpec {
  return {
    target: String(value.target),
    coreConclusion: String(value.coreConclusion),
    validProofPaths: Array.isArray(value.validProofPaths) ? value.validProofPaths.map(mapProofPath) : [],
    minEvidenceFloor: Number.isFinite(value.minEvidenceFloor) ? Math.max(0, Math.trunc(value.minEvidenceFloor)) : 0,
  }
}

function mapTropeFingerprint(value: TropeFingerprint): TropeFingerprint {
  return {
    settingTag: String(value.settingTag),
    mechanismTag: String(value.mechanismTag),
    twistTag: String(value.twistTag),
  }
}

function mapBlueprint(value: CaseBlueprint): CaseBlueprint {
  const mapped: CaseBlueprint = {
    caseId: String(value.caseId),
    caseType: value.caseType,
    caseName: String(value.caseName),
    uiTerminology: mapUiTerminology(value.uiTerminology),
    premise: {
      sceneName: String(value.premise.sceneName),
      sceneDesc: String(value.premise.sceneDesc),
      openingHook: String(value.premise.openingHook),
      initialLocationId: String(value.premise.initialLocationId),
    },
    worldTruth: mapWorldTruth(value.worldTruth),
    locations: Array.isArray(value.locations) ? value.locations.map(mapLocation) : [],
    npcs: Array.isArray(value.npcs) ? value.npcs.map(mapNpc) : [],
    keyEvidence: Array.isArray(value.keyEvidence) ? value.keyEvidence.map(mapEvidence) : [],
    riskRules: mapRiskRules(value.riskRules),
    verdictSpec: mapVerdictSpec(value.verdictSpec),
    tropeFingerprint: mapTropeFingerprint(value.tropeFingerprint),
  }
  if (value.premise.caseName != null) mapped.premise.caseName = String(value.premise.caseName)
  if (value.scale != null) mapped.scale = value.scale
  return mapped
}

/* ------------------------------------------------------------------ */
/* L0：玩家视图                                                        */
/* ------------------------------------------------------------------ */

function mapDiscoveredEvidence(value: DiscoveredEvidence): PlayerEvidenceView {
  return {
    evidenceId: String(value.evidenceId),
    title: String(value.title),
    category: value.category,
    factText: String(value.factText),
    sources: mapStringArray(value.sources),
    isNew: value.isNew === true,
  }
}

function mapNote(value: FlavorNote): PlayerNoteView {
  return {
    id: String(value.id),
    category: String(value.category),
    text: String(value.text),
    isNew: value.isNew === true,
  }
}

function mapSuspicion(value: Suspicion): PlayerSuspicionView {
  const mapped: PlayerSuspicionView = {
    id: String(value.id),
    text: String(value.text),
    resolved: value.resolved === true,
    isNew: value.isNew === true,
  }
  if (value.resolutionNote != null) mapped.resolutionNote = String(value.resolutionNote)
  return mapped
}

function mapLink(value: EvidenceLink): PlayerLinkView {
  return {
    fromId: String(value.fromId),
    toId: String(value.toId),
    relation: value.relation,
    note: String(value.note),
    isNew: value.isNew === true,
  }
}

function mapMindPalaceHistory(value: MindPalaceHistoryEntry): { hypothesis: string; feedback: string; turnId: string } {
  return {
    hypothesis: String(value.hypothesis),
    feedback: String(value.feedback),
    turnId: String(value.turnId),
  }
}

function mapEnding(value: EndingInfo): PlayerEndingView {
  return {
    outcome: value.outcome,
    title: String(value.title),
    summary: String(value.summary),
    epilogueText: String(value.epilogueText),
    missedEvidenceCount: Array.isArray(value.missedEvidenceIds) ? value.missedEvidenceIds.length : 0,
    truthRevealedToPlayer: value.truthRevealedToPlayer === true,
  }
}

/**
 * L0：玩家视图。
 * 只投影已去地点、已接触 NPC、已发现证据、笔记、疑点、可见关联、risk、options、结局。
 */
export function toPlayerView(source: ProjectionSource): PlayerView {
  const { blueprint, state } = source

  const visited = new Set<string>(Array.isArray(state.visitedLocationIds) ? state.visitedLocationIds : [])
  if (state.currentLocationId) visited.add(state.currentLocationId)

  const locations: PlayerLocationView[] = blueprint.locations
    .filter((item) => visited.has(item.id))
    .map((item) => ({
      id: String(item.id),
      name: String(item.name),
      publicDesc: String(item.publicDesc),
      visited: true,
      current: item.id === state.currentLocationId,
    }))

  const npcs: PlayerNpcView[] = []
  for (const npc of blueprint.npcs) {
    const runtime = state.npcStates ? state.npcStates[npc.id] : undefined
    const locationId = runtime?.locationId ?? npc.initialLocationId
    const met = runtime?.met === true || visited.has(locationId)
    if (!met) continue
    const attitude: NpcAttitude = runtime?.attitude ?? npc.initialAttitude
    npcs.push({
      id: String(npc.id),
      name: String(npc.name),
      publicIdentity: String(npc.publicIdentity),
      attitude,
      locationId: visited.has(locationId) ? locationId : null,
    })
  }

  const discovered = Object.values(state.discoveredEvidence ?? {}).map(mapDiscoveredEvidence)
  const notes = (state.notes ?? []).map(mapNote)
  const visibleIds = new Set<string>([...discovered.map((item) => item.evidenceId), ...notes.map((item) => item.id)])
  const links: PlayerLinkView[] = (state.links ?? [])
    .filter((item) => visibleIds.has(item.fromId) && visibleIds.has(item.toId))
    .map(mapLink)

  const maxRisk = Number.isFinite(state.maxRisk) ? Math.max(0, Math.trunc(state.maxRisk)) : blueprint.riskRules.maxRisk

  return {
    caseName: String(blueprint.caseName),
    caseType: blueprint.caseType,
    difficulty: state.difficulty ?? null,
    phase: state.phase,
    uiTerminology: mapUiTerminology(blueprint.uiTerminology),
    premise: {
      sceneName: String(blueprint.premise.sceneName),
      sceneDesc: String(blueprint.premise.sceneDesc),
      openingHook: String(blueprint.premise.openingHook),
    },
    currentLocationId: state.currentLocationId,
    locations,
    npcs,
    discoveredEvidence: discovered,
    notes,
    suspicions: (state.suspicions ?? []).map(mapSuspicion),
    links,
    risk: clampRisk(state.risk, maxRisk),
    maxRisk,
    lastRiskReason: state.lastRiskReason ?? null,
    options: mapStringArray(state.options),
    mindPalace: {
      mode: state.mindPalace?.mode ?? null,
      feedback: String(state.mindPalace?.feedback ?? ''),
      history: (state.mindPalace?.history ?? []).map(mapMindPalaceHistory),
    },
    turnCount: Number.isFinite(state.turnCount) ? Math.max(0, Math.trunc(state.turnCount)) : 0,
    ending: state.ending ? mapEnding(state.ending) : null,
  }
}

/* ------------------------------------------------------------------ */
/* L1：叙事导演视图                                                    */
/* ------------------------------------------------------------------ */

/**
 * L1 静态视图：只由蓝图决定，整局字节级稳定。
 * 显式排除 verdictSpec / tropeFingerprint / 历史 options / tool JSON。
 */
export function toNarratorStaticView(blueprint: CaseBlueprint): NarratorStaticView {
  const view: NarratorStaticView = {
    caseName: String(blueprint.caseName),
    caseType: blueprint.caseType,
    premise: {
      sceneName: String(blueprint.premise.sceneName),
      sceneDesc: String(blueprint.premise.sceneDesc),
      openingHook: String(blueprint.premise.openingHook),
      initialLocationId: String(blueprint.premise.initialLocationId),
    },
    worldTruth: mapWorldTruth(blueprint.worldTruth),
    locations: Array.isArray(blueprint.locations) ? blueprint.locations.map(mapLocation) : [],
    npcs: Array.isArray(blueprint.npcs) ? blueprint.npcs.map(mapNpc) : [],
    keyEvidence: Array.isArray(blueprint.keyEvidence) ? blueprint.keyEvidence.map(mapEvidence) : [],
    riskRules: mapRiskRules(blueprint.riskRules),
  }
  if (blueprint.scale != null) view.scale = blueprint.scale
  return view
}

/** L1 动态视图：当前盘面极简快照。 */
export function toNarratorTurnView(source: ProjectionSource): NarratorTurnView {
  const { blueprint, state } = source
  const currentLocation = blueprint.locations.find((item) => item.id === state.currentLocationId) ?? null
  const maxRisk = Number.isFinite(state.maxRisk) ? Math.max(0, Math.trunc(state.maxRisk)) : blueprint.riskRules.maxRisk

  return {
    caseName: String(blueprint.caseName),
    phase: state.phase,
    turnNumber: Number.isFinite(state.turnCount) ? Math.max(0, Math.trunc(state.turnCount)) : 0,
    currentLocationId: state.currentLocationId,
    currentLocationName: currentLocation ? String(currentLocation.name) : '',
    sceneName: String(state.sceneName),
    sceneDesc: String(state.sceneDesc),
    risk: clampRisk(state.risk, maxRisk),
    maxRisk,
    lastRiskReason: state.lastRiskReason ?? null,
    npcs: blueprint.npcs.map((npc) => {
      const runtime = state.npcStates ? state.npcStates[npc.id] : undefined
      return {
        npcId: String(npc.id),
        name: String(npc.name),
        locationId: String(runtime?.locationId ?? npc.initialLocationId),
        attitude: runtime?.attitude ?? npc.initialAttitude,
        recentNotes: (runtime?.recentNotes ?? []).slice(-8).map(String),
      }
    }),
    discoveredEvidence: Object.values(state.discoveredEvidence ?? {}).map((item) => ({
      evidenceId: String(item.evidenceId),
      title: String(item.title),
    })),
    unresolvedSuspicions: (state.suspicions ?? [])
      .filter((item) => item.resolved !== true)
      .map((item) => ({ id: String(item.id), text: String(item.text) })),
  }
}

/* ------------------------------------------------------------------ */
/* L2：逻辑审查视图                                                    */
/* ------------------------------------------------------------------ */

export const DEFAULT_CASE_DESIGN_CONTRACT: CaseDesignContract = {
  caseTypeMustMatchScene: true,
  everyAnomalyExplained: true,
  visibleFieldsSpoilerFree: true,
  npcVoicesDistinct: true,
  atLeastOneReachableSolution: true,
  redHerringsFalsifiable: true,
  avoidTropeFingerprints: true,
}

export function createDefaultDesignContract(): CaseDesignContract {
  return { ...DEFAULT_CASE_DESIGN_CONTRACT }
}

export interface ReviewerOptions {
  contract?: CaseDesignContract
  tropeHistory?: readonly TropeFingerprint[]
}

/**
 * L2：审查 AI 视图。完整蓝图（含 verdictSpec / tropeFingerprint）+ 设计契约 + 历史指纹。
 */
/** @deprecated 未接线；运行时 truth_review 用原始蓝图 JSON，不调用本投影。 */
export function toReviewerView(blueprint: CaseBlueprint, options: ReviewerOptions = {}): ReviewerView {
  const contract: CaseDesignContract = options.contract
    ? {
        caseTypeMustMatchScene: options.contract.caseTypeMustMatchScene === true,
        everyAnomalyExplained: options.contract.everyAnomalyExplained === true,
        visibleFieldsSpoilerFree: options.contract.visibleFieldsSpoilerFree === true,
        npcVoicesDistinct: options.contract.npcVoicesDistinct === true,
        atLeastOneReachableSolution: options.contract.atLeastOneReachableSolution === true,
        redHerringsFalsifiable: options.contract.redHerringsFalsifiable === true,
        avoidTropeFingerprints: options.contract.avoidTropeFingerprints === true,
      }
    : createDefaultDesignContract()
  return {
    blueprint: mapBlueprint(blueprint),
    designContract: contract,
    tropeHistory: (options.tropeHistory ?? []).map(mapTropeFingerprint),
  }
}

/* ------------------------------------------------------------------ */
/* L3：终局裁判视图                                                    */
/* ------------------------------------------------------------------ */

export interface JudgeProjectionInput {
  blueprint: CaseBlueprint
  state: ProjectionSource['state']
  claim: PlayerClaim
}

/**
 * L3：终局裁判视图。只含客观真相、胜败判据、已入卷证据与玩家主张；绝不含 transcript。
 */
export function toJudgeView(input: JudgeProjectionInput): JudgeView {
  const { blueprint, state, claim } = input
  return {
    caseName: String(blueprint.caseName),
    caseType: blueprint.caseType,
    worldTruth: mapWorldTruth(blueprint.worldTruth),
    verdictSpec: mapVerdictSpec(blueprint.verdictSpec),
    discoveredEvidence: Object.values(state.discoveredEvidence ?? {}).map((item) => ({
      evidenceId: String(item.evidenceId),
      title: String(item.title),
      category: item.category,
      factText: String(item.factText),
    })),
    claim: {
      rawText: String(claim.rawText ?? ''),
      targetText: String(claim.targetText),
      conclusionText: String(claim.conclusionText),
      citedEvidenceIds: mapStringArray(claim.citedEvidenceIds),
      unmappedQuotes: mapStringArray(claim.unmappedQuotes),
    },
  }
}
