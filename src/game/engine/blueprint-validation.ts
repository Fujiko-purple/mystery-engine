/**
 * CaseBlueprint 结构校验与规范化（纯函数）。
 *
 * 生成 AI 的 save_case_outline 必须先过这里：错误直接返回给模型重试，
 * 不在运行时静默修补世界事实。合法输入返回一份去空白、去重、ID 稳定的新蓝图。
 *
 * 依赖铁律：只依赖 domain 的纯类型与守卫，零 React / 零网络。
 */

import type {
  AccessPath,
  AccessSourceType,
  CaseBlueprint,
  CaseScale,
  CaseType,
  EvidenceCategory,
  KeyEvidence,
  Location,
  NpcDefinition,
  NpcInitialAttitude,
  PressureRule,
  Protagonist,
  Relationship,
  RiskRules,
  TimelineEvent,
  TropeFingerprint,
  UITerminology,
  VerdictProofPath,
  VerdictSpec,
  WorldTruth,
} from '../domain/blueprint'
import {
  PROTAGONIST_FIELDS,
  defaultUiTerminology,
  isAccessSourceType,
  isCaseScale,
  isCaseType,
  isEvidenceCategory,
} from '../domain/blueprint'

type Rec = Record<string, unknown>

export interface BlueprintValidationResult {
  ok: boolean
  blueprint: CaseBlueprint | null
  errors: string[]
  warnings: string[]
}

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asRecord(value: unknown): Rec {
  return isRecord(value) ? value : {}
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function stringList(value: unknown): string[] {
  return [...new Set(list(value).map((item) => text(item)).filter(Boolean))]
}

function integer(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

function bool(value: unknown): boolean {
  return value === true
}

function nonEmpty(value: unknown, field: string, errors: string[]): string {
  const out = text(value)
  if (!out) errors.push(field + ' 不能为空')
  return out
}

/** 玩家可见字段的剧透词扫描：只给 warning，不硬失败（语义判断仍交给审查 AI/玩家）。 */
function warnSpoilerField(field: string, value: unknown, warnings: string[]): void {
  const content = text(value)
  if (content && containsLikelySpoiler(content)) warnings.push(field + ' 可能剧透: ' + content)
}

/** 玩家身份：五个字段全部必填；只对剧透词给 warning，语义交给审查 AI。 */
function normalizeProtagonist(value: unknown, errors: string[], warnings: string[]): Protagonist {
  const raw = asRecord(value)
  const protagonist: Protagonist = {
    role: nonEmpty(raw.role, 'premise.protagonist.role', errors),
    connection: nonEmpty(raw.connection, 'premise.protagonist.connection', errors),
    stake: nonEmpty(raw.stake, 'premise.protagonist.stake', errors),
    access: nonEmpty(raw.access, 'premise.protagonist.access', errors),
    limits: nonEmpty(raw.limits, 'premise.protagonist.limits', errors),
  }
  for (const field of PROTAGONIST_FIELDS) {
    warnSpoilerField('premise.protagonist.' + field, protagonist[field], warnings)
  }
  return protagonist
}

function normalizeUiTerminology(value: unknown, caseType: CaseType): UITerminology {
  const raw = asRecord(value)
  const fallback = defaultUiTerminology(caseType)
  return {
    actionLabel: text(raw.actionLabel) || fallback.actionLabel,
    targetLabel: text(raw.targetLabel) || fallback.targetLabel,
    conclusionLabel: text(raw.conclusionLabel) || fallback.conclusionLabel,
  }
}

function normalizeTimeline(value: unknown, errors: string[]): TimelineEvent[] {
  const out: TimelineEvent[] = []
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const time = text(raw.time)
    const event = text(raw.event)
    if (!time || !event) {
      errors.push('worldTruth.timeline[' + index + '] 需要 time 与 event')
      continue
    }
    out.push({ time, event, actors: stringList(raw.actors) })
  }
  return out
}

function normalizeWorldTruth(value: unknown, errors: string[]): WorldTruth {
  const raw = asRecord(value)
  return {
    summary: nonEmpty(raw.summary, 'worldTruth.summary', errors),
    coreMechanism: nonEmpty(raw.coreMechanism, 'worldTruth.coreMechanism', errors),
    motiveOrRootCause: nonEmpty(raw.motiveOrRootCause, 'worldTruth.motiveOrRootCause', errors),
    timeline: normalizeTimeline(raw.timeline, errors),
  }
}

function normalizeLocations(value: unknown, errors: string[]): Location[] {
  const out: Location[] = []
  const ids = new Set<string>()
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const id = text(raw.id)
    const name = text(raw.name)
    if (!id) errors.push('locations[' + index + '].id 不能为空')
    if (!name) errors.push('locations[' + index + '].name 不能为空')
    if (id && ids.has(id)) errors.push('地点 ID 重复: ' + id)
    if (id) ids.add(id)
    out.push({
      id,
      name,
      publicDesc: text(raw.publicDesc),
      hiddenDetails: text(raw.hiddenDetails),
      connectedIds: stringList(raw.connectedIds),
    })
  }
  if (out.length === 0) errors.push('locations 至少需要一个地点')
  for (const location of out) {
    for (const connected of location.connectedIds) {
      if (!ids.has(connected)) errors.push('地点 ' + location.id + ' 的 connectedIds 指向不存在的地点: ' + connected)
      if (connected === location.id) errors.push('地点 ' + location.id + ' 不能连接自身')
    }
  }
  return out
}

function normalizePersonality(value: unknown, field: string, errors: string[]): NpcDefinition['personality'] {
  const raw = asRecord(value)
  const traits = stringList(raw.traits)
  if (traits.length === 0) errors.push(field + '.traits 至少一个关键词')
  if (traits.length > 6) errors.push(field + '.traits 最多 6 个关键词')
  return {
    traits,
    speechStyle: nonEmpty(raw.speechStyle, field + '.speechStyle', errors),
    valuesAndFears: nonEmpty(raw.valuesAndFears, field + '.valuesAndFears', errors),
  }
}

function normalizePressureRule(value: unknown, field: string, errors: string[]): PressureRule {
  const raw = asRecord(value)
  return {
    calm: nonEmpty(raw.calm, field + '.calm', errors),
    pressed: nonEmpty(raw.pressed, field + '.pressed', errors),
    exposed: nonEmpty(raw.exposed, field + '.exposed', errors),
    wronglyAccused: nonEmpty(raw.wronglyAccused, field + '.wronglyAccused', errors),
  }
}

function normalizeNpcs(value: unknown, locations: Location[], errors: string[]): NpcDefinition[] {
  const out: NpcDefinition[] = []
  const ids = new Set<string>()
  const locationIds = new Set(locations.map((item) => item.id))
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const field = 'npcs[' + index + ']'
    const id = text(raw.id)
    const name = text(raw.name)
    if (!id) errors.push(field + '.id 不能为空')
    if (!name) errors.push(field + '.name 不能为空')
    if (id && ids.has(id)) errors.push('NPC ID 重复: ' + id)
    if (id) ids.add(id)
    const initialLocationId = text(raw.initialLocationId)
    if (!locationIds.has(initialLocationId)) errors.push(field + '.initialLocationId 指向不存在的地点: ' + initialLocationId)
    const initialAttitude = text(raw.initialAttitude)
    if (initialAttitude !== 'cooperative' && initialAttitude !== 'guarded') errors.push(field + '.initialAttitude 只能是 cooperative/guarded')
    out.push({
      id,
      name,
      publicIdentity: nonEmpty(raw.publicIdentity, field + '.publicIdentity', errors),
      initialLocationId,
      personality: normalizePersonality(raw.personality, field + '.personality', errors),
      secret: text(raw.secret),
      knowledgeScope: nonEmpty(raw.knowledgeScope, field + '.knowledgeScope', errors),
      initialAttitude: (initialAttitude === 'guarded' ? 'guarded' : 'cooperative') as NpcInitialAttitude,
      pressureRule: normalizePressureRule(raw.pressureRule, field + '.pressureRule', errors),
      relationships: [],
    })
  }
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const id = text(raw.id)
    const rels: Relationship[] = []
    for (const [ri, rel] of list(raw.relationships).entries()) {
      const r = asRecord(rel)
      const targetNpcId = text(r.targetNpcId)
      if (!ids.has(targetNpcId)) {
        errors.push('npcs[' + index + '].relationships[' + ri + '] 指向不存在的 NPC: ' + targetNpcId)
        continue
      }
      if (targetNpcId === id) errors.push('npcs[' + index + '] 不能与自己建立关系')
      rels.push({ targetNpcId, relation: text(r.relation), attitudeNote: text(r.attitudeNote) })
    }
    const npc = out.find((item) => item.id === id)
    if (npc) npc.relationships = rels
  }
  return out
}

