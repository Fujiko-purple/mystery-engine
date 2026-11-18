/**
 * V4 真实模型长局 + Turn 3 分支 E2E。
 *
 * 流程：真实场景 -> 真实蓝图/审查/修正 -> 开场 -> 3 回合
 *       -> 从第 3 回合 checkpoint 分支 -> 分支继续到 25 回合。
 *
 * 输出：logs/e2e-final/v4-long-run.json
 * 运行前需本地端点可用；脚本自己读取 key 文件，不打印 secret。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  newGameSession,
  requestSceneOptions,
  chooseScene,
  chooseDifficulty,
  act,
  branchFromCheckpoint,
  type GameSession,
} from '../src/game/runtime/game-controller'

const DEFAULT_KEY_FILE = 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json'
const DEFAULT_ENDPOINT = 'http://127.0.0.1:7863/v1/chat/completions'
const DEFAULT_MODEL = 'cn:deepseek-v4.1-flash'
const REPORT_PATH = process.env.V4_REPORT_PATH
  ? join(process.cwd(), process.env.V4_REPORT_PATH)
  : join(process.cwd(), 'logs', 'e2e-final', 'v4-long-run.json')

interface StageRecord { stage: string; ms: number; ok: boolean; error?: string }
interface TurnRecord { turn: number; turnId: string; bodyLength: number; evidence: number; risk: number; stateBytes: number; phase: string }

const stages: StageRecord[] = []
const turns: TurnRecord[] = []
const checks: Array<{ id: string; ok: boolean; detail: string }> = []
let session: GameSession = newGameSession()
let branch: GameSession | null = null
let parentTranscriptLength = 0

function nowIso(): string { return new Date().toISOString() }
function log(message: string): void { console.log('[' + new Date().toTimeString().slice(0, 8) + '] ' + message) }
function check(id: string, ok: boolean, detail: string): void {
  checks.push({ id, ok, detail })
  if (!ok) throw new Error(id + ': ' + detail)
}

function loadKey(): { secret: string; source: string } {
  const file = (process.env.V4_KEY_FILE || DEFAULT_KEY_FILE).trim()
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { keys?: Array<Record<string, unknown>> }
  const keys = Array.isArray(parsed.keys) ? parsed.keys : []
  for (const item of keys) {
    const secret = typeof item.secret === 'string' ? item.secret.trim() : ''
    if (item.enabled === true && secret) return { secret, source: basename(file) }
  }
  throw new Error('E2E_KEY_FILE_NO_ENABLED_SECRET: ' + file)
}

function configureLlm(secret: string): { host: string; model: string } {
  const endpoint = (process.env.LLM_ENDPOINT || process.env.V4_LLM_ENDPOINT || DEFAULT_ENDPOINT).trim()
  const model = (process.env.LLM_MODEL || process.env.V4_LLM_MODEL || DEFAULT_MODEL).trim()
  process.env.LLM_ENDPOINT = endpoint
  process.env.LLM_MODEL = model
  process.env.LLM_API_KEY = secret
  return { host: new URL(endpoint).host, model }
}

async function stage<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  const started = Date.now()
  log('▶ ' + name)
  try {
    const result = await fn()
    stages.push({ stage: name, ms: Date.now() - started, ok: true })
    log('✔ ' + name + ' (' + (Date.now() - started) + 'ms)')
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    stages.push({ stage: name, ms: Date.now() - started, ok: false, error: message })
    log('✖ ' + name + ' (' + (Date.now() - started) + 'ms): ' + message)
    throw error
  }
}

function inputFor(index: number, target: GameSession): string {
  const blueprint = target.blueprint
  const locations = blueprint ? blueprint.locations : []
  const npcs = blueprint ? blueprint.npcs : []
  const currentId = target.state.currentLocationId
  const current = locations.find((item) => item.id === currentId) ?? null
  const connected = current
    ? current.connectedIds
      .map((id) => locations.find((item) => item.id === id))
      .filter((item): item is NonNullable<typeof item> => !!item)
    : []
  const npcsHere = currentId ? npcs.filter((npc) => target.state.npcStates[npc.id]?.locationId === currentId) : []
  if (index % 3 === 0 && locations.length > 0) {
    const targetLocation = connected.length > 0 ? connected[index % connected.length] : current
    if (!targetLocation) return '我检查当前房间的角落、桌面和抽屉，寻找被忽略的细节。'
    return '我来到' + targetLocation.name + '，检查房间的角落、桌面和抽屉，寻找被忽略的细节，并核对已经发现的线索。'
  }
  if (index % 3 === 1 && npcsHere.length > 0) {
    return '我问' + npcsHere[index % npcsHere.length].name + '昨晚的时间线、他最后看到的事情，以及他对其他在场者的印象。'
  }
  return '我整理目前已经发现的证据和笔记，比较它们之间的矛盾，再检查当前房间一处还没有看清的细节。'
}

function recordTurn(target: GameSession, turn: number): void {
  const last = target.transcript[target.transcript.length - 1]
  turns.push({
    turn,
    turnId: last ? last.turnId : '',
    bodyLength: last ? last.narratorBody.length : 0,
    evidence: Object.keys(target.state.discoveredEvidence).length,
    risk: target.state.risk,
    stateBytes: Buffer.byteLength(JSON.stringify(target.state), 'utf8'),
    phase: String(target.state.phase),
  })
}

function writeReport(ok: boolean, error: string | null): void {
  mkdirSync(dirname(REPORT_PATH), { recursive: true })
  writeFileSync(REPORT_PATH, JSON.stringify({
    ok,
    error,
    startedAt: startedAt,
    finishedAt: nowIso(),
    env: { endpointHost: host, model, keySource: keySource, forceToolChoice: process.env.GAME_FORCE_TOOL_CHOICE === '1' },
    checks,
    stages,
    turns,
    parentTranscriptLength,
    branchTranscriptLength: branch ? branch.transcript.length : 0,
    branchTurnCount: branch ? branch.state.turnCount : 0,
    branchCheckpoints: branch ? branch.checkpoints.length : 0,
    branchStateBytes: branch ? Buffer.byteLength(JSON.stringify(branch.state), 'utf8') : 0,
    branchJournalCalls: branch ? branch.journal.calls.length : 0,
  }, null, 2), 'utf8')
  log('REPORT ' + REPORT_PATH)
}

const startedAt = nowIso()
let host = 'invalid'
let model = 'invalid'
let keySource = 'invalid'

async function main(): Promise<void> {
  const key = loadKey()
  keySource = key.source
  const cfg = configureLlm(key.secret)
  host = cfg.host
  model = cfg.model
  log('LLM endpoint host=' + host + ' model=' + model + ' keySource=' + keySource)

  await stage('scene-generate', () => requestSceneOptions(session))
  chooseScene(session, 0)
  await stage('blueprint-and-opening', () => chooseDifficulty(session, '标准'))
  check('opening.phase.playing', session.state.phase === 'playing', 'phase=' + session.state.phase)
  check('opening.transcript', session.transcript.length >= 1, 'transcript=' + session.transcript.length)

  // 前 3 回合：真实行动，作为分支点。
  for (let turn = 1; turn <= 3; turn++) {
    await stage('turn-' + turn, () => act(session, inputFor(turn, session)))
    recordTurn(session, turn)
  }
  parentTranscriptLength = session.transcript.length
  const branchCheckpoint = session.checkpoints[session.checkpoints.length - 1]
  check('parent.checkpoint.present', !!branchCheckpoint, 'no checkpoint after 3 turns')

  // 从第 3 回合分叉，分支继续到 25 回合。
  branch = branchFromCheckpoint(session, branchCheckpoint.turnId, 'Turn 3 分支')
  check('branch.has.new.run', branch.runId !== session.runId, 'runId=' + branch.runId)
  check('branch.transcript.prefix', branch.transcript.length === parentTranscriptLength, 'branch=' + branch.transcript.length + ' parent=' + parentTranscriptLength)
  for (let turn = 4; turn <= 25; turn++) {
    if (branch.state.phase !== 'playing') {
      log('branch ended early at turn ' + turn + ' phase=' + branch.state.phase)
      break
    }
    await stage('branch-turn-' + turn, () => act(branch!, inputFor(turn, branch!)))
    recordTurn(branch, turn)
  }

  check('branch.phase', branch.state.phase === 'playing' || branch.state.phase === 'ended', 'phase=' + branch.state.phase)
  check('branch.turnCount', branch.state.turnCount >= 3, 'turnCount=' + branch.state.turnCount)
  check('branch.transcript', branch.transcript.length >= parentTranscriptLength, 'transcript=' + branch.transcript.length)
  check('branch.checkpoint.unique', new Set(branch.checkpoints.map((item) => item.turnId)).size === branch.checkpoints.length, 'duplicates')
  check('parent.untouched', session.transcript.length === parentTranscriptLength, 'parent=' + session.transcript.length + ' expected=' + parentTranscriptLength)
  check('branch.state.not.huge', Buffer.byteLength(JSON.stringify(branch.state), 'utf8') < 2 * 1024 * 1024, 'stateBytes=' + Buffer.byteLength(JSON.stringify(branch.state), 'utf8'))
  log('LONG RUN PASS turns=' + branch.state.turnCount + ' transcript=' + branch.transcript.length + ' checkpoints=' + branch.checkpoints.length)
}

main()
  .then(() => { writeReport(true, null); process.exitCode = 0 })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    log('LONG RUN FAILED: ' + message)
    writeReport(false, message)
    process.exitCode = 1
  })
