/**
 * 「在继承来的回复上重新生成」回归测试。
 *
 * 背景：分支只保存「分叉点及之后」的快照，所以新分支里被继承来的回复
 * 在本地 checkpoints 数组里找不到，旧代码会直接报「缺少可回溯的检查点」。
 * 这里锁两件事：
 * 1) 控制器能拿整案里的快照再分叉（branchFromCheckpoint 支持外部快照）；
 * 2) 在分支里点「重新生成」继承来的回复，真的会新开分支并跑出一回合（store 级）。
 */

import { __setChatTransportForTest } from '../src/game/runtime/llm-http'
import { createCaseStore } from '../src/game/runtime/checkpoints'
import { newGameSession, generateBlueprint, startGame, act, branchFromCheckpoint } from '../src/game/runtime/game-controller'
import { useGameStore } from '../src/game/store'
import type { CaseBlueprint } from '../src/game/domain/blueprint'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

function fixtureBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-regen', caseType: 'mystery', caseName: '回归案件', scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店', sceneDesc: '雨夜。', openingHook: '车票为什么在这里？', initialLocationId: 'loc-1',
      protagonist: { role: '临时店员', connection: '老邻居介绍', stake: '弄清车票', access: '可以整理柜台', limits: '不知道夜班安排' },
    },
    worldTruth: { summary: '登记写错行。', coreMechanism: '登记错行。', motiveOrRootCause: '误会。', timeline: [{ time: '傍晚', event: '常客借书', actors: ['npc-1'] }] },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书。', hiddenDetails: '柜台下有登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水。', hiddenDetails: '收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{ id: 'npc-1', name: '老周', publicIdentity: '店主', initialLocationId: 'loc-1', personality: { traits: ['谨慎'], speechStyle: '慢', valuesAndFears: '名声' }, secret: '登记写错行。', knowledgeScope: '登记。', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '搓手', exposed: '承认', wronglyAccused: '赶人' }, relationships: [] }],
    keyEvidence: [{ id: 'ev-1', title: '登记错行', category: '记录', evidence: '第七行与第八行写反。', pointsTo: '常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查登记', requiredLocationId: 'loc-1' }] }],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑'] },
    verdictSpec: { target: '登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

const bp = fixtureBlueprint()
let turnNo = 0

function installTransport(): void {
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    const raw = (name: string, args: Record<string, unknown>) => ({
      content: null,
      reasoning: null,
      toolCalls: [{ id: 'call-' + name, name, args, raw: { id: 'call-' + name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } } }],
    })
    if (opts.stage === 'truth_generate') return raw('save_case_outline', JSON.parse(JSON.stringify(bp)))
    if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
    if (opts.stage === 'opening') {
      return raw('start_game', {
        body: '开场正文：雨水顺着门缝漫进来。',
        options: ['检查登记', '问老周', '去后巷'],
        unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1',
      })
    }
    turnNo += 1
    return raw('submit_turn', {
      body: '重跑出来的第 ' + turnNo + ' 段正文。',
      options: ['继续观察', '问老周', '查看登记'],
      unlockedEvidenceIds: ['ev-1'], notes: [], suspicions: [], npcDeltas: [], riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1',
    })
  })
}

function memoryStorage() {
  const fake = new Map<string, string>()
  return { getItem: (k: string) => fake.get(k) ?? null, setItem: (k: string, v: string) => { fake.set(k, v) }, removeItem: (k: string) => { fake.delete(k) } }
}

async function playingSession() {
  const store = createCaseStore({ storage: memoryStorage(), autoLoad: false })
  const session = newGameSession()
  session.store = store
  session.selectedCaseName = bp.caseName
  session.state = { ...session.state, phase: 'difficulty-select', sceneName: bp.premise.sceneName, sceneDesc: bp.premise.sceneDesc }
  await generateBlueprint(session, '标准')
  await startGame(session)
  await act(session, '行动一')
  await act(session, '行动二')
  return session
}

