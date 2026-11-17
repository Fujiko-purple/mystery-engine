/**
 * 旧档迁移：任意 unknown 形状的旧 CaseTruth / GameState -> V4 蓝图 + 状态。
 *
 * 设计原则：
 * - 容错优先：任何字段缺失、类型错误、甚至整段不是对象，都不抛异常；
 * - 信息不丢：旧 clues 能对上 keyEvidence 的进 discoveredEvidence，对不上的一律进 notes；
 * - AP 彻底丢弃：ap / maxAp / final-call 不再存在；negativeImpacts 映射为 risk；
 * - 每一条降级都写入 warnings，供运行记录/迁移报告展示，而不是静默篡改。
 *
 * 依赖铁律：只依赖 domain 内的纯类型与纯函数；零 React / 零网络 / 零 I/O。
 */

import type {
  AccessPath,
  AccessSourceType,
  CaseBlueprint,
  CaseType,
  Difficulty,
  EvidenceCategory,
  KeyEvidence,
  NpcDefinition,
  TimelineEvent,
  UITerminology,
  VerdictProofPath,
  WorldTruth,
} from './blueprint'
import {
  defaultUiTerminology,
  isAccessSourceType,
  isCaseScale,
  isCaseType,
  isDifficulty,
  isEvidenceCategory,
  maxRiskForDifficulty,
} from './blueprint'
import type {
  DiscoveredEvidence,
  EndingInfo,
  EndingOutcome,
  EvidenceLink,
  FlavorNote,
  GamePhase,
  GameState,
  MindPalaceHistoryEntry,
  MindPalaceState,
  NpcAttitude,
  NpcRuntimeState,
  SceneOption,
  Suspicion,
} from './state'
import {
  createInitialGameState,
  isEndingOutcome,
  isEvidenceLinkRelation,
  isGamePhase,
  isNpcAttitude,
  mergeDiscoveredEvidence,
} from './state'
import { clampRisk } from './risk'

/* ------------------------------------------------------------------ */
/* 基础类型守卫 / 容错读取                                             */
/* ------------------------------------------------------------------ */

type Rec = Record<string, unknown>

function asRecord(value: unknown): Rec | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Rec) : null
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return fallback
}

function integer(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback
}

function flag(value: unknown): boolean {
  return value === true
}

function stringList(value: unknown): string[] {
  return list(value)
    .map((item) => text(item))
    .filter((item) => item.trim().length > 0)
}

function firstNonEmpty(...values: Array<string | null | undefined>): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value
  }
  return ''
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, Math.trunc(value)))
}

function deriveTitle(evidenceText: string): string {
  const clean = evidenceText.replace(/\s+/g, ' ').trim()
  if (!clean) return '未命名证据'
  const firstSentence = clean.split(/[。；;！!？?]/)[0] ?? clean
  return firstSentence.length > 20 ? firstSentence.slice(0, 19) + '…' : firstSentence
}

function slugCaseId(name: string): string {
  const normalized = name
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\w\u4e00-\u9fa5-]/g, '')
  return 'case-' + (normalized || 'untitled')
}

/* ------------------------------------------------------------------ */
/* 旧枚举 -> V4 枚举                                                   */
/* ------------------------------------------------------------------ */

function mapLegacyCategory(value: string): EvidenceCategory {
  switch (value.trim()) {
    case '证言':
      return '证言'
    case '物证':
    case '技术数据':
      return '物证'
    case '记录':
    case '时间线':
    case '关键发现':
      return '记录'
    case '矛盾':
    case '推理':
      return '矛盾'
    default:
      return '物证'
  }
}

function mapLegacySource(value: string): AccessSourceType {
  switch (value.trim()) {
    case 'npc':
      return 'npc'
    case 'location':
      return 'location'
    case 'confront':
      return 'confront'
    case 'item_combine':
    case 'document':
      return 'document'
    default:
      return 'location'
  }
}

function mapLegacyRelation(value: unknown): EvidenceLink['relation'] {
  if (isEvidenceLinkRelation(value)) return value
  switch (text(value)) {
    case '✓':
    case '→':
    case '←':
    case '↔':
    case '🗣️':
      return '支撑'
    case '⊗':
      return '矛盾'
    case '@':
    case '❓':
      return '关联'
    default:
      return '关联'
  }
}

function normalizeOutcome(value: unknown): EndingOutcome | null {
  if (isEndingOutcome(value)) return value
  switch (text(value)) {
    case 'lose':
      return 'lose_insufficient'
    case 'social-fail':
    case 'social_fail':
      return 'social_fail'
    case 'win':
      return 'win'
    default:
      return null
  }
}

