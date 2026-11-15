/**
 * HumanGate / truth resume 游戏生命周期测试(纯逻辑,不调真实 API)
 * 运行:npx tsx scripts/truth-gate-test.ts
 *
 * 覆盖:
 * 1. truth_confirm 阶段元数据 + 默认停用;
 * 2. truthResumePhaseError 阶段校验;
 * 3. 暂停快照 JSON round-trip / 损坏清理(注入 storage);
 * 4. 启用 truth_confirm 后 generateTruth 暂停,resumeGenerateTruth(accept) 继续审查并返回真相;
 * 5. 取消 decision 由 truth executor 处理,返回业务错误;
 * 6. store.chooseDifficulty 暂停写快照 + restore/cancel 生命周期。
 */

import { newSession, generateTruth, resumeGenerateTruth } from '../src/engine/game'
import { createInitialState } from '../src/engine/state'
import { __setChatTransportForTest, type ChatResult } from '../src/engine/llm'
import type { CaseTruth } from '../src/engine/types'
import {
  createDefaultPipeline,
  getPipelineNode,
  savePipelineTopology,
  setPipelineNodeEnabled,
} from '../src/governance/stage-registry'
import { getStageDef } from '../src/governance/stage-catalog'
import {
  TRUTH_PAUSE_STORAGE_KEY,
  clearTruthPauseSnapshot,
  loadTruthPauseSnapshot,
  parseTruthPauseSnapshot,
  saveTruthPauseSnapshot,
  serializeTruthPauseSnapshot,
  truthResumePhaseError,
  type TruthPauseStorage,
} from '../src/engine/pipeline-protocol'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + ' ' + detail)
  }
}

type ToolCallResult = ChatResult['toolCalls'][number]

function call(name: string, args: Record<string, unknown>, id: string): ToolCallResult {
  return {
    id,
    name,
    args,
    raw: { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
  }
}

function reply(content: string | null, toolCalls: ToolCallResult[] = []): ChatResult {
  return { content, reasoning: null, toolCalls }
}

function memoryStorage(initial: Record<string, string> = {}): TruthPauseStorage & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
    dump: () => Object.fromEntries(map),
  }
}

const truth: CaseTruth = {
  caseType: 'murder',
  caseName: '雾港旧灯塔',
  premise: '守塔人深夜失踪,灯塔却照常亮起。',
  truth: '建筑师程砚利用灯塔透镜聚焦月光,配合潮汐制造延时机关,伪造了守塔人坠海的假象。',
  keyEvidence: [
    { id: 'ev-lens', evidence: '灯塔透镜上有新鲜折痕', pointsTo: '有人转动过透镜' },
    { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录' },
    { id: 'ev-testimony', evidence: '老陈说昨夜无人靠近灯塔', pointsTo: '老陈在替人隐瞒' },
  ],
  npcs: [
    { name: '程砚', identity: '建筑师' },
    { name: '老陈', identity: '守塔人' },
  ],
  murderer: { identity: '程砚', motive: '掩盖工程事故' },
  method: { trick: '利用透镜与潮汐制造延时机关' },
}

function makePausedSession() {
  const session = newSession()
  session.state = {
    ...createInitialState(),
    phase: 'difficulty-select',
    caseName: truth.caseName,
    sceneName: truth.caseName,
    sceneDesc: '雾港的旧灯塔立在礁石上。',
  }
  return session
}

function installTransport(counter: { reviewCalls: number }): void {
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage === 'truth_generate') {
      return reply(null, [call('save_case_outline', { ...truth } as unknown as Record<string, unknown>, 'truth-1')])
    }
    if (opts.stage === 'truth_review') {
      counter.reviewCalls++
      return reply('审查结论:PASS\n修改意见:', [])
    }
    throw new Error('不应调用其他阶段: ' + opts.stage)
  })
}

function installResumeTransport(counter: { reviewCalls: number; openingCalls: number }): void {
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage === 'truth_review') {
      counter.reviewCalls++
      return reply('审查结论:PASS\n修改意见:', [])
    }
    if (opts.stage === 'opening') {
      counter.openingCalls++
      if (counter.openingCalls === 1) {
        return reply(
          '雾港的夜雾贴着礁石漫上来,灯塔的铜门在风里轻轻作响。你踏进塔内,看见旋梯扶手上凝着一层盐霜,透镜室里传来细微的金属摩擦声。老陈站在阴影里,手里攥着一串生锈的钥匙,眼神躲闪。',
          [
            call('start_game', { difficulty: '标准', sceneName: truth.caseName, sceneDesc: '雾港旧灯塔' }, 'start-1'),
            call('set_options', { options: [{ text: '调查灯塔透镜', cost: 1 }, { text: '询问老陈昨夜的动向', cost: 1 }] }, 'opts-1'),
          ],
        )
      }
      return reply('你沿着旋梯向上,每一步都能听见潮水在塔壁外回响。透镜上的裂痕像一道细白的闪电,值班日志的缺口还留着新鲜纸屑。老陈低声说昨夜没人上塔,可他的袖口沾着同样的盐霜。', [])
    }
    throw new Error('恢复流程不应调用其他阶段: ' + opts.stage)
  })
}

