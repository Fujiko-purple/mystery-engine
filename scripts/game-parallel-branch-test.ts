/**
 * 分支级并行生成测试。
 *
 * 场景：同一个案件的两条分支同时发行动，两条任务各自流式、各自落盘、互不串扰。
 *
 * 覆盖：
 * - 同一分支不允许并发第二次（第二次直接返回，不重复发请求）；
 * - 切到 B 分支时 A 仍在跑：busy（当前视图）为 false，busyBranchIds 仍包含 A；
 * - 两条分支同时完成后，各自都多出一回合、正文来自各自的响应；
 * - 收尾后 busy / busyBranchIds 归零。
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
    caseId: 'case-parallel', caseType: 'mystery', caseName: '并行测试案', scale: 'standard',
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

function memoryStorage() {
  const fake = new Map<string, string>()
  return { getItem: (k: string) => fake.get(k) ?? null, setItem: (k: string, v: string) => { fake.set(k, v) }, removeItem: (k: string) => { fake.delete(k) } }
}

/** 每条分支的 turn 请求进来时自己登记一个 deferred，测试自己控制谁先返回。 */
const waiting: Array<{ runId: string; resolve: (body: string) => void }> = []
/** 夹具准备阶段不挂起，进入并行场景后才由测试控制放行。 */
let gating = false

async function waitForTurn(runId: string, timeoutMs = 2000): Promise<(body: string) => void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const index = waiting.findIndex((item) => item.runId === runId)
    if (index >= 0) {
      const [entry] = waiting.splice(index, 1)
      return entry.resolve
    }
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error('等待分支请求超时：' + runId)
}