function normalizePhase(value: unknown, warnings: string[]): GamePhase {
  if (isGamePhase(value)) return value
  if (text(value) === 'final-call') {
    warnings.push('旧 phase「final-call」已废弃（AP 移除），迁移为 playing')
    return 'playing'
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    warnings.push('未知 phase「' + value + '」，迁移为 lobby')
  }
  return 'lobby'
}

/* ------------------------------------------------------------------ */
/* 蓝图构建                                                            */
/* ------------------------------------------------------------------ */

function mapTimeline(rawValue: unknown, legacyValue: unknown): TimelineEvent[] {
  const raw = list(rawValue)
  if (raw.length > 0) {
    return raw.map((item) => {
      const rec = asRecord(item) ?? {}
      return {
        time: text(rec.time),
        event: text(rec.event),
        actors: stringList(rec.actors),
      }
    })
  }
  return list(legacyValue).map((item) => {
    const rec = asRecord(item) ?? {}
    const beats = stringList(rec.keyBeats)
    return {
      time: firstNonEmpty(text(rec.phase), text(rec.time)),
      event: [text(rec.goal), ...beats].filter((part) => part.length > 0).join('；'),
      actors: [],
    }
  })
}

function mapAccessPaths(value: unknown, evidenceId: string, fallbackLocationId: string): AccessPath[] {
  const paths: AccessPath[] = []
  for (const [index, item] of list(value).entries()) {
    const rec = asRecord(item)
    if (!rec) continue
    const rawSourceType = text(rec.sourceType)
    const sourceType: AccessSourceType = isAccessSourceType(rawSourceType)
      ? rawSourceType
      : mapLegacySource(rawSourceType)
    paths.push({
      id: firstNonEmpty(text(rec.id), 'ap-' + evidenceId + '-' + (index + 1)),
      sourceType,
      sourceId: firstNonEmpty(text(rec.sourceId), fallbackLocationId),
      conditionText: firstNonEmpty(text(rec.conditionText), '在调查中触发'),
    })
  }
  return paths
}

function mapNpcDefinition(
  rec: Rec,
  index: number,
  fallbackLocationId: string,
): NpcDefinition {
  const secret = text(rec.secret)
  const personalityRaw = asRecord(rec.personality)
  const pressureRaw = asRecord(rec.pressureRule)
  const relationshipsRaw = list(rec.relationships)
  const npc: NpcDefinition = {
    id: firstNonEmpty(text(rec.id), 'npc-' + (index + 1)),
    name: firstNonEmpty(text(rec.name), '角色' + (index + 1)),
    publicIdentity: firstNonEmpty(text(rec.publicIdentity), text(rec.identity), '身份未声明'),
    initialLocationId: firstNonEmpty(text(rec.initialLocationId), fallbackLocationId),
    personality: {
      traits: stringList(personalityRaw?.traits).length ? stringList(personalityRaw?.traits) : ['未声明'],
      speechStyle: firstNonEmpty(text(personalityRaw?.speechStyle), '按身份与处境自然回应'),
      valuesAndFears: firstNonEmpty(
        text(personalityRaw?.valuesAndFears),
        secret ? '最怕秘密暴露：' + secret : '未声明',
      ),
    },
    secret,
    knowledgeScope: firstNonEmpty(text(rec.knowledgeScope), '只知道亲历与被告知的事'),
    initialAttitude: text(rec.initialAttitude) === 'guarded' ? 'guarded' : 'cooperative',
    pressureRule: {
      calm: firstNonEmpty(text(pressureRaw?.calm), '温和询问时按身份自然回应。'),
      pressed: firstNonEmpty(text(pressureRaw?.pressed), '被证据逼近时先回避，再按性格决定是否松口。'),
      exposed: firstNonEmpty(text(pressureRaw?.exposed), '被当众戳穿时按自尊与恐惧反应。'),
      wronglyAccused: firstNonEmpty(text(pressureRaw?.wronglyAccused), '被冤枉时否认并明显降低信任。'),
    },
    relationships: relationshipsRaw
      .map((item) => asRecord(item))
      .filter((item): item is Rec => item !== null)
      .map((item) => ({
        targetNpcId: text(item.targetNpcId),
        relation: text(item.relation),
        attitudeNote: text(item.attitudeNote),
      })),
  }
  const antagonistRaw = asRecord(rec.antagonistSpec)
  if (antagonistRaw) {
    npc.antagonistSpec = {
      logic: text(antagonistRaw.logic),
      breakingPoint: text(antagonistRaw.breakingPoint),
      escapeCondition: text(antagonistRaw.escapeCondition),
    }
  }
  return npc
}

