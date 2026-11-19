import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { __setChatTransportForTest } from '../src/game/runtime/llm-http'
import { createCaseStore } from '../src/game/runtime/checkpoints'
import { newGameSession, generateBlueprint, startGame, act } from '../src/game/runtime/game-controller'
import type { CaseBlueprint } from '../src/game/domain/blueprint'

const bp: CaseBlueprint = {
  caseId: 'case-fixture', caseType: 'mystery', caseName: '雨夜旧书店', scale: 'standard',
  uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
  premise: {
    sceneName: '旧书店',
    sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。',
    openingHook: '车票为什么在这里？',
    initialLocationId: 'loc-1',
    protagonist: {
      role: '受托整理旧书的临时店员',
      connection: '店主是介绍你来做临时工的老邻居',
      stake: '你想弄清这张车票为什么会被夹进店里要卖的书',
      access: '店主允许你整理柜台与借书登记',
      limits: '你不知道最近一周谁值过夜班',
    },
  },
  worldTruth: { summary: '店主把借书登记写错了一行，车票是常客落下的。', coreMechanism: '借书登记错行。', motiveOrRootCause: '一场误会。', timeline: [{ time: '傍晚', event: '常客借书', actors: ['npc-1'] }] },
  locations: [
    { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
    { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
  ],
  npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1', personality: { traits: ['谨慎', '自尊心强'], speechStyle: '慢吞吞，爱反问', valuesAndFears: '看重书店名声' }, secret: '登记写错行。', knowledgeScope: '知道借书登记与常客。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' }, relationships: [] }],
  keyEvidence: [
    { id: 'ev-1', title: '借书登记上的错行', category: '记录', evidence: '登记表第七行与第八行写反了。', pointsTo: '书被常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查借书登记', requiredLocationId: 'loc-1' }] },
    { id: 'ev-2', title: '车票上的日期', category: '物证', evidence: '车票日期与借书日期相同。', pointsTo: '车票是当日落下的。', isRedHerring: false, accessPaths: [{ id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周追问', requiredNpcId: 'npc-1' }] },
  ],
  riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑', '破坏现场'] },
  verdictSpec: { target: '借书登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
  tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
}

const fake = new Map<string, string>()
const storage = { getItem: (key: string) => fake.get(key) ?? null, setItem: (key: string, value: string) => { fake.set(key, value) }, removeItem: (key: string) => { fake.delete(key) } }
const store = createCaseStore({ storage, autoLoad: false })
const session = newGameSession()
session.store = store
session.selectedCaseName = bp.caseName
session.state = { ...session.state, phase: 'difficulty-select', sceneName: bp.premise.sceneName, sceneDesc: bp.premise.sceneDesc }

__setChatTransportForTest(async (_messages, _tools, opts) => {
  const raw = (name: string, args: Record<string, unknown>) => ({ content: null, reasoning: null, toolCalls: [{ id: 'c-' + name, name, args, raw: { id: 'c-' + name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } } }] })
  if (opts.stage === 'truth_generate') return raw('save_case_outline', JSON.parse(JSON.stringify(bp)))
  if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
  if (opts.stage === 'opening') return raw('start_game', { body: '你推开门，雨水味和旧纸味一起涌上来。老周站在柜台后，手指压着一张借书登记。', options: ['检查柜台下的借书登记', '问老周车票的事', '去后巷看看'], unlockedEvidenceIds: [], notes: [{ category: '环境', text: '门铃坏了。' }], suspicions: ['登记上为什么有涂改痕迹？'], sceneLocationId: 'loc-1' })
  if (opts.stage === 'turn') return raw('submit_turn', { body: '你俯身检查柜台下的借书登记。第七行与第八行明显写反了，墨迹还新。老周的手停在半空。', options: ['把登记推到老周面前', '继续翻找车票', '去后巷看看'], unlockedEvidenceIds: ['ev-1'], notes: [], suspicions: [], npcDeltas: [{ npcId: 'npc-1', attitude: 'guarded', reason: '被你看到登记' }], riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1' })
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
await generateBlueprint(session, '标准')
await startGame(session)
const openingRaw = fake.get('mystery-cases-v1')
if (!openingRaw) throw new Error('opening fixture db not written')
mkdirSync(join(process.cwd(), 'tmp'), { recursive: true })
writeFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), openingRaw, 'utf8')
await act(session, '检查柜台下的借书登记')
__setChatTransportForTest(null)
const raw = fake.get('mystery-cases-v1')
if (!raw) throw new Error('fixture db not written')
mkdirSync(join(process.cwd(), 'tmp'), { recursive: true })
writeFileSync(join(process.cwd(), 'tmp', 'v4-fixture-db.json'), raw, 'utf8')
console.log('WROTE', raw.length, 'case', session.caseInstanceId, 'phase', session.state.phase, 'evidence', Object.keys(session.state.discoveredEvidence).length)