function normalizeAccessPaths(value: unknown, evidenceId: string, locationIds: Set<string>, npcIds: Set<string>, errors: string[]): AccessPath[] {
  const out: AccessPath[] = []
  const ids = new Set<string>()
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const field = 'keyEvidence[' + evidenceId + '].accessPaths[' + index + ']'
    const sourceType = text(raw.sourceType)
    if (!isAccessSourceType(sourceType)) {
      errors.push(field + '.sourceType 非法: ' + sourceType)
      continue
    }
    const sourceId = text(raw.sourceId)
    if (sourceType === 'location' && !locationIds.has(sourceId)) errors.push(field + '.sourceId 指向不存在的地点: ' + sourceId)
    if (sourceType === 'npc' && !npcIds.has(sourceId)) errors.push(field + '.sourceId 指向不存在的 NPC: ' + sourceId)
    // document 的 sourceId 指「这份文档放在哪个地点」：不校验就等于允许「瞬移文档」。
    if (sourceType === 'document' && !locationIds.has(sourceId)) errors.push(field + '.sourceId 指向不存在的地点: ' + sourceId)
    if (!sourceId) errors.push(field + '.sourceId 不能为空')
    const conditionText = text(raw.conditionText)
    if (!conditionText) errors.push(field + '.conditionText 不能为空')
    const id = text(raw.id) || 'ap-' + evidenceId + '-' + (index + 1)
    if (ids.has(id)) errors.push(field + '.id 重复: ' + id)
    ids.add(id)
    const requiredLocationId = text(raw.requiredLocationId)
    if (requiredLocationId && !locationIds.has(requiredLocationId)) {
      errors.push(field + '.requiredLocationId 指向不存在的地点: ' + requiredLocationId)
    }
    const requiredNpcId = text(raw.requiredNpcId)
    if (requiredNpcId && !npcIds.has(requiredNpcId)) {
      errors.push(field + '.requiredNpcId 指向不存在的 NPC: ' + requiredNpcId)
    }
    const requiredEvidenceIds = stringList(raw.requiredEvidenceIds)
    const allowProxy = bool(raw.allowProxy)
    // 硬 gate：物理地点证据 / 文档必须写 requiredLocationId；当面 NPC / 对峙证据必须写 requiredNpcId。
    // document 与 location 同等对待：文档只有在某个地点被翻到才算拿到，不允许「凭空在案卷里查到」。
    // 不自动补齐，避免程序替 AI 编世界事实；不满足就退回重提交。
    if ((sourceType === 'location' || sourceType === 'document') && !requiredLocationId && !allowProxy) {
      errors.push(field + '.requiredLocationId 不能为空：' + sourceType + ' 路径必须指向具体地点，或显式 allowProxy: true')
    }
    if ((sourceType === 'npc' || sourceType === 'confront') && !requiredNpcId && !allowProxy) {
      errors.push(field + '.requiredNpcId 不能为空：npc/confront 路径必须指向在场 NPC，或显式 allowProxy: true')
    }
    const path: AccessPath = {
      id,
      sourceType: sourceType as AccessSourceType,
      sourceId,
      conditionText,
      ...(requiredLocationId ? { requiredLocationId } : {}),
      ...(requiredNpcId ? { requiredNpcId } : {}),
      ...(requiredEvidenceIds.length > 0 ? { requiredEvidenceIds } : {}),
      ...(allowProxy ? { allowProxy: true } : {}),
    }
    out.push(path)
  }
  if (out.length === 0) errors.push('keyEvidence[' + evidenceId + '] 至少需要一条 accessPath')
  return out
}

function normalizeEvidence(value: unknown, locationIds: Set<string>, npcIds: Set<string>, errors: string[], warnings: string[]): KeyEvidence[] {
  const out: KeyEvidence[] = []
  const ids = new Set<string>()
  for (const [index, item] of list(value).entries()) {
    const raw = asRecord(item)
    const field = 'keyEvidence[' + index + ']'
    const id = text(raw.id) || 'ev-' + (index + 1)
    if (ids.has(id)) errors.push('证据 ID 重复: ' + id)
    ids.add(id)
    const category = text(raw.category)
    if (!isEvidenceCategory(category)) errors.push(field + '.category 非法: ' + category)
    const title = nonEmpty(raw.title, field + '.title', errors)
    warnSpoilerField(field + '.title', title, warnings)
    const evidence = nonEmpty(raw.evidence, field + '.evidence', errors)
    const pointsTo = nonEmpty(raw.pointsTo, field + '.pointsTo', errors)
    const debunkedByIds = stringList(raw.debunkedByIds)
    if (debunkedByIds.some((target) => target === id)) errors.push(field + '.debunkedByIds 不能引用自身')
    out.push({
      id,
      title,
      category: (isEvidenceCategory(category) ? category : '物证') as EvidenceCategory,
      evidence,
      pointsTo,
      isRedHerring: bool(raw.isRedHerring),
      ...(debunkedByIds.length ? { debunkedByIds } : {}),
      accessPaths: normalizeAccessPaths(raw.accessPaths, id, locationIds, npcIds, errors),
    })
  }
  if (out.length === 0) errors.push('keyEvidence 至少需要一条核心证据')
  for (const item of out) {
    for (const target of item.debunkedByIds ?? []) {
      if (!ids.has(target)) errors.push('证据 ' + item.id + ' 的 debunkedByIds 指向不存在的证据: ' + target)
    }
    for (const path of item.accessPaths) {
      for (const requiredId of path.requiredEvidenceIds ?? []) {
        if (!ids.has(requiredId)) {
          errors.push('证据 ' + item.id + ' 的 accessPath ' + path.id + ' 引用不存在的前置证据: ' + requiredId)
        }
      }
    }
  }
  return out
}

function normalizeRiskRules(value: unknown, errors: string[]): RiskRules {
  const raw = asRecord(value)
  const maxRisk = integer(raw.maxRisk, 3)
  if (maxRisk < 1 || maxRisk > 10) errors.push('riskRules.maxRisk 必须在 1-10 之间')
  return {
    maxRisk,
    protectedActions: stringList(raw.protectedActions),
    triggers: stringList(raw.triggers),
  }
}

function normalizeVerdictSpec(value: unknown, evidenceIds: Set<string>, errors: string[], warnings: string[]): VerdictSpec {
  const raw = asRecord(value)
  const paths: VerdictProofPath[] = []
  for (const [index, item] of list(raw.validProofPaths).entries()) {
    const p = asRecord(item)
    const required = stringList(p.requiredEvidenceIds)
    for (const id of required) {
      if (!evidenceIds.has(id)) errors.push('verdictSpec.validProofPaths[' + index + '] 引用不存在的证据: ' + id)
    }
    if (!text(p.description)) errors.push('verdictSpec.validProofPaths[' + index + '].description 不能为空')
    if (required.length === 0) warnings.push('verdictSpec.validProofPaths[' + index + '] 没有必需证据（仅适用于明确允许零证据的案件）')
    paths.push({ description: text(p.description), requiredEvidenceIds: required })
  }
  if (paths.length === 0) errors.push('verdictSpec.validProofPaths 至少一条合法证明路径')
  const minEvidenceFloor = integer(raw.minEvidenceFloor, 1)
  if (minEvidenceFloor < 1) errors.push('verdictSpec.minEvidenceFloor 必须 >= 1（不允许空手盲猜通过）')
  const minPathLength = paths.length ? Math.min(...paths.map((p) => p.requiredEvidenceIds.length)) : 0
  if (minEvidenceFloor > minPathLength) errors.push('verdictSpec.minEvidenceFloor 高于最短合法路径的证据数，案件不可解')
  return {
    target: nonEmpty(raw.target, 'verdictSpec.target', errors),
    coreConclusion: nonEmpty(raw.coreConclusion, 'verdictSpec.coreConclusion', errors),
    validProofPaths: paths,
    minEvidenceFloor,
  }
}

function normalizeTrope(value: unknown): TropeFingerprint {
  const raw = asRecord(value)
  return { settingTag: text(raw.settingTag), mechanismTag: text(raw.mechanismTag), twistTag: text(raw.twistTag) }
}