interface BuildBlueprintInput {
  rawBlueprint: Rec | null
  truth: Rec
  state: Rec
  difficulty: Difficulty | null
  warnings: string[]
}

function buildBlueprint(input: BuildBlueprintInput): CaseBlueprint {
  const { rawBlueprint, truth, state, difficulty, warnings } = input

  const caseName = firstNonEmpty(
    text(rawBlueprint?.caseName),
    text(truth.caseName),
    text(state.caseName),
    '未命名案件',
  )
  const rawCaseType = rawBlueprint?.caseType
  const caseType: CaseType = isCaseType(rawCaseType)
    ? rawCaseType
    : isCaseType(truth.caseType)
      ? truth.caseType
      : 'mystery'

  const rawPremise = asRecord(rawBlueprint?.premise)
  const sceneName = firstNonEmpty(text(rawPremise?.sceneName), text(state.sceneName), caseName)
  const sceneDesc = firstNonEmpty(text(rawPremise?.sceneDesc), text(state.sceneDesc), '（旧档未保留场景描述）')
  const openingHook = firstNonEmpty(text(rawPremise?.openingHook), text(truth.premise), '（旧档未保留开场引子）')

  const rawLocations = list(rawBlueprint?.locations)
  let locations = rawLocations
    .map((item) => asRecord(item))
    .filter((item): item is Rec => item !== null)
    .map((rec, index) => ({
      id: firstNonEmpty(text(rec.id), 'loc-' + (index + 1)),
      name: firstNonEmpty(text(rec.name), index === 0 ? sceneName : '地点' + (index + 1)),
      publicDesc: firstNonEmpty(text(rec.publicDesc), index === 0 ? sceneDesc : ''),
      hiddenDetails: text(rec.hiddenDetails),
      connectedIds: stringList(rec.connectedIds),
    }))
  if (locations.length === 0) {
    locations = [{ id: 'loc-1', name: sceneName, publicDesc: sceneDesc, hiddenDetails: '', connectedIds: [] }]
    warnings.push('旧档没有 locations，已合成单一场景 loc-1')
  }
  const requestedInitial = firstNonEmpty(text(rawPremise?.initialLocationId), text(state.currentLocationId), 'loc-1')
  const initialLocationId = locations.some((item) => item.id === requestedInitial) ? requestedInitial : locations[0].id
  if (initialLocationId !== requestedInitial) {
    warnings.push('初始地点「' + requestedInitial + '」不存在，已回退到 ' + initialLocationId)
  }

  const rawWorldTruth = asRecord(rawBlueprint?.worldTruth)
  const worldTruth: WorldTruth = {
    summary: firstNonEmpty(text(rawWorldTruth?.summary), text(truth.truth), text(truth.premise)),
    coreMechanism: firstNonEmpty(text(rawWorldTruth?.coreMechanism), text(asRecord(truth.method)?.trick)),
    motiveOrRootCause: firstNonEmpty(
      text(rawWorldTruth?.motiveOrRootCause),
      text(asRecord(truth.murderer)?.motive),
    ),
    timeline: mapTimeline(rawWorldTruth?.timeline, truth.timeline),
  }
  if (!worldTruth.summary) warnings.push('旧档没有世界真相文本，worldTruth.summary 为空')

  const rawNpcs = list(rawBlueprint?.npcs)
  const legacyNpcs = list(truth.npcs)
  const npcSources = rawNpcs.length > 0 ? rawNpcs : legacyNpcs
  if (rawNpcs.length === 0 && legacyNpcs.length > 0) {
    warnings.push('旧档 NPC 缺少 personality / pressureRule，已使用中性默认值')
  }
  const npcs = npcSources
    .map((item) => asRecord(item))
    .filter((item): item is Rec => item !== null)
    .map((rec, index) => {
      const sceneNameOfNpc = text(rec.scene)
      const matchedLocation = locations.find((location) => location.name === sceneNameOfNpc)
      return mapNpcDefinition(rec, index, matchedLocation?.id ?? initialLocationId)
    })

  const rawEvidence = list(rawBlueprint?.keyEvidence)
  const legacyEvidence = list(truth.keyEvidence)
  const evidenceSources = rawEvidence.length > 0 ? rawEvidence : legacyEvidence
  const usedIds = new Set<string>()
  const keyEvidence: KeyEvidence[] = []
  for (const [index, item] of evidenceSources.entries()) {
    const rec = asRecord(item)
    if (!rec) continue
    let evidenceId = firstNonEmpty(text(rec.id), 'ev-' + (index + 1))
    if (usedIds.has(evidenceId)) {
      evidenceId = evidenceId + '-' + (index + 1)
      warnings.push('证据 ID 重复，已重命名为 ' + evidenceId)
    }
    usedIds.add(evidenceId)
    const evidenceText = firstNonEmpty(text(rec.evidence), text(rec.text), text(rec.factText))
    const title = firstNonEmpty(text(rec.title), deriveTitle(evidenceText))
    if (!text(rec.title)) warnings.push('证据 ' + evidenceId + ' 缺少 title，已从事实文本截取')
    let accessPaths = mapAccessPaths(rec.accessPaths, evidenceId, initialLocationId)
    if (accessPaths.length === 0) {
      accessPaths = [
        {
          id: 'ap-' + evidenceId + '-fallback',
          sourceType: 'location',
          sourceId: initialLocationId,
          conditionText: '在场景中调查与「' + title + '」相关的细节',
        },
      ]
      warnings.push('证据 ' + evidenceId + ' 缺少 accessPaths，已合成默认场景调查路径')
    }
    const category = isEvidenceCategory(rec.category)
      ? rec.category
      : mapLegacyCategory(text(rec.category))
    const evidence: KeyEvidence = {
      id: evidenceId,
      title,
      category,
      evidence: evidenceText,
      pointsTo: text(rec.pointsTo),
      isRedHerring: flag(rec.isRedHerring),
      accessPaths,
    }
    const debunked = stringList(rec.debunkedByIds)
    if (debunked.length > 0) evidence.debunkedByIds = debunked
    keyEvidence.push(evidence)
  }

  if (rawEvidence.length === 0) {
    for (const [index, item] of list(truth.redHerrings).entries()) {
      const phrase = text(item).trim()
      if (!phrase) continue
      const redId = 'rh-' + (index + 1)
      if (usedIds.has(redId)) continue
      usedIds.add(redId)
      keyEvidence.push({
        id: redId,
        title: deriveTitle(phrase),
        category: '矛盾',
        evidence: phrase,
        pointsTo: '误导线索：' + phrase,
        isRedHerring: true,
        accessPaths: [
          {
            id: 'ap-' + redId + '-fallback',
            sourceType: 'location',
            sourceId: initialLocationId,
            conditionText: '在调查中留意与「' + deriveTitle(phrase) + '」有关的说法',
          },
        ],
      })
    }
  }

  const rawRisk = asRecord(rawBlueprint?.riskRules)
  const legacyMaxRisk = integer(state.maxNegativeImpacts, difficulty ? maxRiskForDifficulty(difficulty) : 3)
  const maxRisk = Math.max(
    1,
    rawRisk
      ? integer(rawRisk.maxRisk, difficulty ? maxRiskForDifficulty(difficulty) : 3)
      : difficulty
        ? maxRiskForDifficulty(difficulty)
        : Math.min(10, Math.max(1, legacyMaxRisk)),
  )
  const riskRules = {
    maxRisk,
    protectedActions: stringList(rawRisk?.protectedActions).length
      ? stringList(rawRisk?.protectedActions)
      : ['常规探索', '查看已开放地点', '基于已获证据的合理质疑', '自由闲聊'],
    triggers: stringList(rawRisk?.triggers).length
      ? stringList(rawRisk?.triggers)
      : ['无据污蔑', '暴力威胁', '破坏现场', '被拒绝后死缠烂打'],
  }

  const rawVerdict = asRecord(rawBlueprint?.verdictSpec)
  const knownEvidenceIds = new Set(keyEvidence.map((item) => item.id))
  const requiredEvidenceIds = stringList(truth.requiredEvidenceIds).filter((id) => knownEvidenceIds.has(id))
  const coreEvidenceIds = keyEvidence.filter((item) => !item.isRedHerring).map((item) => item.id)
  const rawProofPaths = list(rawVerdict?.validProofPaths)
  let validProofPaths: VerdictProofPath[] = rawProofPaths
    .map((item) => asRecord(item))
    .filter((item): item is Rec => item !== null)
    .map((item) => ({
      description: text(item.description),
      requiredEvidenceIds: stringList(item.requiredEvidenceIds).filter((id) => knownEvidenceIds.has(id)),
    }))
  if (validProofPaths.length === 0) {
    if (requiredEvidenceIds.length > 0) {
      validProofPaths = [{ description: '旧档必需证据链', requiredEvidenceIds }]
    } else if (coreEvidenceIds.length > 0) {
      validProofPaths = [{ description: '列出全部核心证据', requiredEvidenceIds: coreEvidenceIds }]
    }
  }
  const derivedFloor = requiredEvidenceIds.length > 0 ? Math.min(1, coreEvidenceIds.length) : 0
  const rawFloor = rawVerdict ? integer(rawVerdict.minEvidenceFloor, derivedFloor) : integer(truth.minEvidenceFloor, derivedFloor)
  const verdictSpec = {
    target: firstNonEmpty(
      text(rawVerdict?.target),
      text(asRecord(truth.murderer)?.identity),
      stringList(truth.targetAliases)[0],
      npcs[0]?.name,
      caseName,
    ),
    coreConclusion: firstNonEmpty(
      text(rawVerdict?.coreConclusion),
      text(truth.truth),
      text(asRecord(truth.method)?.trick),
    ),
    validProofPaths,
    minEvidenceFloor: Math.min(coreEvidenceIds.length, Math.max(0, rawFloor)),
  }

  const rawTrope = asRecord(rawBlueprint?.tropeFingerprint)
  const rawUi = asRecord(rawBlueprint?.uiTerminology)
  const fallbackUi: UITerminology = defaultUiTerminology(caseType)
  const uiTerminology: UITerminology = {
    actionLabel: firstNonEmpty(text(rawUi?.actionLabel), fallbackUi.actionLabel),
    targetLabel: firstNonEmpty(text(rawUi?.targetLabel), fallbackUi.targetLabel),
    conclusionLabel: firstNonEmpty(text(rawUi?.conclusionLabel), fallbackUi.conclusionLabel),
  }

  const blueprint: CaseBlueprint = {
    caseId: firstNonEmpty(text(rawBlueprint?.caseId), slugCaseId(caseName)),
    caseType,
    caseName,
    uiTerminology,
    premise: {
      sceneName,
      sceneDesc,
      openingHook,
      initialLocationId,
    },
    worldTruth,
    locations,
    npcs,
    keyEvidence,
    riskRules,
    verdictSpec,
    tropeFingerprint: {
      settingTag: firstNonEmpty(text(rawTrope?.settingTag), sceneName),
      mechanismTag: firstNonEmpty(text(rawTrope?.mechanismTag), deriveTitle(worldTruth.coreMechanism)),
      twistTag: firstNonEmpty(text(rawTrope?.twistTag), caseType),
    },
  }
  if (text(rawPremise?.caseName)) blueprint.premise.caseName = text(rawPremise?.caseName)
  const scale = rawBlueprint?.scale
  if (isCaseScale(scale)) blueprint.scale = scale
  return blueprint
}