__setChatTransportForTest(async (_messages, _tools, opts) => {
  const raw = (name: string, args: Record<string, unknown>) => ({
    content: null, reasoning: null,
    toolCalls: [{ id: 'call-' + name, name, args, raw: { id: 'call-' + name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } } }],
  })
  if (opts.stage === 'truth_generate') return raw('save_case_outline', JSON.parse(JSON.stringify(bp)))
  if (opts.stage === 'truth_review') return { content: '审查结论:PASS\n修改意见:', reasoning: null, toolCalls: [] }
  if (opts.stage === 'opening') {
    return raw('start_game', { body: '开场正文。', options: ['检查登记', '问老周', '去后巷'], unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1' })
  }
  if (opts.stage === 'state_sync') return { content: '{}', reasoning: null, toolCalls: [] }
  if (opts.stage === 'turn') {
    const runId = String(opts.turnId ?? '').split(':')[0]
    // 并行场景里所有 turn 请求都挂起，等测试放行，这样才能验证两条分支真的同时在跑
    const body = gating
      ? await new Promise<string>((resolve) => { waiting.push({ runId, resolve }) })
      : '准备阶段的正文。'
    return raw('submit_turn', {
      body, options: ['继续观察', '问老周', '查看登记'],
      unlockedEvidenceIds: [], notes: [], suspicions: [], npcDeltas: [], riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1',
    })
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})

const store = createCaseStore({ storage: memoryStorage(), autoLoad: false })
const base = newGameSession()
base.store = store
base.selectedCaseName = bp.caseName
base.state = { ...base.state, phase: 'difficulty-select', sceneName: bp.premise.sceneName, sceneDesc: bp.premise.sceneDesc }
await generateBlueprint(base, '标准')
await startGame(base)
await act(base, '行动一')
gating = true

// 从开场前的检查点分叉出第二、第三条分支（互不依赖）
const forkPoint = base.checkpoints[0].turnId
const forked = branchFromCheckpoint(base, forkPoint, '并行分支B')
const forkedC = branchFromCheckpoint(base, forkPoint, '并行分支C')
// 回到第一分支（base 是原分支的 session，store 的 activeBranch 已被 in 分支改过，这里显式切回）
const branchA = base.branchId!
const branchB = forked.branchId!
const branchC = forkedC.branchId!
store.switchBranch(base.caseInstanceId!, branchA)

console.log('\n=== 1. 两条分支同时发行动 ===')
useGameStore.setState({ session: { ...base, branchId: branchA } })
const runIdA = useGameStore.getState().session.runId
const pendingA = useGameStore.getState().act('行动 A')
const releaseA = await waitForTurn(runIdA)
check('A 分支开始后 busy=true', useGameStore.getState().busy)
check('busyBranchIds 含 A', useGameStore.getState().busyBranchIds.includes(branchA))

// 切到 B：A 仍在后台跑，当前视图不该显示为生成中
useGameStore.getState().loadCase(base.caseInstanceId!, branchB)
check('切到 B 后 busy=false（B 没有任务）', useGameStore.getState().busy === false)
check('busyBranchIds 仍含 A', useGameStore.getState().busyBranchIds.includes(branchA))
const runIdB = useGameStore.getState().session.runId
const pendingB = useGameStore.getState().act('行动 B')
const releaseB = await waitForTurn(runIdB)
check('B 分支也开始后 busy=true', useGameStore.getState().busy)
check('两条分支都在跑', useGameStore.getState().busyBranchIds.length === 2, JSON.stringify(useGameStore.getState().busyBranchIds))

// 第三条分支 C 也发一条（切过去发，和 A、B 同时在线）
useGameStore.getState().loadCase(base.caseInstanceId!, branchC)
const runIdC = useGameStore.getState().session.runId
const pendingC = useGameStore.getState().act('行动 C')
const releaseC = await waitForTurn(runIdC)
check('三条分支同时在跑', useGameStore.getState().busyBranchIds.length === 3, JSON.stringify(useGameStore.getState().busyBranchIds))
check('当前视图（C）busy=true', useGameStore.getState().busy === true)

console.log('\n=== 2. 同一分支不允许重复并发 ===')
const duplicate = useGameStore.getState().act('重复请求')
await new Promise((r) => setTimeout(r, 20))
check('重复请求被忽略（不新增任务）', useGameStore.getState().busyBranchIds.length === 3)
await duplicate

console.log('\n=== 3. 分别放行两条响应 ===')
releaseC('C 分支的正文：他把登记本翻到最后一页。')
await pendingC
releaseB('B 分支的正文：她在洗手间门口停下。')
await pendingB
releaseA('A 分支的正文：他站在吧台后没有动。')
await pendingA
await new Promise((r) => setTimeout(r, 50))
check('两条任务都收尾，busy=false', useGameStore.getState().busy === false)
check('busyBranchIds 清空', useGameStore.getState().busyBranchIds.length === 0)

console.log('\n=== 4. 各自落盘，正文不串 ===')
const caseId = base.caseInstanceId!
const branches = store.listBranches(caseId)
check('案件现在有 3 条分支', branches.length === 3, String(branches.length))
const cpA = store.getCheckpoints(caseId, branchA)
const cpB = store.getCheckpoints(caseId, branchB)
check('A 分支在原有 2 个快照上多出 1 个', cpA.length === 3, String(cpA.length))
check('B 分支从开场分叉后多出 1 个', cpB.length === 2, String(cpB.length))
const aBranch = store.getBranch(caseId, branchA)
const bBranch = store.getBranch(caseId, branchB)
const lastOf = (branch: { transcript: Array<{ narratorBody?: string }> }): string => branch.transcript[branch.transcript.length - 1]?.narratorBody ?? ''
check('A 分支正文来自 A 的响应', lastOf(aBranch).includes('吧台后没有动'), lastOf(aBranch))
check('B 分支正文来自 B 的响应', lastOf(bBranch).includes('洗手间门口停下'), lastOf(bBranch))
check('A 分支没有混入 B 的正文', !lastOf(aBranch).includes('洗手间'))
check('B 分支没有混入 A 的正文', !lastOf(bBranch).includes('吧台后'))
const cBranch = store.getBranch(caseId, branchC)
check('C 分支多出 1 个快照', store.getCheckpoints(caseId, branchC).length === 2, String(store.getCheckpoints(caseId, branchC).length))
check('C 分支正文来自 C 的响应', lastOf(cBranch).includes('最后一页'), lastOf(cBranch))
check('C 分支没有混入 A/B 的正文', !lastOf(cBranch).includes('吧台后') && !lastOf(cBranch).includes('洗手间'))

__setChatTransportForTest(null)
console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }