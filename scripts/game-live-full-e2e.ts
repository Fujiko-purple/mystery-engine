/**
 * V4 真实模型完整链路 E2E：
 * 真实场景生成 -> 真实真相生成/审查/修正 -> 真实开局 -> 真实行动 -> 真实终局 -> 真实后日谈。
 *
 * 运行：
 *   npx tsx scripts/game-live-full-e2e.ts
 *
 * 环境变量：
 *   V4_KEY_FILE       wb2api key 文件，默认 D:/ai_ds/workbuddy2api-panel/data/api_keys.json
 *   LLM_ENDPOINT      覆盖端点（旧脚本同名变量）
 *   LLM_MODEL         覆盖模型（默认 cn:deepseek-v4.1-flash）
 *   V4_LLM_ENDPOINT / V4_LLM_MODEL  兼容 v4-live-node.ts 的命名
 *   V4_DIFFICULTY     简单/标准/困难，默认标准
 *   V4_E2E_TIMEOUT_MS 单场景软超时提示（不强制杀进程）
 *
 * 输出：logs/e2e-final/v4-full.json
 * 规则：不打印 key；不伪造结果；失败也写完整报告并返回非 0。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  newGameSession,
  requestSceneOptions,
  chooseScene,
  generateBlueprint,
  startGame,
  act,
  prepareVerdict,
  confirmVerdict,
  type GameCallbacks,
  type GameSession,
} from '../src/game/runtime/game-controller'
import type { AccessPath, CaseBlueprint, Difficulty, KeyEvidence } from '../src/game/domain/blueprint'

const DEFAULT_KEY_FILE = 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json'
const DEFAULT_ENDPOINT = 'http://127.0.0.1:7863/v1/chat/completions'
const DEFAULT_MODEL = 'cn:deepseek-v4.1-flash'
const REPORT_PATH = process.env.V4_REPORT_PATH
  ? join(process.cwd(), process.env.V4_REPORT_PATH)
  : join(process.cwd(), 'logs', 'e2e-final', 'v4-full.json')
const DIFFICULTIES: readonly Difficulty[] = ['简单', '标准', '困难']
// 2026-11-19 起：证据够但指错会进入 accusation_rebound，不产生 ending；rebound 也是合法终态。
const VALID_OUTCOMES: readonly string[] = ['win', 'lose_wrong_target', 'lose_insufficient', 'rebound']

interface AssertionRecord {
  id: string
  ok: boolean
  detail: string
}

interface StageRecord {
  stage: string
  startedAt: string
  durationMs: number
  ok: boolean
  error?: string
}

interface ActionRecord {
  input: string
  evidenceId: string
  sourceType: string
  sourceId: string
  conditionText: string
  discoveredBefore: number
  discoveredAfter: number
  turnId: string
  risk: number
  maxRisk: number
  stateSyncs: number
}

interface StateSyncRecord {
  issues: string[]
  at: string
}

interface Report {
  schemaVersion: number
  ok: boolean
  startedAt: string
  finishedAt: string | null
  durationMs: number
  stage: string
  error: string | null
  env: {
    endpointHost: string
    model: string
    keySource: string
    difficulty: string
  }
  scene: null | {
    caseName: string
    sceneName: string
    genreHint: string
  }
  blueprintAttempts: number
  blueprint: null | {
    caseId: string
    caseName: string
    caseType: string
    npcCount: number
    keyEvidence: Array<{ id: string; title: string; isRedHerring: boolean; firstCondition: string | null }>
    verdictSpec: {
      target: string
      coreConclusion: string
      minEvidenceFloor: number
      validProofPaths: Array<{ description: string; requiredEvidenceIds: string[] }>
    }
    riskRules: { maxRisk: number; triggers: string[] }
  }
  actions: ActionRecord[]
  phases: string[]
  verdict: null | {
    claim: string
    citedEvidenceIds: string[]
    pending: {
      targetText: string
      conclusionText: string
      citedEvidenceIds: string[]
      verdict: string
      loseReasonType: string | null
      reason: string
      missingEvidenceIds: string[]
    }
    phaseBeforeConfirm: string
    outcome: string
    phaseAfterConfirm: string
    epilogueLength: number
    transcriptSteps: string[]
  }
  stateSyncs: StateSyncRecord[]
  turnIds: {
    transcript: string[]
    checkpoints: string[]
    uniqueTranscript: boolean
    uniqueCheckpoints: boolean
    allTranscriptCovered: boolean
  }
  assertions: AssertionRecord[]
  stages: StageRecord[]
}

class AssertionFailure extends Error {
  readonly assertionId: string
  constructor(assertionId: string, message: string) {
    super(message)
    this.name = 'AssertionFailure'
    this.assertionId = assertionId
  }
}

const assertions: AssertionRecord[] = []
const stages: StageRecord[] = []
const stateSyncs: StateSyncRecord[] = []
const phaseHistory: string[] = []
let currentStage = 'init'
let report: Report = buildReportPlaceholder()

function nowIso(): string {
  return new Date().toISOString()
}

function log(message: string): void {
  console.log('[' + new Date().toTimeString().slice(0, 8) + '] ' + message)
}

function check(id: string, ok: boolean, detail: string): void {
  assertions.push({ id, ok, detail })
  if (!ok) throw new AssertionFailure(id, id + ': ' + detail)
}

async function stage<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  currentStage = name
  const startedAt = nowIso()
  const started = Date.now()
  log('▶ ' + name)
  try {
    const result = await fn()
    const durationMs = Date.now() - started
    stages.push({ stage: name, startedAt, durationMs, ok: true })
    log('✔ ' + name + ' (' + durationMs + 'ms)')
    return result
  } catch (error) {
    const durationMs = Date.now() - started
    const message = error instanceof Error ? error.message : String(error)
    stages.push({ stage: name, startedAt, durationMs, ok: false, error: message })
    log('✖ ' + name + ' (' + durationMs + 'ms): ' + message)
    throw error
  }
}

function loadWb2ApiKey(): { secret: string; source: string } {
  const file = (process.env.V4_KEY_FILE || DEFAULT_KEY_FILE).trim()
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    throw new Error('E2E_KEY_FILE_UNREADABLE: ' + file)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('E2E_KEY_FILE_INVALID_JSON: ' + file)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('E2E_KEY_FILE_INVALID_SHAPE: ' + file)
  }
  const keys = (parsed as { keys?: unknown }).keys
  if (!Array.isArray(keys)) throw new Error('E2E_KEY_FILE_MISSING_KEYS_ARRAY: ' + file)
  for (const item of keys) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const secret = typeof record.secret === 'string' ? record.secret.trim() : ''
    if (record.enabled === true && secret) return { secret, source: basename(file) }
  }
  throw new Error('E2E_KEY_FILE_NO_ENABLED_SECRET: ' + file)
}

function configureLlm(secret: string): { endpoint: string; model: string; endpointHost: string } {
  const endpoint = (process.env.LLM_ENDPOINT || process.env.V4_LLM_ENDPOINT || DEFAULT_ENDPOINT).trim()
  const model = (process.env.LLM_MODEL || process.env.V4_LLM_MODEL || DEFAULT_MODEL).trim()
  if (!endpoint) throw new Error('E2E_ENDPOINT_EMPTY')
  if (!model) throw new Error('E2E_MODEL_EMPTY')
  process.env.LLM_ENDPOINT = endpoint
  process.env.LLM_MODEL = model
  process.env.LLM_API_KEY = secret
  let endpointHost = 'invalid-endpoint'
  try {
    endpointHost = new URL(endpoint).host
  } catch {
    // 报告只记录 host；URL 非法时明确标注，不打印完整 endpoint 的敏感部分
  }
  return { endpoint, model, endpointHost }
}

function difficultyFromEnv(): Difficulty {
  const raw = (process.env.V4_DIFFICULTY || '标准').trim()
  return (DIFFICULTIES as readonly string[]).includes(raw) ? raw as Difficulty : '标准'
}

function phaseOf(session: GameSession): string {
  const phase = String(session.state.phase)
  phaseHistory.push(phase)
  return phase
}

function discoveredIds(session: GameSession): string[] {
  return Object.keys(session.state.discoveredEvidence)
}

function sourceName(blueprint: CaseBlueprint, accessPath: AccessPath): string {
  if (accessPath.sourceType === 'location') {
    return blueprint.locations.find((item) => item.id === accessPath.sourceId)?.name ?? accessPath.sourceId
  }
  if (accessPath.sourceType === 'npc' || accessPath.sourceType === 'confront') {
    return blueprint.npcs.find((item) => item.id === accessPath.sourceId)?.name ?? accessPath.sourceId
  }
  return accessPath.sourceId
}

function buildAction(blueprint: CaseBlueprint, evidence: KeyEvidence, accessPath: AccessPath): string {
  const condition = accessPath.conditionText.trim().replace(/[。；;]+$/, '')
  const name = sourceName(blueprint, accessPath)
  const follow = '，并记录与「' + evidence.title + '」有关的关键事实。'
  if (accessPath.sourceType === 'location') return '我来到' + name + '，' + condition + follow
  if (accessPath.sourceType === 'npc' || accessPath.sourceType === 'confront') return '我找到' + name + '，' + condition + follow
  return '我查看' + name + '，' + condition + follow
}

function pickCited(blueprint: CaseBlueprint, discovered: Set<string>): { cited: string[]; pathDescription: string } {
  const paths = blueprint.verdictSpec.validProofPaths ?? []
  let best: { cited: string[]; pathDescription: string } = { cited: [], pathDescription: '' }
  for (const path of paths) {
    const cited = path.requiredEvidenceIds.filter((id) => discovered.has(id))
    if (cited.length > best.cited.length) best = { cited, pathDescription: path.description }
  }
  return best
}

function makeClaim(blueprint: CaseBlueprint, cited: string[]): string {
  const titles = cited.map((id) => blueprint.keyEvidence.find((item) => item.id === id)?.title ?? id)
  return '我指认' + blueprint.verdictSpec.target + '。' + blueprint.verdictSpec.coreConclusion + '。关键依据：' + (titles.join('、') || '目前掌握的线索') + '。'
}

function assertV4State(session: GameSession, label: string): void {
  const raw = session.state as unknown as Record<string, unknown>
  check('state.no-ap.' + label, !('ap' in raw) && !('maxAp' in raw), 'V4 state 不得有 ap/maxAp')
  check('state.risk.' + label, typeof session.state.risk === 'number' && typeof session.state.maxRisk === 'number', 'risk=' + String(session.state.risk) + ' maxRisk=' + String(session.state.maxRisk))
  check('state.risk-range.' + label, session.state.risk >= 0 && session.state.maxRisk > 0 && session.state.risk <= session.state.maxRisk, 'risk=' + session.state.risk + ' maxRisk=' + session.state.maxRisk)
  check('state.no-final-call.' + label, String(session.state.phase) !== 'final-call', 'phase=' + String(session.state.phase))
}

function recordAction(session: GameSession, input: string, evidence: KeyEvidence, accessPath: AccessPath, before: number, beforeSyncs: number): ActionRecord {
  const after = discoveredIds(session).length
  const lastAction = [...session.transcript].reverse().find((entry) => entry.stepType === 'action')
  return {
    input,
    evidenceId: evidence.id,
    sourceType: accessPath.sourceType,
    sourceId: accessPath.sourceId,
    conditionText: accessPath.conditionText,
    discoveredBefore: before,
    discoveredAfter: after,
    turnId: lastAction?.turnId ?? '',
    risk: session.state.risk,
    maxRisk: session.state.maxRisk,
    stateSyncs: stateSyncs.length - beforeSyncs,
  }
}

function buildReportPlaceholder(): Report {
  return {
    schemaVersion: 1,
    ok: false,
    startedAt: nowIso(),
    finishedAt: null,
    durationMs: 0,
    stage: 'init',
    error: null,
    env: { endpointHost: '', model: '', keySource: '', difficulty: difficultyFromEnv() },
    scene: null,
    blueprintAttempts: 0,
    blueprint: null,
    actions: [],
    phases: [],
    verdict: null,
    stateSyncs: [],
    turnIds: { transcript: [], checkpoints: [], uniqueTranscript: false, uniqueCheckpoints: false, allTranscriptCovered: false },
    assertions,
    stages,
  }
}

async function main(): Promise<void> {
  report = buildReportPlaceholder()
  const key = await stage('key', () => loadWb2ApiKey())
  const llm = configureLlm(key.secret)
  report.env = {
    endpointHost: llm.endpointHost,
    model: llm.model,
    keySource: key.source,
    difficulty: difficultyFromEnv(),
  }
  log('LLM endpoint host=' + llm.endpointHost + ' model=' + llm.model + ' keySource=' + key.source)

  const callbacks: GameCallbacks = {
    onStage: (stageName) => log('  · LLM call stage=' + stageName),
    onStateSync: (info) => {
      stateSyncs.push({ issues: info.issues, at: nowIso() })
      log('  · State-Sync used (' + info.issues.length + ' issue(s))')
    },
  }

  const session = newGameSession()
  check('session.created', session.state.phase === 'lobby', 'phase=' + session.state.phase)

  const sceneState = await stage('scene-generate', () => requestSceneOptions(session, callbacks))
  check('scene.count', sceneState.sceneOptions.length === 3, 'count=' + sceneState.sceneOptions.length)
  const firstScene = sceneState.sceneOptions[0]
  if (!firstScene) throw new AssertionFailure('scene.first', 'scene.first: 没有第一个场景')
  report.scene = { caseName: firstScene.caseName, sceneName: firstScene.sceneName, genreHint: firstScene.genreHint }
  log('scene: ' + firstScene.caseName + ' / ' + firstScene.sceneName)
  phaseOf(session)

  const selected = await stage('scene-select', () => chooseScene(session, 0))
  check('phase.scene-select.done', selected.phase === 'difficulty-select', 'phase=' + selected.phase)
  phaseOf(session)

  const maxBlueprintAttempts = Math.max(1, Math.min(3, Number(process.env.V4_E2E_BLUEPRINT_RETRIES ?? 2)))
  let blueprint: CaseBlueprint | null = null
  let lastBlueprintError = ''
  for (let attempt = 1; attempt <= maxBlueprintAttempts; attempt++) {
    const stageName = attempt === 1 ? 'blueprint-generate' : 'blueprint-generate-retry-' + attempt
    try {
      blueprint = await stage(stageName, () => generateBlueprint(session, report.env.difficulty as Difficulty, callbacks))
      break
    } catch (error) {
      lastBlueprintError = error instanceof Error ? error.message : String(error)
      report.blueprintAttempts = attempt
      if (attempt >= maxBlueprintAttempts) break
      log('blueprint attempt ' + attempt + ' failed; retrying with a fresh generation (no fixture)...')
    }
  }
  report.blueprintAttempts = Math.max(report.blueprintAttempts, blueprint ? 1 : maxBlueprintAttempts)
  if (!blueprint) throw new Error('blueprint generate failed after ' + maxBlueprintAttempts + ' attempt(s): ' + lastBlueprintError)
  check('blueprint.present', !!blueprint.caseId && !!blueprint.caseName, 'blueprint 为空')
  check('blueprint.keyEvidence', blueprint.keyEvidence.length > 0, 'keyEvidence=' + blueprint.keyEvidence.length)
  check('blueprint.verdict.paths', (blueprint.verdictSpec.validProofPaths ?? []).length > 0, 'validProofPaths=0')
  check('blueprint.verdict.target', !!blueprint.verdictSpec.target.trim(), 'target 为空')
  check('blueprint.verdict.conclusion', !!blueprint.verdictSpec.coreConclusion.trim(), 'coreConclusion 为空')
  phaseOf(session)
  report.blueprint = {
    caseId: blueprint.caseId,
    caseName: blueprint.caseName,
    caseType: blueprint.caseType,
    npcCount: blueprint.npcs.length,
    keyEvidence: blueprint.keyEvidence.map((item) => ({
      id: item.id,
      title: item.title,
      isRedHerring: item.isRedHerring,
      firstCondition: item.accessPaths?.[0]?.conditionText ?? null,
    })),
    verdictSpec: {
      target: blueprint.verdictSpec.target,
      coreConclusion: blueprint.verdictSpec.coreConclusion,
      minEvidenceFloor: blueprint.verdictSpec.minEvidenceFloor,
      validProofPaths: (blueprint.verdictSpec.validProofPaths ?? []).map((path) => ({ description: path.description, requiredEvidenceIds: path.requiredEvidenceIds })),
    },
    riskRules: { maxRisk: blueprint.riskRules.maxRisk, triggers: blueprint.riskRules.triggers },
  }
  log('blueprint: ' + blueprint.caseName + ' | keyEvidence=' + blueprint.keyEvidence.length + ' | target=' + blueprint.verdictSpec.target)

  const opened = await stage('opening', () => startGame(session, callbacks))
  check('phase.playing', opened.phase === 'playing', 'phase=' + opened.phase)
  check('opening.transcript', session.transcript.some((entry) => entry.stepType === 'opening' && entry.narratorBody.trim().length > 0), '缺少 opening 正文')
  check('opening.options', opened.options.length >= 1, 'options=' + opened.options.length)
  phaseOf(session)
  assertV4State(session, 'after-opening')

  const primaryEvidence: KeyEvidence | undefined = blueprint.keyEvidence[0]
  if (!primaryEvidence) throw new AssertionFailure('action.primary-evidence', 'action.primary-evidence: keyEvidence[0] 缺失')
  const primaryPath: AccessPath | undefined = primaryEvidence.accessPaths?.[0]
  if (!primaryPath) throw new AssertionFailure('action.primary-access-path', 'action.primary-access-path: keyEvidence[0].accessPaths[0] 缺失')
  const primaryInput = buildAction(blueprint, primaryEvidence, primaryPath)
  log('action: ' + primaryInput)
  const primaryBefore = discoveredIds(session).length
  const primarySyncBefore = stateSyncs.length
  await stage('action-1', () => act(session, primaryInput, callbacks))
  report.actions.push(recordAction(session, primaryInput, primaryEvidence, primaryPath, primaryBefore, primarySyncBefore))
  phaseOf(session)
  assertV4State(session, 'after-action-1')
  check('action.phase.playing', String(session.state.phase) === 'playing', 'phase=' + String(session.state.phase))
  check('action.discovered-core', discoveredIds(session).length >= 1, 'discovered=' + JSON.stringify(discoveredIds(session)))
  check('action.transcript', session.transcript.some((entry) => entry.stepType === 'action' && entry.playerInput === primaryInput), '缺少本次 action transcript')
  log('discovered after action: ' + JSON.stringify(discoveredIds(session)))

  let discoveredSet = new Set(discoveredIds(session))
  const proofPaths = blueprint.verdictSpec.validProofPaths ?? []
  const targetPath = proofPaths
    .map((path) => ({ path, found: path.requiredEvidenceIds.filter((id) => discoveredSet.has(id)).length }))
    .sort((a, b) => (b.found - a.found) || (a.path.requiredEvidenceIds.length - b.path.requiredEvidenceIds.length))[0]?.path
  const seenInputs = new Set<string>([primaryInput])
  let extraActions = 0
  // 沿着一条合法证明路径做真实补查：每一步都是真实模型 act，不注入证据。
  const maxExtraActions = process.env.V4_STOP_EARLY === '1' ? 0 : 6
  while (
    targetPath &&
    extraActions < maxExtraActions &&
    String(session.state.phase) === 'playing' &&
    targetPath.requiredEvidenceIds.some((id) => !discoveredSet.has(id))
  ) {
    const missingId = targetPath.requiredEvidenceIds.find((id) => !discoveredSet.has(id))
    const evidence = blueprint.keyEvidence.find((item) => item.id === missingId)
    if (!evidence) break
    const accessPath = (evidence.accessPaths ?? []).find((path) => {
      const candidate = buildAction(blueprint, evidence, path)
      return !seenInputs.has(candidate)
    })
    if (!accessPath) break
    const input = buildAction(blueprint, evidence, accessPath)
    seenInputs.add(input)
    extraActions++
    log('path action ' + extraActions + ': ' + input)
    const before = discoveredIds(session).length
    const syncBefore = stateSyncs.length
    await stage('action-extra-' + extraActions, () => act(session, input, callbacks))
    report.actions.push(recordAction(session, input, evidence, accessPath, before, syncBefore))
    phaseOf(session)
    assertV4State(session, 'after-action-extra-' + extraActions)
    discoveredSet = new Set(discoveredIds(session))
    log('discovered after path action ' + extraActions + ': ' + JSON.stringify([...discoveredSet]))
  }
  const picked = targetPath
    ? {
        cited: targetPath.requiredEvidenceIds.filter((id) => discoveredSet.has(id)),
        pathDescription: targetPath.description,
      }
    : pickCited(blueprint, discoveredSet)
  if (targetPath) log('target proof path: ' + targetPath.description)
  check('verdict.path-evidence', picked.cited.length > 0, '合法路径内已发现证据=0; discovered=' + JSON.stringify([...discoveredSet]))
  log('cited path evidence: ' + JSON.stringify(picked.cited))

  const claim = makeClaim(blueprint, picked.cited)
  log('verdict claim: ' + claim)
  const pending = await stage('verdict-prepare', () => prepareVerdict(session, claim, picked.cited, callbacks))
  phaseOf(session)
  check('verdict.pending', !!pending, 'prepareVerdict 返回空')
  check('verdict.pending.targetText', pending.targetText.trim().length > 0, 'targetText 为空')
  check('verdict.pending.conclusionText', pending.conclusionText.trim().length > 0, 'conclusionText 为空')
  check('verdict.pending.verdict', pending.verdict === 'win' || pending.verdict === 'lose', 'verdict=' + pending.verdict)
  check('verdict.pending.cited', pending.citedEvidenceIds.length > 0 && pending.citedEvidenceIds.every((id) => discoveredSet.has(id)), 'cited=' + JSON.stringify(pending.citedEvidenceIds) + ' discovered=' + JSON.stringify([...discoveredSet]))
  check('verdict.pending.reason', pending.reason.trim().length > 0, 'reason 为空')
  check('verdict.phase-before-confirm', String(session.state.phase) === 'playing', 'phase=' + String(session.state.phase))
  check('verdict.no-ending-before-confirm', session.state.ending === null, 'confirm 前已有 ending')
  const pendingSnapshot = pending

  const ended = await stage('verdict-confirm', () => confirmVerdict(session, callbacks))
  phaseOf(session)
  const ending = ended.ending
  const rebound = !ending && ended.phase === 'playing' && ended.failedAccusationCount > 0
  check('ending.or-rebound', !!ending || rebound, 'ending 为空且没有回弹；phase=' + String(ended.phase))
  check('phase.ended-or-playing', rebound ? String(ended.phase) === 'playing' : String(ended.phase) === 'ended', 'phase=' + String(ended.phase))
  const outcome = ending ? String(ending.outcome) : rebound ? 'rebound' : 'missing'
  check('ending.outcome', VALID_OUTCOMES.includes(outcome), 'outcome=' + outcome)
  if (process.env.V4_EXPECT_WIN === '1') check('ending.win', outcome === 'win', 'expected win, got ' + outcome + '; cited=' + JSON.stringify(picked.cited))
  if (process.env.V4_EXPECT_LOSE === '1') check('ending.lose', outcome.startsWith('lose_'), 'expected lose_*, got ' + outcome + '; cited=' + JSON.stringify(picked.cited))
  check('ending.epilogue', rebound ? true : !!ending && ending.epilogueText.trim().length > 0, 'prologue empty')
  if (rebound) {
    check('rebound.failed-count', ended.failedAccusationCount === 1, 'failedAccusationCount=' + ended.failedAccusationCount)
    check('rebound.options', ended.options.length > 0, 'options=' + JSON.stringify(ended.options))
    check('rebound.risk-range', ended.risk >= 0 && ended.risk <= ended.maxRisk, 'risk=' + ended.risk + '/' + ended.maxRisk)
  }
  const steps = session.transcript.map((entry) => entry.stepType)
  check('transcript.opening', steps.includes('opening'), JSON.stringify(steps))
  check('transcript.action', steps.includes('action'), JSON.stringify(steps))
  check('transcript.epilogue', rebound ? steps.includes('failed_accusation') : steps.includes('epilogue'), JSON.stringify(steps))
  assertV4State(session, 'after-ending')
  check('state.phase.no-final-call.history', !phaseHistory.includes('final-call'), JSON.stringify(phaseHistory))

  const transcriptTurnIds = session.transcript.map((entry) => entry.turnId)
  const checkpointTurnIds = session.checkpoints.map((entry) => entry.turnId)
  const uniqueTranscript = new Set(transcriptTurnIds).size === transcriptTurnIds.length
  const uniqueCheckpoints = new Set(checkpointTurnIds).size === checkpointTurnIds.length
  const allTranscriptCovered = transcriptTurnIds.every((id) => checkpointTurnIds.includes(id))
  check('turnId.transcript.unique', uniqueTranscript, JSON.stringify(transcriptTurnIds))
  check('turnId.checkpoint.unique', uniqueCheckpoints, JSON.stringify(checkpointTurnIds))
  check('turnId.checkpoint.covers-transcript', allTranscriptCovered, 'transcript=' + JSON.stringify(transcriptTurnIds) + ' checkpoints=' + JSON.stringify(checkpointTurnIds))
  check('turnId.format', transcriptTurnIds.every((id) => /^[^:]+:(opening|turn|reasoning|epilogue|accuse|rebound):[0-9]+$/.test(id)), JSON.stringify(transcriptTurnIds))

  report.turnIds = { transcript: transcriptTurnIds, checkpoints: checkpointTurnIds, uniqueTranscript, uniqueCheckpoints, allTranscriptCovered }
  report.verdict = {
    claim,
    citedEvidenceIds: picked.cited,
    pending: {
      targetText: pendingSnapshot.targetText,
      conclusionText: pendingSnapshot.conclusionText,
      citedEvidenceIds: pendingSnapshot.citedEvidenceIds,
      verdict: pendingSnapshot.verdict,
      loseReasonType: pendingSnapshot.loseReasonType ?? null,
      reason: pendingSnapshot.reason,
      missingEvidenceIds: pendingSnapshot.missingEvidenceIds,
    },
    phaseBeforeConfirm: 'playing',
    outcome,
    phaseAfterConfirm: String(ended.phase),
    epilogueLength: ending?.epilogueText.trim().length ?? 0,
    transcriptSteps: steps,
  }
  report.phases = phaseHistory
  report.stateSyncs = stateSyncs
  report.ok = true
  log('E2E PASS: outcome=' + outcome + ' phase=' + String(ended.phase) + ' evidence=' + JSON.stringify([...discoveredSet]))
}

function writeReport(): void {
  mkdirSync(dirname(REPORT_PATH), { recursive: true })
  writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8')
  log('REPORT ' + REPORT_PATH)
}

main()
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    report.error = message
    report.stage = currentStage
    report.ok = false
    log('E2E FAILED at ' + currentStage + ': ' + message)
    if (process.env.V4_E2E_VERBOSE === '1' && error instanceof Error && error.stack) console.error(error.stack)
  })
  .finally(() => {
    report.finishedAt = nowIso()
    report.durationMs = Date.now() - Date.parse(report.startedAt)
    report.assertions = assertions
    report.stages = stages
    report.stateSyncs = stateSyncs
    report.phases = phaseHistory
    if (!report.ok && !report.error) report.error = 'UNKNOWN_E2E_FAILURE'
    writeReport()
    process.exitCode = report.ok ? 0 : 1
  })