async function capturePause(session: ReturnType<typeof newSession>): Promise<{ message: string; paused: boolean }> {
  try {
    await generateTruth(session, '标准', '')
    return { message: '', paused: false }
  } catch (e) {
    return { message: e instanceof Error ? e.message : String(e), paused: !!session.pipelinePause }
  }
}

async function main() {
  console.log('========== 真相 HumanGate 生命周期测试 ==========\n')

  console.log('── 1. 阶段元数据 / 默认拓扑 ──')
  const def = createDefaultPipeline()
  const confirm = getPipelineNode(def, 'truth_confirm')
  const confirmDef = getStageDef('truth_confirm')
  check('truth_confirm 注册为真相段人类阶段', !!confirmDef && confirmDef.name === '真相确认' && confirmDef.kind === 'human' && confirmDef.segment === 'truth' && confirmDef.executor === 'truth' && confirmDef.runtime === true && confirmDef.promptId === '' && confirmDef.removable === true, JSON.stringify(confirmDef))
  check('truth_confirm 默认停用', confirm?.enabled === false, JSON.stringify(confirm))
  check('默认流程顺序保持旧行为(闸门插在审查前)', def.nodes.map((n) => n.stageId).join(',') === 'scene_generate,scene_select,truth_generate,truth_confirm,truth_review,truth_revise,opening,turn,reasoning,accuse,archive', def.nodes.map((n) => n.stageId).join(','))

  console.log('\n── 2. 阶段校验 / 暂停协议 ──')
  check('difficulty-select 可恢复', truthResumePhaseError('difficulty-select') === null)
  check('playing 拒绝恢复', /不能恢复/.test(truthResumePhaseError('playing') ?? ''), String(truthResumePhaseError('playing')))
  const snapshotStorage = memoryStorage()
  const fakeSession = makePausedSession()
  fakeSession.pipelinePause = {
    checkpoint: {
      version: 1, runId: 'pipe-test', topologyFingerprint: 'fp', status: 'waiting', waitingAt: 'truth_confirm',
      gate: { nodeId: 'truth_confirm', stageId: 'truth_confirm', title: '确认案件真相', input: 'choice', createdAt: 1 },
      visited: ['truth_generate', 'truth_confirm'], vars: { truth }, results: {}, startedAt: 1, updatedAt: 2,
    },
    gate: { nodeId: 'truth_confirm', stageId: 'truth_confirm', title: '确认案件真相', input: 'choice', createdAt: 1 },
  }
  const rawSnapshot = serializeTruthPauseSnapshot(fakeSession, 123)
  check('快照 JSON 含 state/messages/runId/turnSeq/gate/pausedAt/checkpoint', !!rawSnapshot && ['state', 'messages', 'runId', 'turnSeq', 'gate', 'pausedAt', 'checkpoint'].every((key) => key in JSON.parse(rawSnapshot)), String(rawSnapshot?.slice(0, 100)))
  check('快照 round-trip 保留 checkpoint/gate', parseTruthPauseSnapshot(rawSnapshot)?.checkpoint.runId === 'pipe-test' && parseTruthPauseSnapshot(rawSnapshot)?.gate.stageId === 'truth_confirm')
  check('save/load 可注入 storage', saveTruthPauseSnapshot(fakeSession, snapshotStorage, 456) && loadTruthPauseSnapshot(snapshotStorage)?.pausedAt === 456)
  snapshotStorage.setItem(TRUTH_PAUSE_STORAGE_KEY, '{broken')
  check('损坏快照清理并返回 null', loadTruthPauseSnapshot(snapshotStorage) === null && snapshotStorage.getItem(TRUTH_PAUSE_STORAGE_KEY) === null)

  console.log('\n── 3. generateTruth 暂停 + resume(accept) ──')
  const memory = memoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: memory, configurable: true })
  const enabled = setPipelineNodeEnabled(def, 'truth_confirm', true)
  savePipelineTopology(enabled)
  const counter = { reviewCalls: 0 }
  installTransport(counter)
  const session = makePausedSession()
  const pause = await capturePause(session)
  check('启用后 generateTruth 不再以“正常完成”继续开局,而是保留可恢复暂停点', pause.paused && /确认案件真相/.test(pause.message), pause.message)
  check('session.pipelinePause 存在', !!session.pipelinePause)
  check('gate.stageId=truth_confirm', session.pipelinePause?.gate.stageId === 'truth_confirm', JSON.stringify(session.pipelinePause?.gate))
  check('gate 标题/输入/选项符合约定', session.pipelinePause?.gate.title === '确认案件真相' && session.pipelinePause?.gate.input === 'choice' && session.pipelinePause?.gate.options?.map((o) => o.id).join(',') === 'accept,cancel', JSON.stringify(session.pipelinePause?.gate))
  check('gate 描述含 premise 与证据条数', String(session.pipelinePause?.gate.description ?? '').includes(truth.premise) && String(session.pipelinePause?.gate.description ?? '').includes('3'), String(session.pipelinePause?.gate.description))
  check('gate.context 可序列化', JSON.parse(JSON.stringify(session.pipelinePause?.gate.context)).keyEvidenceCount === 3)
  const resumed = await resumeGenerateTruth(session, { action: 'submit', input: 'accept' })
  check('accept 后继续审查并完成真相', resumed.caseName === truth.caseName && counter.reviewCalls === 1, `${resumed.caseName}/${counter.reviewCalls}`)
  check('accept 后清空暂停点', session.pipelinePause === undefined)

  console.log('\n── 4. resume(cancel) 业务语义 ──')
  const cancelSession = makePausedSession()
  await capturePause(cancelSession)
  let cancelMessage = ''
  try {
    await resumeGenerateTruth(cancelSession, { action: 'cancel' })
  } catch (e) {
    cancelMessage = e instanceof Error ? e.message : String(e)
  }
  check('cancel 返回 truth executor 的失败文案', cancelMessage === '玩家取消了真相确认', cancelMessage)
  check('cancel 后清空暂停点', cancelSession.pipelinePause === undefined)

  console.log('\n── 5. store 暂停快照 / resume / restore / cancel ──')
  const { useGameStore } = await import('../src/store')
  const storeSession = makePausedSession()
  useGameStore.setState({
    session: storeSession,
    busy: false, error: null, history: [], archive: [], archived: false, endingOpen: false,
    pendingDifficulty: null, caseInstanceId: null, branchId: null, caseSceneDesc: null,
  })
  installTransport(counter)
  await useGameStore.getState().chooseDifficulty('标准')
  const pausedStore = useGameStore.getState()
  check('chooseDifficulty 暂停后进入 difficulty-select 且不 busy', pausedStore.session.state.phase === 'difficulty-select' && !pausedStore.busy && !!pausedStore.session.pipelinePause, JSON.stringify({ phase: pausedStore.session.state.phase, busy: pausedStore.busy }))
  check('chooseDifficulty 写入 localStorage 暂停快照', !!memory.getItem(TRUTH_PAUSE_STORAGE_KEY), String(memory.getItem(TRUTH_PAUSE_STORAGE_KEY)?.slice(0, 80)))

  const resumeCounter = { reviewCalls: 0, openingCalls: 0 }
  installResumeTransport(resumeCounter)
  await useGameStore.getState().resumeTruth({ action: 'submit', input: 'accept' })
  const afterResume = useGameStore.getState()
  check('store.resumeTruth 复用建案/开场后半段', afterResume.session.state.phase === 'playing' && !!afterResume.caseInstanceId && !!afterResume.branchId, JSON.stringify({ phase: afterResume.session.state.phase, caseId: afterResume.caseInstanceId }))
  check('store.resumeTruth 成功清理暂停点/快照/待办难度', afterResume.session.pipelinePause === undefined && memory.getItem(TRUTH_PAUSE_STORAGE_KEY) === null && afterResume.pendingDifficulty === null)

  // 第二个暂停周期:验证刷新恢复 + 取消
  const restoreSession = makePausedSession()
  useGameStore.setState({ session: restoreSession, busy: false, error: null, history: [], pendingDifficulty: null, caseInstanceId: null, branchId: null })
  installTransport(counter)
  await useGameStore.getState().chooseDifficulty('标准')
  useGameStore.setState({ session: newSession(), busy: false, error: null, pendingDifficulty: null, history: [] })
  check('restoreTruthPause 恢复暂停会话', useGameStore.getState().restoreTruthPause() === true && useGameStore.getState().session.state.phase === 'difficulty-select' && !!useGameStore.getState().session.pipelinePause)
  useGameStore.getState().cancelTruthPause()
  check('cancelTruthPause 清暂停点与快照且保持 difficulty-select', useGameStore.getState().session.pipelinePause === undefined && useGameStore.getState().session.state.phase === 'difficulty-select' && memory.getItem(TRUTH_PAUSE_STORAGE_KEY) === null)

  clearTruthPauseSnapshot(memory)
  __setChatTransportForTest(null)
  console.log(`\n========== 结果: ${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  __setChatTransportForTest(null)
  console.error('\n❌ 测试异常:', e?.stack ?? e)
  process.exit(1)
})