/* ------------------------------------------------------------------ */
/* 状态构建                                                            */
/* ------------------------------------------------------------------ */

function mapSceneOptions(value: unknown, blueprint: CaseBlueprint): SceneOption[] {
  return list(value)
    .map((item, index) => {
      const rec = asRecord(item)
      if (!rec) {
        const plain = text(item)
        if (!plain) return null
        return {
          caseName: blueprint.caseName,
          sceneName: plain,
          sceneDesc: '',
          genreHint: '未分类',
        }
      }
      return {
        caseName: firstNonEmpty(text(rec.caseName), blueprint.caseName),
        sceneName: firstNonEmpty(text(rec.sceneName), text(rec.name), '场景' + (index + 1)),
        sceneDesc: firstNonEmpty(text(rec.sceneDesc), text(rec.desc)),
        genreHint: firstNonEmpty(text(rec.genreHint), text(rec.category), '未分类'),
      }
    })
    .filter((item): item is SceneOption => item !== null)
}

function mapNpcStates(value: unknown, blueprint: CaseBlueprint, warnings: string[]): Record<string, NpcRuntimeState> {
  const rawStates = asRecord(value)
  const result: Record<string, NpcRuntimeState> = {}
  for (const npc of blueprint.npcs) {
    const runtime = rawStates ? (asRecord(rawStates[npc.id]) ?? asRecord(rawStates[npc.name])) : null
    const rawAttitude = runtime?.attitude
    const attitude: NpcAttitude = isNpcAttitude(rawAttitude) ? rawAttitude : npc.initialAttitude
    result[npc.id] = {
      npcId: npc.id,
      locationId: firstNonEmpty(text(runtime?.locationId), npc.initialLocationId),
      attitude,
      trust: clampPercent(integer(runtime?.trust, 50)),
      hostility: clampPercent(integer(runtime?.hostility, 0)),
      recentNotes: stringList(runtime?.recentNotes),
      met: runtime?.met === true,
    }
  }
  if (rawStates) {
    for (const key of Object.keys(rawStates)) {
      if (!blueprint.npcs.some((npc) => npc.id === key || npc.name === key)) {
        warnings.push('未知 NPC 运行态「' + key + '」已忽略')
      }
    }
  }
  return result
}