console.log('\n=== 1. 分叉继承完整家谱（分叉点之前的快照一起复制）===')
installTransport()
const session = await playingSession()
const actions = session.transcript.filter((entry) => entry.stepType === 'action')
check('根分支有两回合行动', actions.length === 2, String(actions.length))
check('根分支有开场 + 两回合快照', session.checkpoints.length === 3, String(session.checkpoints.length))
const forked = branchFromCheckpoint(session, actions[1].turnId, '测试分支')
check('新分支继承全部快照', forked.checkpoints.length === session.checkpoints.length, forked.checkpoints.length + ' vs ' + session.checkpoints.length)
check('被继承来的回复也在新分支快照里', forked.checkpoints.some((cp) => cp.turnId === actions[0].turnId))
check('新分支状态仍是分叉点那份', forked.state.turnCount === 2, String(forked.state.turnCount))
check('新分支对话与根分支等长', forked.transcript.length === session.transcript.length)

console.log('\n=== 2. 从分叉点再往前分叉（继承来的快照也能用）===')
let branched: ReturnType<typeof branchFromCheckpoint> | null = null
let branchError = ''
try { branched = branchFromCheckpoint(forked, actions[0].turnId, '继承回复分支') } catch (error) { branchError = error instanceof Error ? error.message : String(error) }
check('能基于继承来的快照开新分支', !!branched, branchError)
check('新分支回到那条回复之前', !!branched && branched.transcript.length === 2, String(branched?.transcript.length))
check('它的快照也带上了开场', !!branched && branched.checkpoints.length === 2, String(branched?.checkpoints.length))

console.log('\n=== 3. 老数据兼容：只有分叉点一个快照的分支仍可重新生成 ===')
installTransport()
const legacySession = await playingSession()
const legacyActions = legacySession.transcript.filter((entry) => entry.stepType === 'action')
const legacy = branchFromCheckpoint(legacySession, legacyActions[1].turnId, '旧式分支')
// 模拟升级前建出来的分支：库里只留分叉点那一个快照
const liveBranch = legacy.store.getBranch(legacy.caseInstanceId!, legacy.branchId!)
liveBranch.checkpoints.splice(0, liveBranch.checkpoints.length - 1)
legacy.checkpoints = [...liveBranch.checkpoints]
check('模拟出「只有 1 个快照」的旧分支', legacy.checkpoints.length === 1, String(legacy.checkpoints.length))
const predecessor = legacy.store.findPredecessorOfTurn(legacy.caseInstanceId!, legacyActions[1].turnId)
check('能在别的分支里找到它的前一份快照', !!predecessor)

console.log('\n=== 3b. 启动时的一次性修复把旧分支的祖先快照补回来 ===')
installTransport()
const repairSession = await playingSession()
const repairActions = repairSession.transcript.filter((entry) => entry.stepType === 'action')
const legacyForRepair = branchFromCheckpoint(repairSession, repairActions[1].turnId, '待修分支')
const liveRepair = legacyForRepair.store.getBranch(legacyForRepair.caseInstanceId!, legacyForRepair.branchId!)
liveRepair.checkpoints.splice(0, liveRepair.checkpoints.length - 1)
const repairedCount = legacyForRepair.store.repairBranchAncestry()
check('修复补回了祖先快照', repairedCount.checkpoints === 2, JSON.stringify(repairedCount))
check('补回的份数按父子顺序排在前面', liveRepair.checkpoints.map((cp) => cp.turnId).join(',') === repairSession.checkpoints.map((cp) => cp.turnId).join(','))
check('修复是幂等的', legacyForRepair.store.repairBranchAncestry().checkpoints === 0)

console.log('\n=== 4. store.regenerateTurn：在这条旧分支上重跑最后一回合 ===')
useGameStore.setState({ session: legacy })
const beforeBranches = Object.keys(legacy.store.getCase(legacy.caseInstanceId!)!.branches).length
let regenError = ''
try {
  await useGameStore.getState().regenerateTurn(legacyActions[1].turnId)
} catch (error) {
  regenError = error instanceof Error ? error.message : String(error)
}
const state = useGameStore.getState()
check('不再报「缺少可回溯的检查点」', !String(state.error ?? '').includes('检查点'), String(state.error ?? regenError))
check('确实新开了一条分支', Object.keys(state.session.store.getCase(state.session.caseInstanceId!)!.branches).length > beforeBranches)
check('新分支里多出一回合正文', (state.session.transcript[state.session.transcript.length - 1]?.narratorBody ?? '').includes('重跑出来的第'))
check('没有留下业务错误（只允许本地存储类提示）', !state.error || String(state.error).includes('本地存储'), String(state.error ?? ''))


__setChatTransportForTest(null)
console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }