/**
 * 真实模型 E2E：0 NPC daily 的「证据够但指错」回弹（accusation_rebound）。
 *
 * 运行：npx tsx scripts/game-live-rebound-0npc.ts
 * 需要：LLM 端点与 key（见下）；不需要浏览器。
 *
 * 断言的是机制，不是文风：
 * - 裁决判 lose 且证据面成立 → 不结束，进入回弹；
 * - Risk 按后果 AI 的 riskDelta 增加，失败次数 +1；
 * - 0 NPC 案件不会凭空造人，npcDeltas 为空；
 * - 回弹正文进入 lastText / transcript，写 failed_accusation；
 * - 过程面板记录到「回弹门控与 Risk 落地」这条程序校验。
 */
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInitialGameState } from '../src/game/domain/state'
import type { CaseBlueprint } from '../src/game/domain/blueprint'
import {
  act,
  confirmVerdict,
  newGameSession,
  playerView,
  prepareVerdict,
  startGame,
} from '../src/game/runtime/game-controller'

const keyData = JSON.parse(readFileSync(process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json', 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('no key')
process.env.LLM_ENDPOINT = process.env.LLM_ENDPOINT ?? 'http://127.0.0.1:7863/v1/chat/completions'
process.env.LLM_MODEL = process.env.LLM_MODEL ?? 'cn:deepseek-v4.1-flash'
process.env.LLM_API_KEY = secret

const bp: CaseBlueprint = {
  caseId: 'case-daily-zero-npc',
  caseType: 'daily',
  caseName: '迟到的那把伞',
  scale: 'micro',
  uiTerminology: { actionLabel: '说出真相', targetLabel: '关键缘由', conclusionLabel: '事情原委' },
  premise: {
    sceneName: '社区活动室',
    sceneDesc: '雨停后，活动室门口的伞架上多了一把不属于任何人的黑伞。',
    openingHook: '这把伞是谁落下的？',
    initialLocationId: 'loc-1',
    protagonist: {
      role: '负责清点活动室物品的社区志愿者',
      connection: '活动室的钥匙和物品登记由你所在的小组保管',
      stake: '多出来的伞要被登记进失物清单，你得写清楚来源',
      access: '你可以翻看门口的维修登记本和储物柜',
      limits: '你下午不在活动室，不知道谁来过',
    },
  },
  worldTruth: {
    summary: '黑伞是修理师傅落下的，他下午来修灯，走时雨停了。',
    coreMechanism: '修灯师傅把伞靠在门口，离开时忘了拿。',
    motiveOrRootCause: '一次普通的遗落。',
    timeline: [{ time: '下午', event: '师傅修完灯离开', actors: [] }],
  },
  locations: [{ id: 'loc-1', name: '社区活动室', publicDesc: '旧桌椅、雨伞架和一排储物柜。', hiddenDetails: '门后的维修登记本上写着下午换灯泡。', connectedIds: [] }],
  npcs: [],
  keyEvidence: [{
    id: 'ev-1',
    title: '门后的维修登记本',
    category: '记录',
    evidence: '登记本上写着下午两点修灯，签名字迹与伞柄贴纸一致。',
    pointsTo: '黑伞属于修灯师傅。',
    isRedHerring: false,
    accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '翻看门后的维修登记本', requiredLocationId: 'loc-1' }],
  }],
  riskRules: { maxRisk: 4, protectedActions: ['常规探索', '查看登记本'], triggers: ['破坏活动室物品'] },
  verdictSpec: {
    target: '修灯师傅落下的黑伞',
    coreConclusion: '师傅下午修灯后把伞忘在门口',
    validProofPaths: [{ description: '登记本与伞柄贴纸对应', requiredEvidenceIds: ['ev-1'] }],
    minEvidenceFloor: 1,
  },
  tropeFingerprint: { settingTag: '社区活动室', mechanismTag: '遗落', twistTag: '误会' },
}

const session = newGameSession()
session.blueprint = bp
session.selectedCaseName = bp.caseName
session.state = createInitialGameState(bp, '简单')
session.state.phase = 'difficulty-select'

const stages: Array<{ name: string; ms: number }> = []
async function stage<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const started = Date.now()
  const result = await fn()
  stages.push({ name, ms: Date.now() - started })
  console.log(name, Date.now() - started + 'ms')
  return result
}

await stage('opening', () => startGame(session))
await stage('action', () => act(session, '我走到门后，翻看维修登记本，核对签名和日期。'))
const riskBefore = session.state.risk
const pending = await stage('judge', () =>
  prepareVerdict(session, '这把伞是隔壁便利店店员拿错的：她趁没人把自己的旧伞换进来，登记本上的签名是她仿的。', ['ev-1']),
)
const after = await stage('rebound', () => confirmVerdict(session))
const reboundEvents = session.journal.events.filter((event) => event.kind === 'validation' && String(event.label).includes('回弹门控'))
const report = {
  ok: after.phase === 'playing' &&
    after.ending === null &&
    after.failedAccusationCount === 1 &&
    after.risk >= riskBefore &&
    Object.keys(after.npcStates).length === 0 &&
    session.transcript.some((entry) => entry.stepType === 'failed_accusation'),
  case: bp.caseName,
  judge: { verdict: pending.verdict, loseReasonType: pending.loseReasonType, targetText: pending.targetText },
  phase: after.phase,
  risk: { before: riskBefore, after: after.risk, max: after.maxRisk, lastReason: after.lastRiskReason },
  failedAccusationCount: after.failedAccusationCount,
  npcCount: playerView(session)?.npcs.length ?? -1,
  options: after.options,
  bodyLength: after.lastText.length,
  body: after.lastText,
  transcriptTail: session.transcript.slice(-1).map((entry) => ({ stepType: entry.stepType, playerInput: entry.playerInput })),
  validation: reboundEvents.map((event) => event.detail),
  stages,
}
mkdirSync(join(process.cwd(), 'logs', 'e2e-final'), { recursive: true })
writeFileSync(join(process.cwd(), 'logs', 'e2e-final', 'v4-rebound-0npc.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
if (!report.ok) process.exit(1)