function mapDiscoveredFromRaw(
  value: unknown,
  blueprint: CaseBlueprint,
  warnings: string[],
): Record<string, DiscoveredEvidence> {
  let result: Record<string, DiscoveredEvidence> = {}
  const raw = asRecord(value)
  if (!raw) return result
  for (const [key, item] of Object.entries(raw)) {
    const rec = asRecord(item)
    if (!rec) continue
    const evidenceId = firstNonEmpty(text(rec.evidenceId), key)
    const definition = blueprint.keyEvidence.find((evidence) => evidence.id === evidenceId)
    if (!definition) {
      warnings.push('旧档已发现证据「' + evidenceId + '」不在蓝图中，已忽略')
      continue
    }
    result = mergeDiscoveredEvidence(result, {
      evidenceId,
      title: firstNonEmpty(text(rec.title), definition.title),
      category: isEvidenceCategory(rec.category) ? rec.category : definition.category,
      factText: firstNonEmpty(text(rec.factText), text(rec.evidence), definition.evidence),
      discoveredAtTurnId: firstNonEmpty(text(rec.discoveredAtTurnId), 'legacy'),
      sources: stringList(rec.sources),
      isNew: rec.isNew === true,
    })
  }
  return result
}

function mapNotesFromRaw(value: unknown): FlavorNote[] {
  const notes: FlavorNote[] = []
  for (const item of list(value)) {
    const rec = asRecord(item)
    if (!rec) continue
    const noteText = firstNonEmpty(text(rec.text), text(rec.content))
    if (!noteText) continue
    notes.push({
      id: firstNonEmpty(text(rec.id), 'note-' + (notes.length + 1)),
      category: firstNonEmpty(text(rec.category), '观察'),
      text: noteText,
      turnId: firstNonEmpty(text(rec.turnId), 'legacy'),
      isNew: rec.isNew === true,
    })
  }
  return notes
}

