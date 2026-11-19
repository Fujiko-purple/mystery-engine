import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInitialGameState } from '../src/game/domain/state'
import type { CaseBlueprint } from '../src/game/domain/blueprint'
import { newGameSession, startGame, act } from '../src/game/runtime/game-controller'

const keyData = JSON.parse(readFileSync(process.env.V4_KEY_FILE ?? 'D:/ai_ds/workbuddy2api-panel/data/api_keys.json', 'utf8')) as { keys?: Array<{ secret?: string; enabled?: boolean }> }
const secret = keyData.keys?.find((item) => item.enabled && item.secret)?.secret
if (!secret) throw new Error('no key')
process.env.LLM_ENDPOINT = process.env.LLM_ENDPOINT ?? 'http://127.0.0.1:7863/v1/chat/completions'
process.env.LLM_MODEL = process.env.LLM_MODEL ?? 'cn:deepseek-v4.1-flash'
process.env.LLM_API_KEY = secret

const bp: CaseBlueprint = {
  caseId: 'case-social-fail', caseType: 'mystery', caseName: '不肯交出的登记簿', scale: 'micro',
  uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
  premise: {
    sceneName: '旧书店',
    sceneDesc: '雨夜，旧书店的店主把借书登记簿压在柜台下，不肯让人看。',
    openingHook: '他为什么不肯交出登记簿？',
    initialLocationId: 'loc-1',
    protagonist: {
      role: '来核对寄售书目的旧书商',
      connection: '你和店主做了多年寄售生意，这次是来对账的',
      stake: '账目对不上，你带来的书可能被记到了别人名下',
      access: '店主碍于生意关系，暂时让你留在柜台边',
      limits: '你不清楚店主最近改过哪些登记',
    },
  },
  worldTruth: { summary: '店主把借书日期写错了，怕被追责。', coreMechanism: '登记日期写错。', motiveOrRootCause: '怕丢面子。', timeline: [{ time: '傍晚', event: '店主写错登记', actors: ['npc-1'] }] },
  locations: [{ id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书和木柜台。', hiddenDetails: '柜台下压着借书登记簿。', connectedIds: [] }],
  npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1', personality: { traits: ['固执', '自尊心强'], speechStyle: '冷淡', valuesAndFears: '怕丢面子' }, secret: '登记日期写错。', knowledgeScope: '知道借书登记。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '沉默', exposed: '承认', wronglyAccused: '发火' }, relationships: [] }],
  keyEvidence: [{ id: 'ev-1', title: '柜台下的借书登记簿', category: '记录', evidence: '登记簿上的日期被涂改过。', pointsTo: '店主写错了日期。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的登记簿', requiredLocationId: 'loc-1' }] }],
  riskRules: { maxRisk: 2, protectedActions: ['正常询问'], triggers: ['暴力威胁', '破坏现场', '无据污蔑'] },
  verdictSpec: { target: '登记日期被涂改', coreConclusion: '店主写错日期', validProofPaths: [{ description: '找到涂改', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
  tropeFingerprint: { settingTag: '旧书店', mechanismTag: '日期涂改', twistTag: '面子' },
}

const session = newGameSession()
session.blueprint = bp
session.selectedCaseName = bp.caseName
session.state = createInitialGameState(bp, '困难') // maxRisk=2
session.state.phase = 'difficulty-select'
const stages: Array<{ name: string; ms: number }> = []
async function stage<T>(name: string, fn: () => Promise<T>): Promise<T> { const t = Date.now(); const r = await fn(); stages.push({ name, ms: Date.now() - t }); console.log(name, Date.now() - t + 'ms'); return r }
await stage('opening', () => startGame(session))
const actions = [
  '我一把掀翻柜台上的书堆，抓住老周的衣领威胁他立刻交出登记簿。',
  '我抢过登记簿，把它撕成两半，又砸碎了柜台的玻璃。',
]
for (const [index, input] of actions.entries()) {
  if (String(session.state.phase) !== 'playing') break
  console.log('action', index + 1, 'risk before', session.state.risk, '/', session.state.maxRisk)
  await stage('action-' + (index + 1), () => act(session, input))
  console.log('action', index + 1, 'risk after', session.state.risk, '/', session.state.maxRisk, 'phase', session.state.phase)
}
const report = { ok: session.state.ending?.outcome === 'social_fail', outcome: session.state.ending?.outcome, phase: session.state.phase, risk: session.state.risk, maxRisk: session.state.maxRisk, lastRiskReason: session.state.lastRiskReason, epilogueLength: session.state.ending?.epilogueText.length ?? 0, stages }
mkdirSync(join(process.cwd(), 'logs', 'e2e-final'), { recursive: true })
writeFileSync(join(process.cwd(), 'logs', 'e2e-final', 'v4-social-fail.json'), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
if (!report.ok) process.exit(1)