/*
 * 可解性检查（确定性图检查，不做语义判断，也不自动补齐世界事实）：
 * 失败就是硬错误，交回生成 / 修正模型重新提交（truth_generate / truth_revise 的格式修复流程）。
 */

/** 地点图：从初始地点沿 connectedIds 必须能走到每个地点；单向连接只告警（走过去就回不来）。 */
function checkLocationReachability(initialLocationId: string, locations: Location[], errors: string[], warnings: string[]): void {
  const byId = new Map<string, Location>()
  for (const location of locations) if (location.id && !byId.has(location.id)) byId.set(location.id, location)
  for (const location of byId.values()) {
    for (const next of location.connectedIds) {
      const target = byId.get(next)
      if (target && next !== location.id && !target.connectedIds.includes(location.id)) {
        warnings.push('地点连接是单向的：' + location.id + ' → ' + next + '（' + next + ' 的 connectedIds 里没有 ' + location.id + '，玩家走过去后不能直接走回来）')
      }
    }
  }
  if (!byId.has(initialLocationId)) return // 初始地点不存在已单独报错
  const reached = new Set<string>([initialLocationId])
  const queue: string[] = [initialLocationId]
  while (queue.length > 0) {
    const current = byId.get(queue.shift() as string)
    for (const next of current?.connectedIds ?? []) {
      if (byId.has(next) && !reached.has(next)) {
        reached.add(next)
        queue.push(next)
      }
    }
  }
  const unreachable = [...byId.keys()].filter((id) => !reached.has(id))
  if (unreachable.length > 0) {
    errors.push('从初始地点 ' + initialLocationId + ' 沿 connectedIds 走不到这些地点：' + unreachable.join(', ') + '（补上连接，或删掉用不到的地点）')
  }
}

/**
 * 按 accessPaths.requiredEvidenceIds 求「存在某种解锁顺序能拿到」的证据集合（不动点）。
 * 一条证据只要有任意一条路径的前置证据全部已可得，它就可得；前置互相依赖成环的证据永远进不了集合。
 * 地点 / NPC 门槛不在这里判断：地点可达性另有检查，NPC 是否在场是运行时的事。
 */
function obtainableEvidenceIds(keyEvidence: KeyEvidence[]): Set<string> {
  const obtainable = new Set<string>()
  let changed = true
  while (changed) {
    changed = false
    for (const item of keyEvidence) {
      if (obtainable.has(item.id)) continue
      const open = item.accessPaths.length === 0 ||
        item.accessPaths.some((path) => (path.requiredEvidenceIds ?? []).every((id) => obtainable.has(id)))
      if (open) {
        obtainable.add(item.id)
        changed = true
      }
    }
  }
  return obtainable
}

function checkSolvability(
  initialLocationId: string,
  locations: Location[],
  keyEvidence: KeyEvidence[],
  verdictSpec: VerdictSpec,
  errors: string[],
  warnings: string[],
): void {
  checkLocationReachability(initialLocationId, locations, errors, warnings)
  const evidenceById = new Map(keyEvidence.map((item) => [item.id, item]))
  const obtainable = obtainableEvidenceIds(keyEvidence)
  const locked = keyEvidence.filter((item) => !obtainable.has(item.id)).map((item) => item.id)
  if (locked.length > 0) {
    errors.push('这些证据的前置证据 requiredEvidenceIds 互相依赖成环（或依赖了拿不到的证据），按任何顺序都解锁不了：' + locked.join(', '))
  }
  for (const [index, path] of verdictSpec.validProofPaths.entries()) {
    const field = 'verdictSpec.validProofPaths[' + index + ']'
    const redHerrings = path.requiredEvidenceIds.filter((id) => evidenceById.get(id)?.isRedHerring === true)
    if (redHerrings.length > 0) {
      errors.push(field + ' 含误导证据（isRedHerring: true）：' + redHerrings.join(', ') +
        '；程序判胜只认核心证据，含误导证据的路径永远判「证据不足」。把它移出路径（误导的证伪用 debunkedByIds 表达），或改成非误导证据')
    }
    const unreachable = path.requiredEvidenceIds.filter((id) => evidenceById.has(id) && !obtainable.has(id))
    if (unreachable.length > 0) {
      errors.push(field + ' 需要的证据按任何解锁顺序都拿不到：' + unreachable.join(', '))
    }
  }
}

/**
 * 校验并规范化一份 CaseBlueprint。
 * 错误是硬失败（应回给生成 AI 重试）；warnings 不阻塞，但会进入审查/运行记录。
 */
export function validateCaseBlueprint(input: unknown): BlueprintValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  if (!isRecord(input)) {
    return { ok: false, blueprint: null, errors: ['蓝图不是对象'], warnings }
  }
  const raw = input
  const caseType = text(raw.caseType)
  if (!isCaseType(caseType)) errors.push('caseType 只能是 murder/mystery/daily')
  const caseName = nonEmpty(raw.caseName, 'caseName', errors)
  warnSpoilerField('caseName', caseName, warnings)
  const rawPremise = asRecord(raw.premise)
  warnSpoilerField('premise.sceneName', rawPremise.sceneName, warnings)
  warnSpoilerField('premise.sceneDesc', rawPremise.sceneDesc, warnings)
  warnSpoilerField('premise.openingHook', rawPremise.openingHook, warnings)
  const protagonist = normalizeProtagonist(rawPremise.protagonist, errors, warnings)
  const locations = normalizeLocations(raw.locations, errors)
  for (const [index, location] of locations.entries()) {
    warnSpoilerField('locations[' + index + '].name', location.name, warnings)
    warnSpoilerField('locations[' + index + '].publicDesc', location.publicDesc, warnings)
  }
  const locationIds = new Set(locations.map((item) => item.id))
  if (!locationIds.size) locationIds.add('loc-1')
  const initialLocationId = text(rawPremise.initialLocationId)
  if (!locationIds.has(initialLocationId)) errors.push('premise.initialLocationId 指向不存在的地点: ' + initialLocationId)
  const npcs = normalizeNpcs(raw.npcs, locations, errors)
  for (const [index, npc] of npcs.entries()) {
    warnSpoilerField('npcs[' + index + '].name', npc.name, warnings)
    warnSpoilerField('npcs[' + index + '].publicIdentity', npc.publicIdentity, warnings)
  }
  const npcIds = new Set(npcs.map((item) => item.id))
  const keyEvidence = normalizeEvidence(raw.keyEvidence, locationIds, npcIds, errors, warnings)
  const evidenceIds = new Set(keyEvidence.map((item) => item.id))
  const verdictSpec = normalizeVerdictSpec(raw.verdictSpec, evidenceIds, errors, warnings)
  checkSolvability(initialLocationId, locations, keyEvidence, verdictSpec, errors, warnings)
  const riskRules = normalizeRiskRules(raw.riskRules, errors)
  const scaleRaw = text(raw.scale)
  const scale: CaseScale | undefined = isCaseScale(scaleRaw) ? scaleRaw : undefined

  const blueprint: CaseBlueprint = {
    caseId: text(raw.caseId) || 'case-' + (caseName || 'untitled').replace(/\s+/g, '-').slice(0, 40),
    caseType: (isCaseType(caseType) ? caseType : 'mystery') as CaseType,
    caseName,
    ...(scale ? { scale } : {}),
    uiTerminology: normalizeUiTerminology(raw.uiTerminology, (isCaseType(caseType) ? caseType : 'mystery') as CaseType),
    premise: {
      sceneName: nonEmpty(rawPremise.sceneName, 'premise.sceneName', errors),
      sceneDesc: nonEmpty(rawPremise.sceneDesc, 'premise.sceneDesc', errors),
      openingHook: text(rawPremise.openingHook),
      initialLocationId,
      protagonist,
      ...(text(rawPremise.caseName) ? { caseName: text(rawPremise.caseName) } : {}),
    },
    worldTruth: normalizeWorldTruth(raw.worldTruth, errors),
    locations,
    npcs,
    keyEvidence,
    riskRules,
    verdictSpec,
    tropeFingerprint: normalizeTrope(raw.tropeFingerprint),
  }
  return { ok: errors.length === 0, blueprint, errors, warnings }
}

/** 判断一段玩家可见文本是否包含明显剧透词（审查提示用，不做运行时拦截）。 */
export function containsLikelySpoiler(value: unknown): boolean {
  const content = text(value)
  return /凶手|真凶|死者就是|作案手法|毒杀|伪造现场|密室手法/.test(content)
}