function mapSuspicions(value: unknown): Suspicion[] {
  const result: Suspicion[] = []
  for (const item of list(value)) {
    const rec = asRecord(item)
    if (!rec) continue
    const suspicionText = text(rec.text)
    if (!suspicionText) continue
    const suspicion: Suspicion = {
      id: firstNonEmpty(text(rec.id), 'susp-' + (result.length + 1)),
      text: suspicionText,
      resolved: rec.resolved === true,
      isNew: rec.isNew === true,
    }
    if (rec.resolutionNote != null) suspicion.resolutionNote = text(rec.resolutionNote)
    result.push(suspicion)
  }
  return result
}

function mapLinks(value: unknown): EvidenceLink[] {
  const result: EvidenceLink[] = []
  for (const item of list(value)) {
    const rec = asRecord(item)
    if (!rec) continue
    const fromId = text(rec.fromId)
    const toId = text(rec.toId)
    if (!fromId || !toId) continue
    result.push({
      fromId,
      toId,
      relation: mapLegacyRelation(rec.relation),
      note: text(rec.note),
      isNew: rec.isNew === true,
    })
  }
  return result
}

function mapMindPalace(value: unknown): MindPalaceState {
  const rec = asRecord(value)
  const rawMode = rec?.mode
  const mode: MindPalaceState['mode'] =
    rawMode === 'guide' || rawMode === 'correct' || rawMode === 'complete' ? rawMode : null
  const history: MindPalaceHistoryEntry[] = list(rec?.history)
    .map((item) => asRecord(item))
    .filter((item): item is Rec => item !== null)
    .map((item) => ({
      hypothesis: text(item.hypothesis),
      mode: text(item.mode),
      feedback: text(item.feedback),
      turnId: text(item.turnId),
    }))
  return { mode, feedback: text(rec?.feedback), history }
}

function mapEnding(value: unknown, warnings: string[]): EndingInfo | null {
  const rec = asRecord(value)
  if (!rec) return null
  const outcome = normalizeOutcome(rec.outcome ?? rec.result)
  if (!outcome) warnings.push('旧档结局缺少可识别的 outcome，按 lose_insufficient 迁移')
  return {
    outcome: outcome ?? 'lose_insufficient',
    title: firstNonEmpty(text(rec.title), '案件结束'),
    summary: text(rec.summary),
    epilogueText: firstNonEmpty(text(rec.epilogueText), text(rec.epilogue)),
    missedEvidenceIds: stringList(rec.missedEvidenceIds),
    truthRevealedToPlayer: rec.truthRevealedToPlayer === true,
  }
}

