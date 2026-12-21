/**
 * State-Sync 兜底修复（纯逻辑，不直接调网络）。
 *
 * 职责：
 * 1. 审计已生成 body 与 submit_turn 结构化字段，找出漏填；
 * 2. 构造一次极小上下文的补丁请求（不重写正文、不重抽叙事）；
 * 3. 解析并过滤补丁，未知 evidence/npc ID 丢弃，riskDelta 限制在 [0, +1]（Risk 不可降）。
 *
 * 本文件不依赖尚未完成的领域类型，输入/输出都是本模块自包含的轻量结构。
 */

export type StateSyncIssueCode =
  | 'empty_body'
  | 'missing_submit_turn'
  | 'missing_unlocked_evidence'
  | 'missing_npc_delta'
  | 'missing_risk_delta'
  | 'missing_scene_location'

export interface StateSyncAuditIssue {
  code: StateSyncIssueCode
  severity: 'error' | 'warning'
  message: string
  /** 正文中命中的证据 ID（仅 evidence 相关问题）。 */
  evidenceId?: string
  /** 正文中命中的 NPC ID（仅 npc 相关问题）。 */
  npcId?: string
  /** 正文中命中的原始文本（标题/别名/规则词）。 */
  matchedText?: string
}

export interface StateSyncAccessPath {
  sourceType: string
  sourceId: string
  conditionText: string
  requiredLocationId?: string
  requiredNpcId?: string
  requiredEvidenceIds?: string[]
  allowProxy?: boolean
}

export interface StateSyncEvidenceCandidate {
  id: string
  title: string
  evidence?: string
  aliases?: string[]
  /** 兼容单数写法。 */
  alias?: string | string[]
  /** 设计期门禁：用于判断玩家本轮是否真的触发了对应行动。 */
  accessPaths?: StateSyncAccessPath[]
}

export interface StateSyncNpcCandidate {
  id: string
  name: string
  attitude?: string
  locationId?: string
  fled?: boolean
}

export interface StateSyncLocationCandidate {
  id: string
  name: string
  connectedIds?: string[]
}

export interface StateSyncRiskRule {
  id?: string
  text: string
  /** 可选显式命中词；缺省时用 text 与通用危险行为词。 */
  keywords?: string[]
}

export interface StateSyncNpcDelta {
  npcId: string
  attitude?: 'cooperative' | 'guarded' | 'hostile' | 'fled'
  locationId?: string
  reason?: string
}

export interface StateSyncRiskDelta {
  /** 已夹到 [0, +1]。 */
  delta: number
  reason: string
}

export interface StateSyncInput {
  body: string
  /** 状态补全提示词；由 controller 从内容文件读取，缺省时用内置兜底。 */
  systemPrompt?: string
  /** 玩家本轮真实输入；用于区分「玩家动手」和「NPC/旁白描述」。 */
  playerInput?: string
  /** 保护区动作：这些行为不得补 risk。 */
  protectedActions?: string[]
  /** 本轮是否真的收到 submit_turn；缺省时按 submitTurn 是否存在推断。 */
  hasSubmitTurn?: boolean
  submitTurn?: { body?: string } | null
  unlockedEvidenceIds?: string[]
  npcDeltas?: StateSyncNpcDelta[]
  riskDelta?: StateSyncRiskDelta | null
  /** 主模型本轮已提交的目标地点；缺省/空串表示没填。用于发现「正文已移动但漏填」。 */
  sceneLocationId?: string | null
  /** 未解锁/候选核心证据。 */
  availableEvidence?: StateSyncEvidenceCandidate[]
  npcs?: StateSyncNpcCandidate[]
  riskRules?: StateSyncRiskRule[]
  discoveredEvidenceIds?: string[]
  currentLocationId?: string | null
  locations?: StateSyncLocationCandidate[]
}

export interface StateSyncMessage {
  role: 'system' | 'user'
  content: string
}

export interface StateSyncAllowed {
  evidenceIds: readonly string[]
  npcIds: readonly string[]
  /** 可选：若提供，sceneLocationId 只允许这些地点。 */
  locationIds?: readonly string[]
}

export interface StateSyncPatch {
  unlockedEvidenceIds: string[]
  options: string[]
  npcDeltas: StateSyncNpcDelta[]
  riskDelta: StateSyncRiskDelta | null
  /** 正文明确移动时补目标地点；reducer 仍校验存在且直连。 */
  sceneLocationId?: string
}

const NPC_ATTITUDES: ReadonlyArray<StateSyncNpcDelta['attitude']> = ['cooperative', 'guarded', 'hostile', 'fled']

const ATTITUDE_CUES = /态度|敌意|敌视|警惕|戒备|信任|翻脸|缓和|生气|愤怒|害怕|恐惧|感激|感谢|拒绝|冷淡|冷漠|翻脸|甩门|离开|跑掉|hostility|trust|attitude|angry|afraid|refuse/i

const DANGER_CUES = /威胁|恐吓|殴打|攻击|动手|推倒|砸|破坏|毁坏|纵火|放火|持刀|拔刀|撬锁|强行闯入|闯入|抢夺|掐住|勒住|开枪|打碎|砸碎|踹门/i

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function uniqueStrings(values: Iterable<string>): string[] {
  return [...new Set([...values].map((v) => v.trim()).filter(Boolean))]
}

function evidenceAliases(item: StateSyncEvidenceCandidate): string[] {
  const aliases: string[] = []
  if (Array.isArray(item.aliases)) aliases.push(...item.aliases)
  if (Array.isArray(item.alias)) aliases.push(...item.alias)
  else if (typeof item.alias === 'string') aliases.push(item.alias)
  return uniqueStrings(aliases)
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[\s\u3000,，。;；:：!！?？'"“”‘’、()（）\[\]【】<>《》\-—_/\\]/g, '')
}

function hasSubmit(input: StateSyncInput): boolean {
  if (typeof input.hasSubmitTurn === 'boolean') return input.hasSubmitTurn
  return !!input.submitTurn
}

function evidenceAlreadyKnown(input: StateSyncInput): Set<string> {
  return new Set([
    ...(input.discoveredEvidenceIds ?? []),
    ...(input.unlockedEvidenceIds ?? []),
  ])
}

/** 审计正文与提交字段，返回结构化问题列表（不修改任何入参）。 */
export function auditTurnSubmission(input: StateSyncInput): StateSyncAuditIssue[] {
  const issues: StateSyncAuditIssue[] = []
  const body = asString(input.body)
  const trimmedBody = body.trim()

  if (!trimmedBody) {
    issues.push({ code: 'empty_body', severity: 'error', message: '正文为空，无法进入 State-Sync 补全' })
  }

  if (!hasSubmit(input)) {
    issues.push({ code: 'missing_submit_turn', severity: 'warning', message: '本轮没有 submit_turn，需要用 State-Sync 补全结构化字段' })
  }

  if (trimmedBody) {
    const known = evidenceAlreadyKnown(input)
    const normalizedBody = normalizeForMatch(body)
    for (const evidence of input.availableEvidence ?? []) {
      if (!evidence.id || known.has(evidence.id)) continue
      const terms = uniqueStrings([evidence.title, ...evidenceAliases(evidence)])
      const hit = terms.find((term) => {
        const normalized = normalizeForMatch(term)
        return normalized.length >= 2 && normalizedBody.includes(normalized)
      })
      if (hit) {
        issues.push({
          code: 'missing_unlocked_evidence',
          severity: 'warning',
          message: `正文提到未解锁证据「${evidence.title || evidence.id}」，但 unlockedEvidenceIds 未包含 ${evidence.id}`,
          evidenceId: evidence.id,
          matchedText: hit,
        })
      }
    }

    const npcDeltas = input.npcDeltas ?? []
    if (npcDeltas.length === 0 && ATTITUDE_CUES.test(body)) {
      for (const npc of input.npcs ?? []) {
        const name = asString(npc.name).trim()
        if (!npc.id || !name || !body.includes(name)) continue
        issues.push({
          code: 'missing_npc_delta',
          severity: 'warning',
          message: `正文出现「${name}」的明确态度变化，但 npcDeltas 为空`,
          npcId: npc.id,
          matchedText: name,
        })
      }
    }

    // 主模型已调用 submit_turn 但漏了 sceneLocationId：玩家明确说要去相邻地点时，
    // 交给 State-Sync 结合正文决定是否补目标地点，避免「正文/transcript 已走过去，状态还留在原地」。
    const submittedLocation = asString(input.sceneLocationId).trim()
    if (hasSubmit(input) && !submittedLocation && input.currentLocationId) {
      const current = (input.locations ?? []).find((location) => location.id === input.currentLocationId)
      const normalizedInput = normalizeForMatch(asString(input.playerInput))
      const MOVEMENT_CUE = /去|到|往|回|进|入|来|过|走向|跑向|赶往|冲向|离开/
      if (current && MOVEMENT_CUE.test(normalizedInput)) {
        const target = (current.connectedIds ?? [])
          .map((id) => (input.locations ?? []).find((location) => location.id === id))
          .find((location) => {
            if (!location) return false
            const name = normalizeForMatch(location.name)
            return name.length >= 2 && normalizedInput.includes(name)
          })
        if (target) {
          issues.push({
            code: 'missing_scene_location',
            severity: 'warning',
            message: `玩家明确前往相邻地点「${target.name}」，但 submit_turn 缺 sceneLocationId`,
            matchedText: target.name,
          })
        }
      }
    }

    if (!input.riskDelta) {
      const ruleHit = (input.riskRules ?? [])
        .flatMap((rule) => [rule.text, ...(rule.keywords ?? [])])
        .map((text) => asString(text).trim())
        .find((text) => text.length > 0 && body.includes(text))
      const dangerHit = DANGER_CUES.exec(body)?.[0]
      const matchedText = ruleHit || dangerHit
      if (matchedText) {
        issues.push({
          code: 'missing_risk_delta',
          severity: 'warning',
          message: `正文出现明确危险行为「${matchedText}」，但 riskDelta 缺失`,
          matchedText,
        })
      }
    }
  }

  return issues
}

/** 只构造 State-Sync 所需的最小上下文；不包含历史正文、旧 options、完整蓝图或判据。 */
export function buildStateSyncMessages(input: StateSyncInput): StateSyncMessage[] {
  const known = evidenceAlreadyKnown(input)
  const undiscoveredEvidence = (input.availableEvidence ?? [])
    .filter((item) => item.id && !known.has(item.id))
    .map((item) => {
      const aliases = evidenceAliases(item)
      return {
        id: item.id,
        title: item.title,
        evidence: item.evidence ?? '',
        // 只保留一个别名口径（aliases）：以前同时发 alias + aliases，同一份内容在 prompt 里出现两遍。
        aliases,
        accessPaths: (item.accessPaths ?? []).map((path) => ({
          sourceType: path.sourceType,
          sourceId: path.sourceId,
          conditionText: path.conditionText,
          ...(path.requiredLocationId ? { requiredLocationId: path.requiredLocationId } : {}),
          ...(path.requiredNpcId ? { requiredNpcId: path.requiredNpcId } : {}),
          ...(path.requiredEvidenceIds?.length ? { requiredEvidenceIds: [...path.requiredEvidenceIds] } : {}),
          ...(path.allowProxy ? { allowProxy: true } : {}),
        })),
      }
    })
  const payload = {
    playerInput: asString(input.playerInput),
    body: asString(input.body),
    currentLocationId: input.currentLocationId ?? null,
    locations: (input.locations ?? []).map((location) => ({
      id: location.id,
      name: location.name,
      connectedIds: [...(location.connectedIds ?? [])],
    })),
    undiscoveredEvidence,
    npcs: (input.npcs ?? []).map((npc) => ({
      id: npc.id,
      name: npc.name,
      attitude: npc.attitude ?? null,
      locationId: npc.locationId ?? null,
      fled: npc.fled === true,
    })),
    protectedActions: [...(input.protectedActions ?? [])],
    // 口径与蓝图一致：riskRules.triggers 就是踩线条目，不再单独叫 riskRules（那是蓝图里的整个对象）。
    triggers: (input.riskRules ?? []).map((rule) => rule.text).filter(Boolean),
    discoveredEvidenceIds: uniqueStrings(input.discoveredEvidenceIds ?? []),
  }
  const system = input.systemPrompt?.trim() || [
    '你是状态同步补丁提取器。',
    '只根据玩家本轮原文（playerInput）和给定候选资料，补全结构化字段；body 只是 AI 已写出的叙事，不能单独作为解锁证据/加 risk 的依据。',
    '证据只有在 playerInput 明确做出该 accessPath.conditionText 的行动、且地点/NPC/前置 gate 满足时才可补；仅在 body 里提到标题、相似词或戏剧性描写，不得解锁。',
    'riskDelta 只有 playerInput 本身明确触发 riskRules，且不属于 protectedActions 时才可补；NPC 自己动手、旁白描写危险、玩家只是被卷入，一律不得给玩家加 risk。',
    '绝不改写、续写或评价正文；绝不发明候选资料之外的证据/NPC/地点。',
    '玩家可见字段（options、riskDelta.reason、npcDeltas.reason 等）不得写作案人、手法、动机、secret 或未解锁证据的结论；riskDelta.reason 只描述玩家本轮做了什么，不解释背后真相。',
    '只输出一个 JSON 对象，不要 Markdown 代码块或解释。',
    '允许字段：unlockedEvidenceIds（字符串数组）、options（1-4 条纯文本数组）、npcDeltas（{npcId,attitude?,locationId?,reason?} 数组）、riskDelta（{delta,reason}，delta 只能是 0/1；Risk 不可降）、sceneLocationId（仅当正文明确移动到某个候选地点时填目标地点 ID；不要瞬移）。',
  ].join('\n')
  return [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(payload, null, 2) },
  ]
}

function extractJsonObject(raw: string): string | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : text
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  return candidate.slice(start, end + 1)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

/**
 * 解析补丁；任何解析失败返回 null，不抛异常。
 * - 未知字段忽略；
 * - 未知 evidence/npc/location ID 丢弃；
 * - options 去重、最多 4 条；
 * - riskDelta 夹到 [0, +1]。
 */
export function parseStateSyncResult(raw: string, allowed: StateSyncAllowed): StateSyncPatch | null {
  try {
    const json = extractJsonObject(raw)
    if (!json) return null
    const parsed: unknown = JSON.parse(json)
    if (!isRecord(parsed)) return null

    const recognized = ['unlockedEvidenceIds', 'options', 'npcDeltas', 'riskDelta', 'sceneLocationId'].some((key) => key in parsed)
    if (!recognized) return null

    const allowedEvidence = new Set((allowed.evidenceIds ?? []).filter((id) => typeof id === 'string'))
    const allowedNpc = new Set((allowed.npcIds ?? []).filter((id) => typeof id === 'string'))
    const allowedLocation = new Set((allowed.locationIds ?? []).filter((id) => typeof id === 'string'))

    const unlockedEvidenceIds = Array.isArray(parsed.unlockedEvidenceIds)
      ? uniqueStrings(parsed.unlockedEvidenceIds.filter((id): id is string => typeof id === 'string').filter((id) => allowedEvidence.has(id)))
      : []

    const options = Array.isArray(parsed.options)
      ? uniqueStrings(parsed.options.filter((item): item is string => typeof item === 'string')).slice(0, 4)
      : []

    const npcMap = new Map<string, StateSyncNpcDelta>()
    if (Array.isArray(parsed.npcDeltas)) {
      for (const item of parsed.npcDeltas) {
        if (!isRecord(item)) continue
        const npcId = asString(item.npcId).trim()
        if (!npcId || !allowedNpc.has(npcId)) continue
        const delta: StateSyncNpcDelta = { npcId }
        const attitude = asString(item.attitude).trim()
        if ((NPC_ATTITUDES as readonly string[]).includes(attitude)) delta.attitude = attitude as StateSyncNpcDelta['attitude']
        const locationId = asString(item.locationId).trim()
        // NPC 去向也必须是候选地点：写错的地点只丢这个字段（reducer 遇到不存在的地点会拒收整条）
        if (locationId && (allowedLocation.size === 0 || allowedLocation.has(locationId))) delta.locationId = locationId
        const reason = asString(item.reason).trim()
        if (reason) delta.reason = reason
        if (delta.attitude || delta.locationId || delta.reason) {
          npcMap.set(npcId, { ...(npcMap.get(npcId) ?? { npcId }), ...delta })
        }
      }
    }

    const sceneCandidate = asString(parsed.sceneLocationId).trim()
    const sceneLocationId = sceneCandidate && (allowedLocation.size === 0 || allowedLocation.has(sceneCandidate))
      ? sceneCandidate
      : undefined

    let riskDelta: StateSyncRiskDelta | null = null
    if (isRecord(parsed.riskDelta)) {
      const delta = finiteNumber(parsed.riskDelta.delta)
      if (delta !== null) {
        riskDelta = {
          delta: clampInt(delta, 0, 1),
          reason: asString(parsed.riskDelta.reason).trim(),
        }
      }
    }

    return {
      unlockedEvidenceIds,
      options,
      npcDeltas: [...npcMap.values()],
      riskDelta,
      ...(sceneLocationId ? { sceneLocationId } : {}),
    }
  } catch {
    return null
  }
}