interface BuildStateInput {
  rawState: Rec
  blueprint: CaseBlueprint
  difficulty: Difficulty | null
  warnings: string[]
}

function buildState(input: BuildStateInput): GameState {
  const { rawState, blueprint, difficulty, warnings } = input
  let phase = normalizePhase(rawState.phase, warnings)
  const maxRisk = blueprint.riskRules.maxRisk
  const legacyRisk = integer(rawState.risk, integer(rawState.negativeImpacts, 0))
  const risk = clampRisk(legacyRisk, maxRisk)

  const discoveredFromRaw = mapDiscoveredFromRaw(rawState.discoveredEvidence, blueprint, warnings)
  let discoveredEvidence = discoveredFromRaw
  const notes = mapNotesFromRaw(rawState.notes)
  const noteIds = new Set(notes.map((note) => note.id))

  for (const [index, item] of list(rawState.clues).entries()) {
    const rec = asRecord(item)
    if (!rec) continue
    const clueText = firstNonEmpty(text(rec.text), text(rec.evidence))
    if (!clueText) continue
    const evidenceId = text(rec.evidenceId)
    const definition = evidenceId ? blueprint.keyEvidence.find((evidence) => evidence.id === evidenceId) : undefined
    if (definition) {
      discoveredEvidence = mergeDiscoveredEvidence(discoveredEvidence, {
        evidenceId: definition.id,
        title: definition.title,
        category: definition.category,
        factText: clueText,
        discoveredAtTurnId: 'legacy',
        sources: ['旧档线索:' + firstNonEmpty(text(rec.category), '未分类')],
        isNew: rec.isNew === true,
      })
      continue
    }
    if (evidenceId) {
      warnings.push('线索「' + evidenceId + '」无法匹配蓝图证据，已转为笔记')
    }
    const noteId = firstNonEmpty(text(rec.id), 'note-' + (index + 1))
    if (noteIds.has(noteId)) continue
    noteIds.add(noteId)
    notes.push({
      id: noteId,
      category: firstNonEmpty(text(rec.category), '观察'),
      text: clueText,
      turnId: 'legacy',
      isNew: rec.isNew === true,
    })
  }

  for (const rawId of stringList(rawState.evidenceDiscovered)) {
    if (discoveredEvidence[rawId]) continue
    const definition = blueprint.keyEvidence.find((evidence) => evidence.id === rawId)
    if (!definition) {
      warnings.push('旧档证据快照 ID「' + rawId + '」不在蓝图中，已忽略')
      continue
    }
    discoveredEvidence = mergeDiscoveredEvidence(discoveredEvidence, {
      evidenceId: definition.id,
      title: definition.title,
      category: definition.category,
      factText: definition.evidence,
      discoveredAtTurnId: 'legacy',
      sources: ['旧档:证据快照'],
      isNew: false,
    })
  }

  let ending = mapEnding(rawState.ending, warnings)
  if (ending && phase !== 'ended') {
    warnings.push('旧档存在结局但 phase 不是 ended，已修正为 ended')
    phase = 'ended'
  }

  const options = list(rawState.options)
    .map((item) => text(item) || text(asRecord(item)?.text))
    .filter((item) => item.length > 0)

  const rawCurrent = firstNonEmpty(text(rawState.currentLocationId), text(rawState.sceneLocationId))
  const currentLocationId =
    blueprint.locations.some((location) => location.id === rawCurrent)
      ? rawCurrent
      : phase === 'playing' || phase === 'ended'
        ? blueprint.premise.initialLocationId
        : null
  const visited = stringList(rawState.visitedLocationIds).filter((id) =>
    blueprint.locations.some((location) => location.id === id),
  )
  if (currentLocationId && !visited.includes(currentLocationId)) visited.push(currentLocationId)

  return {
    phase,
    difficulty,
    sceneOptions: mapSceneOptions(rawState.sceneOptions, blueprint),
    caseBlueprint: blueprint,
    currentLocationId,
    sceneName: firstNonEmpty(text(rawState.sceneName), blueprint.premise.sceneName),
    sceneDesc: firstNonEmpty(text(rawState.sceneDesc), blueprint.premise.sceneDesc),
    risk,
    maxRisk,
    lastRiskReason: firstNonEmpty(text(rawState.lastRiskReason), text(rawState.lastWarning)) || null,
    npcStates: mapNpcStates(rawState.npcStates, blueprint, warnings),
    discoveredEvidence,
    notes,
    suspicions: mapSuspicions(rawState.suspicions),
    links: [...mapLinks(rawState.links), ...mapLinks(rawState.clueLinks)],
    options,
    mindPalace: mapMindPalace(rawState.mindPalace),
    lastText: text(rawState.lastText),
    lastAction: text(rawState.lastAction),
    turnCount: Math.max(0, integer(rawState.turnCount, 0)),
    ending,
    visitedLocationIds: visited,
  }
}

/* ------------------------------------------------------------------ */
/* 对外入口                                                            */
/* ------------------------------------------------------------------ */

export interface MigrationResult {
  blueprint: CaseBlueprint
  state: GameState
  warnings: string[]
  source: 'legacy-v3' | 'v4' | 'unknown'
}

function createEmptyBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-untitled',
    caseType: 'mystery',
    caseName: '未命名案件',
    uiTerminology: defaultUiTerminology('mystery'),
    premise: {
      sceneName: '未知场景',
      sceneDesc: '',
      openingHook: '',
      initialLocationId: 'loc-1',
    },
    worldTruth: { summary: '', coreMechanism: '', motiveOrRootCause: '', timeline: [] },
    locations: [{ id: 'loc-1', name: '未知场景', publicDesc: '', hiddenDetails: '', connectedIds: [] }],
    npcs: [],
    keyEvidence: [],
    riskRules: { maxRisk: 3, protectedActions: [], triggers: [] },
    verdictSpec: { target: '', coreConclusion: '', validProofPaths: [], minEvidenceFloor: 0 },
    tropeFingerprint: { settingTag: '', mechanismTag: '', twistTag: '' },
  }
}

function minimalResult(warnings: string[], source: MigrationResult['source']): MigrationResult {
  const blueprint = createEmptyBlueprint()
  const state = createInitialGameState(blueprint, null)
  state.phase = 'lobby'
  state.currentLocationId = null
  state.visitedLocationIds = []
  return { blueprint, state, warnings, source }
}

/**
 * 任意旧档 -> V4。永远返回可用结果，不抛整段错误。
 *
 * 支持形状：
 * - { state, caseTruth }
 * - { gameState, caseTruth }
 * - 直接一个旧 GameState（内含 caseTruth）
 * - { blueprint, state }（V4 形状也做一次规范化）
 */
export function migrateToV4(input: unknown): MigrationResult {
  const warnings: string[] = []
  try {
    const root = asRecord(input)
    if (!root) {
      warnings.push('输入不是对象，已返回最小可用案件')
      return minimalResult(warnings, 'unknown')
    }
    const stateSource = asRecord(root.state) ?? asRecord(root.gameState) ?? root
    const truthSource =
      asRecord(root.caseTruth) ?? asRecord(root.truth) ?? asRecord(stateSource.caseTruth) ?? {}
    const rawBlueprint = asRecord(root.blueprint)
    const source: MigrationResult['source'] = rawBlueprint
      ? 'v4'
      : Object.keys(truthSource).length > 0
        ? 'legacy-v3'
        : 'unknown'
    if (!rawBlueprint && Object.keys(truthSource).length === 0) {
      warnings.push('未找到 caseTruth / blueprint，按空案件迁移')
    }
    const difficulty = isDifficulty(stateSource.difficulty) ? stateSource.difficulty : null
    const blueprint = buildBlueprint({ rawBlueprint, truth: truthSource, state: stateSource, difficulty, warnings })
    const state = buildState({ rawState: stateSource, blueprint, difficulty, warnings })
    return { blueprint, state, warnings, source }
  } catch (error) {
    warnings.push('迁移过程异常，已返回最小可用案件：' + (error instanceof Error ? error.message : String(error)))
    return minimalResult(warnings, 'unknown')
  }
}

/** 只迁移状态（蓝图由调用方提供），用于读档时 blueprint 已冻结的场景。 */
export function migrateGameState(input: unknown, blueprint: CaseBlueprint): GameState {
  const warnings: string[] = []
  try {
    const root = asRecord(input)
    if (!root) return createInitialGameState(blueprint, null)
    const stateSource = asRecord(root.state) ?? asRecord(root.gameState) ?? root
    return buildState({
      rawState: stateSource,
      blueprint,
      difficulty: isDifficulty(stateSource.difficulty) ? stateSource.difficulty : null,
      warnings,
    })
  } catch {
    return createInitialGameState(blueprint, null)
  }
}
