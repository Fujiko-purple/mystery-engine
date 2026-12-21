/**
 * V4 运行时：回合事务 + CaseInstance 检查点持久化 确定性测试（纯逻辑，不调 API、不碰网络）
 * 运行：npx tsx scripts/v4-checkpoint-test.ts
 *
 * 覆盖：
 * 1. 事务：快照白名单/深拷贝/不可序列化字段/回滚恢复/幂等/提交不可回滚/同步与异步包裹/嵌套拒绝
 * 2. 建案：聚合键、根分支、manifest 归一化、落盘键
 * 3. 追加：journalSeq/stateSeq 指针、非叙事步骤、重复/未知父/串案蓝图拒绝
 * 4. 分支：任意 checkpoint fork、分支独立、父分支不受影响、孙分支链、切换活跃分支
 * 5. 导出/导入：roundtrip、重复导入、非法 payload
 * 6. 损坏隔离：单条损坏跳过、引用越界跳过、整段损坏保留原文件、防覆盖守卫
 * 7. 持久化体积：长正文只存一份、蓝图只存一份、checkpoint 不存 gameState
 * 8. state 去重 + 刷新重建：transcript 由 seqs 回填、gameState 由 stateSeq 回填
 * 9. V4 类型字段：无 AP/final-call、枚举合法、manifest 字段齐全
 */

import type { CaseBlueprint } from '../src/game/domain/blueprint'
import { resolvePendingRestore } from '../src/game/runtime/pending-state'
import { getBrowserStorage, readJson, readRaw, removeRaw, writeJson, writeRaw } from '../src/game/runtime/browser-storage'
import { defaultUiTerminology } from '../src/game/domain/blueprint'
import type { CheckpointStepType, RunManifest, TurnCheckpoint } from '../src/game/domain/checkpoint'
import { BRANCH_STATUSES, CHECKPOINT_STEP_TYPES } from '../src/game/domain/checkpoint'
import type { GameState } from '../src/game/domain/state'
import { createInitialGameState } from '../src/game/domain/state'
import type { TranscriptEntry, TranscriptStepType } from '../src/game/domain/transcript'
import { TRANSCRIPT_STEP_TYPES } from '../src/game/domain/transcript'
import type { TurnTransactionSession } from '../src/game/runtime/transaction'
import {
  TRANSACTION_NON_SERIALIZABLE_FIELDS,
  TRANSACTION_SNAPSHOT_FIELDS,
  TransactionError,
  beginTransaction,
  commit,
  rollback,
  runInTransaction,
} from '../src/game/runtime/transaction'
import type { StorageLike } from '../src/game/runtime/checkpoints'
import { CaseStore, StoreError, CASE_STORAGE_KEY } from '../src/game/runtime/checkpoints'
import { importCaseFromText } from '../src/game/ui/import-case'

let pass = 0
let fail = 0

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + (detail ? '  ' + detail : ''))
  }
}

function hasKey(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function json(value: unknown): string {
  return JSON.stringify(value)
}

function errorCode(error: unknown): string {
  if (error instanceof TransactionError) return 'tx:' + error.code
  if (error instanceof StoreError) return 'store:' + error.code
  return error instanceof Error ? 'error:' + error.message : 'unknown'
}

function section(title: string): void {
  console.log('\n── ' + title + ' ──')
}

/* ------------------------------------------------------------------ */
/* 夹具                                                                */
/* ------------------------------------------------------------------ */

const BLUEPRINT_SENTINEL = '蓝图真相-只应存一份'

const blueprint: CaseBlueprint = {
  caseId: 'case-v4-ckpt',
  caseType: 'murder',
  caseName: '事务与分支测试案',
  uiTerminology: defaultUiTerminology('murder'),
  premise: {
    sceneName: '旧钟楼',
    sceneDesc: '钟摆停在三点十七分。',
    openingHook: '有人把钟拨停了。',
    initialLocationId: 'loc-1',
    caseName: '事务与分支测试案',
  },
  worldTruth: {
    summary: BLUEPRINT_SENTINEL,
    coreMechanism: '用钟摆卡住门闩制造密室',
    motiveOrRootCause: '掩盖账目',
    timeline: [{ time: '凌晨三点', event: '钟被拨停', actors: ['守钟人'] }],
  },
  locations: [
    { id: 'loc-1', name: '钟楼底层', publicDesc: '一张工作台。', hiddenDetails: '抽屉夹层有账本', connectedIds: ['loc-2'] },
    { id: 'loc-2', name: '钟楼顶层', publicDesc: '钟摆在风里晃。', hiddenDetails: '摆锤上有新划痕', connectedIds: ['loc-1'] },
  ],
  npcs: [],
  keyEvidence: [
    {
      id: 'ev-1',
      title: '被拨停的钟',
      category: '物证',
      evidence: '钟摆被卡在三点十七分。',
      pointsTo: '有人刻意制造时间错觉',
      isRedHerring: false,
      accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查钟摆' }],
    },
  ],
  riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑'] },
  verdictSpec: {
    target: '守钟人',
    coreConclusion: '他为了让账目消失而停钟',
    validProofPaths: [{ description: '账本 + 停钟', requiredEvidenceIds: ['ev-1'] }],
    minEvidenceFloor: 1,
  },
  tropeFingerprint: { settingTag: '钟楼', mechanismTag: '时间错觉', twistTag: '账目' },
}

function makeManifest(runId: string, caseInstanceId = ''): RunManifest {
  return {
    runId,
    caseInstanceId,
    engineVersion: '0.0.0-test',
    provider: 'test-provider',
    model: 'test-model',
    routingSnapshot: { turn: 'test-model' },
    promptHashes: { turn: 'hash-turn' },
    schemaHashes: { submit_turn: 'hash-schema' },
    topologyHash: 'topo-hash',
    blueprintHash: 'blueprint-hash',
    createdAt: '2026-11-16T00:00:00.000Z',
  }
}

class FakeStorage implements StorageLike {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
}

class CountingStorage extends FakeStorage {
  writes = 0
  override setItem(key: string, value: string): void {
    this.writes++
    super.setItem(key, value)
  }
}

class FailingStorage extends FakeStorage {
  failNext = false
  override setItem(key: string, value: string): void {
    if (this.failNext) throw new Error('QuotaExceededError: simulated')
    super.setItem(key, value)
  }
}

let turnSeq = 0

function transcriptEntry(
  turnId: string,
  stepType: TranscriptStepType,
  playerInput: string,
  narratorBody: string,
): TranscriptEntry {
  turnSeq += 1
  return {
    turnId,
    stepType,
    turnSeq,
    playerInput,
    narratorBody,
    timestamp: new Date(Date.UTC(2026, 10, 16, 12, 0, turnSeq)).toISOString(),
  }
}

function checkpointFor(
  turnId: string,
  stepType: CheckpointStepType,
  turnNumber: number,
  state: GameState,
  parentTurnId: string | null = null,
  actionSummary = '',
): TurnCheckpoint {
  return {
    turnId,
    parentTurnId,
    stepType,
    turnNumber,
    actionSummary,
    gameState: state,
    transcriptLength: 0,
    createdAt: new Date(Date.UTC(2026, 10, 16, 12, 0, turnNumber)).toISOString(),
  }
}

function freshState(): GameState {
  return createInitialGameState(blueprint, '标准')
}

/* ------------------------------------------------------------------ */
/* 1. 事务                                                             */
/* ------------------------------------------------------------------ */

function makeSession(): TurnTransactionSession {
  return {
    state: freshState(),
    transcript: [],
    checkpoint: { turnId: 'bootstrap', branchId: 'branch-root', transcriptLength: 0 },
    turnId: 'turn-bootstrap',
    callCount: 0,
    abortController: new AbortController(),
    onToken: () => undefined,
  }
}

function txSection(): void {
  section('1. 回合事务')

  const session = makeSession()
  const tx = beginTransaction(session, 'turn-1')
  const snapshot = tx.snapshot

  check('begin 返回 active 事务', tx.status === 'active')
  check(
    '快照字段与白名单一致',
    json(Object.keys(snapshot).sort()) === json([...TRANSACTION_SNAPSHOT_FIELDS].sort()),
    json(Object.keys(snapshot)),
  )
  check('快照 state 是深拷贝', snapshot.state !== session.state && json(snapshot.state) === json(session.state))
  check('快照不含不可序列化字段', !hasKey(snapshot, 'abortController') && !hasKey(snapshot, 'onToken') && !hasKey(snapshot, 'emit'))
  check(
    '不可序列化字段清单含 AbortController/回调',
    TRANSACTION_NON_SERIALIZABLE_FIELDS.includes('abortController') &&
      TRANSACTION_NON_SERIALIZABLE_FIELDS.includes('onToken') &&
      TRANSACTION_NON_SERIALIZABLE_FIELDS.includes('emit'),
  )

  const abortRef = session.abortController
  const onTokenRef = session.onToken
  session.state = { ...session.state, risk: 3, lastText: '半截正文' }
  session.transcript.push(transcriptEntry('turn-1', 'action', '推门', '门开了'))
  session.callCount = 4
  session.turnId = 'turn-1'
  const result = rollback(tx)
  check('回滚:state 恢复到操作前', session.state.risk === 0 && session.state.lastText === '')
  check('回滚:transcript 清空', session.transcript.length === 0)
  check('回滚:callCount 归零', session.callCount === 0)
  check('回滚:turnId 恢复', session.turnId === 'turn-bootstrap' && session.checkpoint?.turnId === 'bootstrap')
  check('回滚:原地恢复同一 session', result.session === session && session.state === session.state)
  check('回滚:自检 verified', result.verified === true)
  check('回滚:不可序列化字段引用不变', session.abortController === abortRef && session.onToken === onTokenRef)

  // 外部持有旧 state 引用:回滚后继续改旧对象不应污染基线
  const staleRef = session.state
  staleRef.risk = 99
  const secondRollback = rollback(tx)
  check('回滚:幂等且基线不被外部引用污染', secondRollback.verified && session.state.risk === 0)

  const tx2 = beginTransaction(session, 'turn-2')
  session.state = { ...session.state, risk: 2 }
  const committed = commit(tx2)
  check('提交:状态保留', session.state.risk === 2 && committed.status === 'committed')
  check('提交:返回操作前快照', committed.before.state.risk === 0)

  let doubleCommit: unknown
  try {
    commit(tx2)
  } catch (error) {
    doubleCommit = error
  }
  check('提交:重复提交抛 already_settled', errorCode(doubleCommit) === 'tx:already_settled')

  let rollbackAfterCommit: unknown
  try {
    rollback(tx2)
  } catch (error) {
    rollbackAfterCommit = error
  }
  check('提交:提交后不可回滚', errorCode(rollbackAfterCommit) === 'tx:already_settled')

  let nested: unknown
  const tx3 = beginTransaction(session, 'turn-3')
  try {
    beginTransaction(session, 'turn-3-nested')
  } catch (error) {
    nested = error
  }
  check('嵌套:同 session 二次 begin 被拒绝', errorCode(nested) === 'tx:session_busy')
  rollback(tx3)
  check('嵌套:回滚后 session 可再次开启事务', beginTransaction(session, 'turn-3b').status === 'active')

  const badSession = makeSession()
  ;(badSession.state as unknown as Record<string, unknown>).onSomething = () => undefined
  let notSerializable: unknown
  try {
    beginTransaction(badSession, 'turn-bad')
  } catch (error) {
    notSerializable = error
  }
  check('快照:state 内含函数时抛 not_serializable', errorCode(notSerializable) === 'tx:not_serializable')

  let emptyTurnId: unknown
  try {
    beginTransaction(makeSession(), '   ')
  } catch (error) {
    emptyTurnId = error
  }
  check('校验:空 turnId 被拒', errorCode(emptyTurnId) === 'tx:invalid_turn_id')

  const events: string[] = []
  const eventSession = makeSession()
  eventSession.emit = (event) => events.push(event.type)
  commit(beginTransaction(eventSession, 'turn-events'))
  check('生命周期事件:begin + commit 都发出', json(events) === json(['begin', 'commit']))

  return
}

async function asyncSection(): Promise<void> {
  section('1b. 事务异步包裹')

  const session = makeSession()
  const okResult = await runInTransaction(session, 'turn-ok', async (sess) => {
    sess.callCount = 1
    return 'done'
  })
  check('成功:返回 fn 结果', okResult === 'done')
  check('成功:状态保留', session.callCount === 1)

  let caught: unknown
  try {
    await runInTransaction(session, 'turn-fail', async (sess) => {
      sess.state = { ...sess.state, risk: 3 }
      sess.callCount = 7
      await Promise.resolve()
      throw new Error('boom')
    })
  } catch (error) {
    caught = error
  }
  check('失败:原样抛出原始错误', caught instanceof Error && caught.message === 'boom')
  check('失败:整回合回滚(状态/计数)', session.state.risk === 0 && session.callCount === 1)

  await runInTransaction(session, 'turn-async', async (sess) => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    sess.state = { ...sess.state, turnCount: 5 }
  })
  check('异步:await 后仍能提交', session.state.turnCount === 5)
  const probeTx = beginTransaction(session, 'turn-after')
  check('异步:事务结束后无残留锁', probeTx.status === 'active')
  rollback(probeTx)

  let postCommit: unknown
  try {
    await runInTransaction(session, 'turn-post', async (_sess, tx) => {
      tx.commit()
      throw new Error('late')
    })
  } catch (error) {
    postCommit = error
  }
  check('提交后抛错归为 post_commit_failure', errorCode(postCommit) === 'tx:post_commit_failure')
}

/* ------------------------------------------------------------------ */
/* 2-9. 检查点仓库                                                     */
/* ------------------------------------------------------------------ */

const storage = new FakeStorage()
const store = new CaseStore({ storage })
const instance = store.createCaseInstance(blueprint, { manifest: makeManifest('run-root'), runId: 'run-root' })
const root = instance.branches[instance.activeBranchId]

function storeSection(): void {
  section('2. 建案')

  check('caseInstanceId 自动生成', instance.caseInstanceId.startsWith('case-'))
  check('案件名/形态来自蓝图', instance.caseName === blueprint.caseName && instance.caseType === 'murder')
  check('只有一个根分支', Object.keys(instance.branches).length === 1)
  check('根分支无父/无分叉点/active', root.parentBranchId === null && root.forkFromTurnId === null && root.status === 'active')
  check(
    'manifest 归一化 runId/caseInstanceId',
    root.manifest.runId === 'run-root' && root.manifest.caseInstanceId === instance.caseInstanceId,
  )
  check('activeBranchId 指向根分支', instance.activeBranchId === root.branchId)
  check('根分支标题为案件名', store.listBranches(instance)[0]?.title === blueprint.caseName)
  check('listCases/getCase 可读', store.listCases().length === 1 && store.getCase(instance.caseInstanceId) === instance)
  check('落盘键为 ' + CASE_STORAGE_KEY, (storage.getItem(CASE_STORAGE_KEY) ?? '').includes(instance.caseInstanceId))

  let manifestMismatch: unknown
  try {
    store.createCaseInstance(blueprint, { manifest: makeManifest('run-other'), runId: 'run-root-2' })
  } catch (error) {
    manifestMismatch = error
  }
  check('manifest.runId 与 runId 不一致被拒', errorCode(manifestMismatch) === 'store:manifest_mismatch')

  let invalidBlueprint: unknown
  try {
    store.createCaseInstance({ ...blueprint, locations: 'oops' } as unknown as CaseBlueprint, {
      manifest: makeManifest('run-bad'),
      runId: 'run-bad',
    })
  } catch (error) {
    invalidBlueprint = error
  }
  check('蓝图结构不合法被拒', errorCode(invalidBlueprint) === 'store:invalid_blueprint')

  section('3. 追加检查点')

  const s0 = freshState()
  const cp1 = store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-1', 'opening', 0, s0), transcriptEntry('case-turn-1', 'opening', '', '开场正文'))
  check('opening:journalSeq=0', cp1.journalSeq === 0)
  check('opening:stateSeq=0', cp1.stateSeq === 0)
  check('opening:transcriptLength=1', cp1.transcriptLength === 1)
  check('opening:分支 transcript/checkpoint 同步', root.transcript.length === 1 && root.checkpoints.length === 1)

  const sceneCp = store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-scene', 'scene_select', 0, s0))
  check('非叙事步骤:无 journalSeq', sceneCp.journalSeq === undefined)
  check('非叙事步骤:transcriptLength 不涨', sceneCp.transcriptLength === 1)

  let missingTranscript: unknown
  try {
    store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-no-body', 'action', 1, s0))
  } catch (error) {
    missingTranscript = error
  }
  check('叙事步骤缺正文被拒', errorCode(missingTranscript) === 'store:missing_transcript')

  let duplicate: unknown
  try {
    store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-1', 'action', 1, s0))
  } catch (error) {
    duplicate = error
  }
  check('重复 turnId 被拒', errorCode(duplicate) === 'store:duplicate_turn')

  let unknownParent: unknown
  try {
    store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-x', 'action', 1, s0, 'ghost-turn'))
  } catch (error) {
    unknownParent = error
  }
  check('未知 parentTurnId 被拒', errorCode(unknownParent) === 'store:unknown_parent')

  let blueprintMismatch: unknown
  try {
    const alienState = { ...s0, caseBlueprint: { ...blueprint, caseId: 'case-other' } }
    store.appendCheckpoint(instance, root.branchId, checkpointFor('case-turn-x', 'action', 1, alienState))
  } catch (error) {
    blueprintMismatch = error
  }
  check('状态引用别的案件蓝图被拒', errorCode(blueprintMismatch) === 'store:blueprint_mismatch')

  let turnIdMismatch: unknown
  try {
    store.appendCheckpoint(
      instance,
      root.branchId,
      checkpointFor('case-turn-y', 'action', 1, s0),
      transcriptEntry('case-turn-y2', 'action', 'a', 'b'),
    )
  } catch (error) {
    turnIdMismatch = error
  }
  check('流水与 checkpoint turnId 不一致被拒', errorCode(turnIdMismatch) === 'store:turn_id_mismatch')

  let missingCase: unknown
  try {
    store.appendCheckpoint('case-missing', root.branchId, checkpointFor('case-turn-z', 'action', 1, s0))
  } catch (error) {
    missingCase = error
  }
  check('未知案件被拒', errorCode(missingCase) === 'store:case_not_found')

  let missingBranch: unknown
  try {
    store.appendCheckpoint(instance, 'branch-missing', checkpointFor('case-turn-z', 'action', 1, s0))
  } catch (error) {
    missingBranch = error
  }
  check('未知分支被拒', errorCode(missingBranch) === 'store:branch_not_found')

  const s1 = { ...s0, turnCount: 1, risk: 1, lastText: '' }
  const cp2 = store.appendCheckpoint(
    instance,
    root.branchId,
    checkpointFor('case-turn-2', 'action', 1, s1, 'case-turn-1', '检查抽屉'),
    transcriptEntry('case-turn-2', 'action', '打开抽屉', '抽屉里有钥匙'),
  )
  check('回合链:parentTurnId 保留', cp2.parentTurnId === 'case-turn-1')
  check('回合链:journal 两条正文', store.getJournal(instance.caseInstanceId).length === 2)
  check('回合链:分支 transcript 两条', root.transcript.length === 2)

  section('4. 分支')

  const child = store.forkBranch(instance, 'case-turn-1', 'run-child-1')
  check('fork:复制到分叉点', child.checkpoints.length === 1 && child.checkpoints[0].turnId === 'case-turn-1')
  check('fork:继承 transcript 前缀', child.transcript.length === 1 && child.transcript[0].narratorBody === '开场正文')
  check('fork:父子关系正确', child.parentBranchId === root.branchId && child.forkFromTurnId === 'case-turn-1')
  check(
    'fork:manifest 换新 Run',
    child.manifest.runId === 'run-child-1' && child.manifest.caseInstanceId === instance.caseInstanceId,
  )
  check('fork:标题继承案件与开场后缀', store.listBranches(instance).find((item) => item.branchId === child.branchId)?.title === '事务与分支测试案 · 开场分支')

  const s2 = { ...s0, turnCount: 1, risk: 2, lastText: '' }
  store.appendCheckpoint(
    instance,
    child.branchId,
    checkpointFor('case-child-turn-2', 'action', 1, s2, 'case-turn-1', '换个问法'),
    transcriptEntry('case-child-turn-2', 'action', '再问一次', '守钟人改口了'),
  )
  check('分支独立:子分支可继续追加', child.checkpoints.length === 2)
  check('父分支不受影响:快照数', root.checkpoints.length === 3)
  check('父分支不受影响:transcript 长度', root.transcript.length === 2)
  check('父分支不受影响:末条 checkpoint 未变', root.checkpoints[root.checkpoints.length - 1].turnId === 'case-turn-2')
  check('子分支状态与父状态互不共享', child.checkpoints[1].gameState !== root.checkpoints[2].gameState)
  check('蓝图引用全分支共享', child.checkpoints[1].gameState.caseBlueprint === instance.blueprint)

  const early = store.forkBranch(instance, 'case-turn-1', 'run-early', '早分叉')
  check('任意 checkpoint fork:opening 处只有 1 条', early.checkpoints.length === 1 && early.transcript.length === 1)
  store.renameBranch(instance, early.branchId, '早分叉改名')
  check('分支重命名', store.listBranches(instance).find((item) => item.branchId === early.branchId)?.title === '早分叉改名')

  const grand = store.forkBranch(instance, 'case-child-turn-2', 'run-grand', '孙分支')
  check('孙分支:父分支链正确', grand.parentBranchId === child.branchId && grand.forkFromTurnId === 'case-child-turn-2')
  check('孙分支:继承完整前缀快照', grand.transcript.length === 2 && grand.checkpoints.length === 2, grand.checkpoints.length + ' 个快照')
  check('孙分支:最前面那份来自祖先', grand.checkpoints[0].turnId === 'case-turn-1')

  let runConflict: unknown
  try {
    store.forkBranch(instance, 'case-turn-1', 'run-child-1')
  } catch (error) {
    runConflict = error
  }
  check('分叉:runId 冲突被拒', errorCode(runConflict) === 'store:branch_exists')

  let turnMissing: unknown
  try {
    store.forkBranch(instance, 'case-turn-none', 'run-none')
  } catch (error) {
    turnMissing = error
  }
  check('分叉:checkpoint 不存在被拒', errorCode(turnMissing) === 'store:turn_not_found')

  const switched = store.switchBranch(instance, child.branchId)
  check('切换活跃分支', instance.activeBranchId === child.branchId && switched.branchId === child.branchId)

  const deleted = store.deleteBranch(instance, early.branchId)
  check('删除叶子分支', !deleted.branches[early.branchId] && store.listBranches(instance).every((item) => item.branchId !== early.branchId))
  const s3 = { ...s0, turnCount: 2, risk: 0, lastText: '' }
  store.appendCheckpoint(
    instance,
    grand.branchId,
    checkpointFor('case-grand-turn-3', 'action', 2, s3, 'case-child-turn-2', '孙分支继续'),
    transcriptEntry('case-grand-turn-3', 'action', '继续追查', '孙分支独有的正文'),
  )
  const journalBeforeDelete = store.getJournal(instance.caseInstanceId).length
  store.switchBranch(instance, grand.branchId)
  const deletedActive = store.deleteBranch(instance, grand.branchId)
  check('删除当前叶子分支后回退父分支', !deletedActive.branches[grand.branchId] && deletedActive.activeBranchId === child.branchId)
  check('删除分支后清理未引用日志', store.getJournal(instance.caseInstanceId).length < journalBeforeDelete)
  // 重命名只影响自己（分支独立，不再连带改子分支标题）
  const childTitleBeforeRename = store.listBranches(instance).find((item) => item.branchId === child.branchId)?.title
  store.renameBranch(instance, root.branchId, '新根分支')
  check('重命名只影响自己，子分支标题不动', store.listBranches(instance).find((item) => item.branchId === child.branchId)?.title === childTitleBeforeRename)
  store.renameBranch(instance, root.branchId, '根分支')

  const branchExport = JSON.parse(store.exportBranchJson(instance, child.branchId)) as { case: { activeBranchId: string; branches: Array<{ branchId: string; parentBranchId: string | null; forkFromTurnId: string | null }> } }
  check('分支导出只含目标分支', branchExport.case.branches.length === 1 && branchExport.case.branches[0].branchId === child.branchId)
  check('分支导出激活目标分支', branchExport.case.activeBranchId === child.branchId)
  check('分支导出清理父关系', branchExport.case.branches[0].parentBranchId === null && branchExport.case.branches[0].forkFromTurnId === null)

  section('5. 导出 / 导入')

  const exported = store.exportCase(instance)
  check(
    '导出:信封字段齐全',
    exported.schemaVersion === 1 &&
      typeof exported.exportedAt === 'string' &&
      exported.case.caseInstanceId === instance.caseInstanceId,
  )
  const exportedJson = store.exportCaseJson(instance)
  const parsedExport = JSON.parse(exportedJson) as { exportedAt: string }
  check(
    '导出:JSON 与对象等价(忽略导出时间)',
    json({ ...parsedExport, exportedAt: '' }) === json({ ...exported, exportedAt: '' }),
  )

  const storage2 = new FakeStorage()
  const store2 = new CaseStore({ storage: storage2 })
  const imported = store2.importCase(exportedJson)
  check('导入:案件数一致', store2.listCases().length === 1)
  check('导入:分支数一致', Object.keys(imported.branches).length === Object.keys(instance.branches).length)
  const importedRoot = imported.branches[imported.activeBranchId]
  check('导入:transcript 重建', importedRoot.transcript.length === 2 && importedRoot.transcript[0].narratorBody === '开场正文')
  check('导入:活跃分支保留', imported.activeBranchId === instance.activeBranchId)
  check('导入:蓝图引用共享', importedRoot.checkpoints[0].gameState.caseBlueprint === imported.blueprint)
  const importedRootBranch = imported.branches[root.branchId]
  check(
    '导入:指针保留',
    importedRootBranch.checkpoints[1].journalSeq === root.checkpoints[1].journalSeq &&
      importedRootBranch.checkpoints[1].stateSeq === root.checkpoints[1].stateSeq,
  )

  let importConflict: unknown
  try {
    store2.importCase(exportedJson)
  } catch (error) {
    importConflict = error
  }
  check('导入:同 id 冲突被拒', errorCode(importConflict) === 'store:case_exists')

  const overwritten = store2.importCase(exportedJson, { overwrite: true })
  check('导入:overwrite 覆盖成功', overwritten.caseInstanceId === imported.caseInstanceId && store2.listCases().length === 1)

  let badJson: unknown
  try {
    store2.importCase('{not json')
  } catch (error) {
    badJson = error
  }
  check('导入:非法 JSON 被拒', errorCode(badJson) === 'store:invalid_payload')

  let badSchema: unknown
  try {
    store2.importCase({ schemaVersion: 99 })
  } catch (error) {
    badSchema = error
  }
  check('导入:schema 不符被拒', errorCode(badSchema) === 'store:invalid_payload')

  section('5b. 删除分支不级联（分支互相独立）')

  {
    const detachStorage = new FakeStorage()
    const detachStore = new CaseStore({ storage: detachStorage })
    const detachCase = detachStore.createCaseInstance(blueprint, { manifest: makeManifest('run-detach'), runId: 'run-detach' })
    const detachRoot = detachCase.branches[detachCase.activeBranchId]
    detachStore.appendCheckpoint(detachCase, detachRoot.branchId, checkpointFor('detach-opening', 'opening', 0, freshState()), transcriptEntry('detach-opening', 'opening', '', '开场'))
    const b1 = detachStore.forkBranch(detachCase, 'detach-opening', 'run-d1', '第一层分支')
    detachStore.appendCheckpoint(detachCase, b1.branchId, checkpointFor('d1-turn', 'action', 1, freshState(), 'detach-opening', '继续'), transcriptEntry('d1-turn', 'action', '继续查', '第一层正文'))
    const b2 = detachStore.forkBranch(detachCase, 'd1-turn', 'run-d2', '第二层分支')
    check('删除前：子分支挂在父分支下', b2.parentBranchId === b1.branchId)

    detachStore.switchBranch(detachCase, b1.branchId)
    const beforeCount = Object.keys(detachStore.getCase(detachCase.caseInstanceId)!.branches).length
    const afterDelete = detachStore.deleteBranch(detachCase, b1.branchId)
    check('只删除这一条分支', !afterDelete.branches[b1.branchId])
    check('子分支不受影响，仍然存在', Boolean(afterDelete.branches[b2.branchId]))
    check('子分支变成独立分支（不再挂父分支）', afterDelete.branches[b2.branchId].parentBranchId === null)
    check('子分支的快照与正文没被动', afterDelete.branches[b2.branchId].checkpoints.length === 2)
    check('分支总数只少 1 条', Object.keys(afterDelete.branches).length === beforeCount - 1)
    check('当前分支被删时回退到任意剩余分支', afterDelete.activeBranchId !== b1.branchId)

    // 只剩最后一条时仍然拒绝（删最后一个 = 删案件，走 deleteCase）
    detachStore.deleteBranch(detachCase, detachRoot.branchId)
    let lastOne: unknown
    try {
      detachStore.deleteBranch(detachCase, b2.branchId)
    } catch (error) {
      lastOne = error
    }
    check('最后一个分支仍不能删除', errorCode(lastOne) === 'store:invalid_payload')
  }

  section('6. 损坏隔离 / 防覆盖')

  const storage3 = new FakeStorage()
  const store3 = new CaseStore({ storage: storage3 })
  for (const name of ['案一', '案二', '案三']) {
    const caseBlueprint: CaseBlueprint = { ...blueprint, caseId: 'case-' + name, caseName: name }
    store3.createCaseInstance(caseBlueprint, { manifest: makeManifest('run-' + name), runId: 'run-' + name })
  }
  const database = JSON.parse(storage3.getItem(CASE_STORAGE_KEY) ?? '{}') as { cases: Array<Record<string, unknown>> }
  check('损坏隔离:三案已落盘', database.cases.length === 3)
  database.cases[1].branches = 'oops'
  storage3.setItem(CASE_STORAGE_KEY, json(database))

  const reloaded = new CaseStore({ storage: storage3 })
  const report = reloaded.getLoadReport()
  check('损坏隔离:好案照常加载', report.loaded === 2 && report.skipped === 1, json({ loaded: report.loaded, skipped: report.skipped }))
  check('损坏隔离:warning 指明序号', report.warnings.some((warning) => warning.includes('#1')))
  check('损坏隔离:内存只剩好案', reloaded.listCases().length === 2)

  const storage4 = new FakeStorage()
  const store4 = new CaseStore({ storage: storage4 })
  const instance4 = store4.createCaseInstance(blueprint, { manifest: makeManifest('run-4'), runId: 'run-4' })
  store4.appendCheckpoint(
    instance4,
    instance4.activeBranchId,
    checkpointFor('turn-4', 'opening', 0, freshState()),
    transcriptEntry('turn-4', 'opening', '', '开场'),
  )
  const database4 = JSON.parse(storage4.getItem(CASE_STORAGE_KEY) ?? '{}') as {
    cases: Array<{ branches: Array<{ checkpoints: Array<Record<string, unknown>> }> }>
  }
  database4.cases[0].branches[0].checkpoints[0].stateSeq = 999
  storage4.setItem(CASE_STORAGE_KEY, json(database4))
  const reloaded4 = new CaseStore({ storage: storage4 })
  check('损坏隔离:引用越界按损坏跳过', reloaded4.getLoadReport().loaded === 0 && reloaded4.getLoadReport().skipped === 1)

  const storage5 = new FakeStorage()
  storage5.setItem(CASE_STORAGE_KEY, '{broken json')
  const store5 = new CaseStore({ storage: storage5 })
  check('损坏隔离:整段损坏不抛错', store5.getLoadReport().hasUnreadableStorage === true && store5.listCases().length === 0)

  let blocked: unknown
  try {
    store5.createCaseInstance(blueprint, { manifest: makeManifest('run-5'), runId: 'run-5' })
  } catch (error) {
    blocked = error
  }
  check('防覆盖:内存空 + 本地有数据时拒绝写入', errorCode(blocked) === 'store:storage_blocked')
  check('防覆盖:原文件未被清空', storage5.getItem(CASE_STORAGE_KEY) === '{broken json')

  const store5b = new CaseStore({ storage: storage5, overwriteGuard: false })
  store5b.createCaseInstance(blueprint, { manifest: makeManifest('run-5b'), runId: 'run-5b' })
  check('防覆盖:显式关闭守卫后可重建', (storage5.getItem(CASE_STORAGE_KEY) ?? '').includes('run-5b'))

  section('7. 持久化体积 / state 去重')

  const storage6 = new FakeStorage()
  const store6 = new CaseStore({ storage: storage6 })
  const instance6 = store6.createCaseInstance(blueprint, { manifest: makeManifest('run-6'), runId: 'run-6' })
  const longBody = 'LONG-MARKER-' + 'x'.repeat(1200)
  let state6 = freshState()
  let parent6: string | null = null
  for (let index = 1; index <= 3; index++) {
    const turnId = 'case-turn-' + index
    state6 = { ...state6, turnCount: index, risk: index % 3, lastText: '' }
    store6.appendCheckpoint(
      instance6,
      instance6.activeBranchId,
      checkpointFor(turnId, index === 1 ? 'opening' : 'action', index, state6, parent6, '行动' + index),
      transcriptEntry(turnId, index === 1 ? 'opening' : 'action', '玩家' + index, longBody + '-' + index),
    )
    parent6 = turnId
  }
  const payload6 = storage6.getItem(CASE_STORAGE_KEY) ?? ''
  check('体积:长正文只存一份(3 条正文 = 3 次)', payload6.split('LONG-MARKER').length - 1 === 3)
  check('体积:蓝图只存一份', payload6.split(BLUEPRINT_SENTINEL).length - 1 === 1)
  check('体积:落盘 checkpoint 不含 gameState', !payload6.includes('"gameState"'))
  check('体积:落盘状态剥离蓝图引用', payload6.includes('"caseBlueprint":null'))
  const stats6 = store6.getStats(instance6)
  check('体积:journal/checkpoint 数量', stats6.journalEntries === 3 && stats6.checkpoints === 3)

  const storage7 = new FakeStorage()
  const store7 = new CaseStore({ storage: storage7 })
  const instance7 = store7.createCaseInstance(blueprint, { manifest: makeManifest('run-7'), runId: 'run-7' })
  const sameState = freshState()
  store7.appendCheckpoint(instance7, instance7.activeBranchId, checkpointFor('t7-1', 'opening', 0, sameState), transcriptEntry('t7-1', 'opening', '', 'a'))
  store7.appendCheckpoint(instance7, instance7.activeBranchId, checkpointFor('t7-2', 'action', 1, sameState), transcriptEntry('t7-2', 'action', 'b', 'c'))
  const stats7 = store7.getStats(instance7)
  check('去重:相同状态只占 1 个槽位', stats7.stateEntries === 1 && stats7.checkpoints === 2)
  const branch7 = instance7.branches[instance7.activeBranchId]
  check('去重:相同状态共享同一快照引用', branch7.checkpoints[0].gameState === branch7.checkpoints[1].gameState)
  store7.appendCheckpoint(
    instance7,
    instance7.activeBranchId,
    checkpointFor('t7-3', 'action', 2, { ...sameState, risk: 2 }),
    transcriptEntry('t7-3', 'action', 'd', 'e'),
  )
  check('去重:不同状态新增槽位', store7.getStats(instance7).stateEntries === 2)

  section('8. 刷新重建')

  const refreshed = new CaseStore({ storage })
  const refreshedInstance = refreshed.getCase(instance.caseInstanceId)
  check('刷新:案件仍在', refreshedInstance !== null)
  check('刷新:分支数一致', Object.keys(refreshedInstance?.branches ?? {}).length === Object.keys(instance.branches).length)
  const refreshedRoot = refreshedInstance?.branches[root.branchId]
  check('刷新:checkpoint 数一致', refreshedRoot?.checkpoints.length === root.checkpoints.length)
  check(
    '刷新:transcript 由 seqs 重建',
    refreshedRoot?.transcript.length === root.transcript.length && refreshedRoot?.transcript[0]?.narratorBody === '开场正文',
  )
  check(
    '刷新:gameState 由 stateSeq 回填',
    json({ ...refreshedRoot?.checkpoints[1].gameState, caseBlueprint: null }) ===
      json({ ...root.checkpoints[1].gameState, caseBlueprint: null }),
  )
  check('刷新:蓝图引用共享', refreshedRoot?.checkpoints[1].gameState.caseBlueprint === refreshedInstance?.blueprint)
  check(
    '刷新:指针保留',
    refreshedRoot?.checkpoints[1].journalSeq === root.checkpoints[1].journalSeq &&
      refreshedRoot?.checkpoints[1].stateSeq === root.checkpoints[1].stateSeq,
  )
  check('刷新:fork 分支前缀保留', refreshedInstance?.branches[child.branchId]?.transcript.length === child.transcript.length)
  check('刷新:活跃分支保留', refreshedInstance?.activeBranchId === instance.activeBranchId)
  const journal = refreshed.getJournal(instance.caseInstanceId)
  check('刷新:journal seq 连续', journal.every((entry, index) => entry.seq === index))
  check(
    '刷新:journal 标注分支归属',
    journal[0]?.branchIds.includes(root.branchId) === true && journal[0]?.branchIds.includes(child.branchId) === true,
  )

  section('9. V4 类型字段')

  check('类型:stepType 全在枚举内', root.checkpoints.every((item) => CHECKPOINT_STEP_TYPES.includes(item.stepType)))
  check('类型:transcript stepType 全在枚举内', root.transcript.every((item) => TRANSCRIPT_STEP_TYPES.includes(item.stepType)))
  check('类型:分支状态全在枚举内', Object.values(instance.branches).every((branch) => BRANCH_STATUSES.includes(branch.status)))
  const state0 = root.checkpoints[0].gameState
  check(
    '类型:GameState 无 AP/final-call 字段',
    !hasKey(state0, 'ap') && !hasKey(state0, 'maxAp') && !hasKey(state0, 'finalCall') && !hasKey(state0, 'negativeImpacts'),
  )
  check(
    '类型:GameState 有 risk/证据分层/地点',
    typeof state0.risk === 'number' &&
      typeof state0.maxRisk === 'number' &&
      hasKey(state0, 'discoveredEvidence') &&
      hasKey(state0, 'notes') &&
      hasKey(state0, 'suspicions') &&
      hasKey(state0, 'links') &&
      hasKey(state0, 'visitedLocationIds'),
  )
  check('类型:checkpoint 无 legacy kind 字段', !hasKey(root.checkpoints[0], 'kind'))
  check(
    '类型:RunManifest 字段齐全',
    [
      'runId',
      'caseInstanceId',
      'engineVersion',
      'provider',
      'model',
      'routingSnapshot',
      'promptHashes',
      'schemaHashes',
      'topologyHash',
      'blueprintHash',
      'createdAt',
    ].every((key) => hasKey(root.manifest, key)),
  )
  check('类型:setBranchStatus 生效', store.setBranchStatus(instance, child.branchId, 'win').status === 'win')
  let badStatus: unknown
  try {
    store.setBranchStatus(instance, child.branchId, 'nope' as never)
  } catch (error) {
    badStatus = error
  }
  check('类型:非法分支状态被拒', errorCode(badStatus) === 'store:invalid_payload')
}

/* ------------------------------------------------------------------ */
/* 10. 原子写 / 写失败可观测 / 中途回滚                                 */
/* ------------------------------------------------------------------ */

function storageSection(): void {
  section('10. 原子写 / 写失败可观测 / 中途回滚')

  const counting = new CountingStorage()
  const countingStore = new CaseStore({ storage: counting })
  const countingCase = countingStore.createCaseInstance(blueprint, { manifest: makeManifest('run-atomic'), runId: 'run-atomic' })
  counting.writes = 0
  countingStore.appendCheckpoint(
    countingCase,
    countingCase.activeBranchId,
    checkpointFor('atomic-turn-1', 'opening', 0, freshState()),
    transcriptEntry('atomic-turn-1', 'opening', '', '开场正文'),
  )
  check('原子写:appendCheckpoint 只写一次', counting.writes === 1)
  check('原子写:正文与 checkpoint 同一次落盘', (counting.getItem(CASE_STORAGE_KEY) ?? '').includes('开场正文'))

  const failing = new FailingStorage()
  const failingStore = new CaseStore({ storage: failing })
  const failingCase = failingStore.createCaseInstance(blueprint, { manifest: makeManifest('run-fail'), runId: 'run-fail' })
  failingStore.appendCheckpoint(
    failingCase,
    failingCase.activeBranchId,
    checkpointFor('fail-turn-1', 'opening', 0, freshState()),
    transcriptEntry('fail-turn-1', 'opening', '', '第一段正文'),
  )
  const beforeFailure = failing.getItem(CASE_STORAGE_KEY) ?? ''
  failing.failNext = true
  const failedCheckpoint = failingStore.appendCheckpoint(
    failingCase,
    failingCase.activeBranchId,
    checkpointFor('fail-turn-2', 'action', 1, { ...freshState(), turnCount: 1 }, 'fail-turn-1'),
    transcriptEntry('fail-turn-2', 'action', '行动', '第二段正文'),
  )
  check('写失败:appendCheckpoint 不抛错', !!failedCheckpoint)
  check('写失败:内存仍保留本次 checkpoint', failingStore.getStats(failingCase).checkpoints === 2)
  check('写失败:错误可被 UI 读取', (failingStore.lastStorageError ?? '').includes('写入本地存储失败'))
  check(
    '写失败:storage 仍是上一次完整快照',
    JSON.parse(beforeFailure).cases[0].branches[0].checkpoints.length === 1,
  )
  failing.failNext = false
  failingStore.appendCheckpoint(
    failingCase,
    failingCase.activeBranchId,
    checkpointFor('fail-turn-3', 'action', 2, { ...freshState(), turnCount: 2 }, 'fail-turn-2'),
    transcriptEntry('fail-turn-3', 'action', '继续', '第三段正文'),
  )
  check('写失败:下一次成功写入后清空错误', failingStore.lastStorageError === null)

  const rollbackStore = new CaseStore({ storage: new FakeStorage() })
  const rollbackCase = rollbackStore.createCaseInstance(blueprint, { manifest: makeManifest('run-rollback'), runId: 'run-rollback' })
  rollbackStore.appendCheckpoint(
    rollbackCase,
    rollbackCase.activeBranchId,
    checkpointFor('rollback-turn-1', 'opening', 0, freshState()),
    transcriptEntry('rollback-turn-1', 'opening', '', '开场正文'),
  )
  const beforeRollback = rollbackStore.getJournal(rollbackCase.caseInstanceId).length
  let rollbackError: unknown
  try {
    const alienState = { ...freshState(), caseBlueprint: { ...blueprint, caseId: 'case-alien' } }
    rollbackStore.appendCheckpoint(
      rollbackCase,
      rollbackCase.activeBranchId,
      checkpointFor('rollback-turn-2', 'action', 1, alienState, 'rollback-turn-1'),
      transcriptEntry('rollback-turn-2', 'action', '行动', '不该留下的正文'),
    )
  } catch (error) {
    rollbackError = error
  }
  check('中途失败:蓝图不匹配被拒', errorCode(rollbackError) === 'store:blueprint_mismatch')
  check('中途失败:journal 回滚', rollbackStore.getJournal(rollbackCase.caseInstanceId).length === beforeRollback)
  check('中途失败:分支 transcript 回滚', rollbackCase.branches[rollbackCase.activeBranchId].transcript.length === 1)
  check('中途失败:checkpoint 回滚', rollbackCase.branches[rollbackCase.activeBranchId].checkpoints.length === 1)
}


/* ------------------------------------------------------------------ */
/* 10. pending 恢复：切走分支不算中断                                    */
/* ------------------------------------------------------------------ */

function pendingSection(): void {
  console.log('\n── 10. pending 恢复 ──')
  const live = resolvePendingRestore({ storedStatus: 'running', live: true })
  check('任务还活着时保持 running', live.status === 'running' && live.error === undefined, JSON.stringify(live))

  const dead = resolvePendingRestore({ storedStatus: 'running', live: false })
  check('任务已结束/刷新后降级为 stopped', dead.status === 'stopped', JSON.stringify(dead))
  check('中断说明用默认文案', dead.error === '页面刷新，生成已中断', String(dead.error))

  const custom = resolvePendingRestore({ storedStatus: 'running', storedError: '网络中断', live: false })
  check('已有错误文案时保留原话', custom.status === 'stopped' && custom.error === '网络中断', JSON.stringify(custom))

  const stopped = resolvePendingRestore({ storedStatus: 'stopped', storedError: '已取消', live: false })
  check('stopped 原样保留', stopped.status === 'stopped' && stopped.error === '已取消', JSON.stringify(stopped))

  const failed = resolvePendingRestore({ storedStatus: 'failed', storedError: '超时', live: true })
  check('failed 不会被 live 改回 running', failed.status === 'failed' && failed.error === '超时', JSON.stringify(failed))
}


/* ------------------------------------------------------------------ */
/* 11. 浏览器存储封装                                                  */
/* ------------------------------------------------------------------ */

function browserStorageSection(): void {
  console.log('\n── 11. 浏览器存储封装 ──')
  const data = new Map<string, string>()
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
  }
  check('writeJson + readJson 往返', writeJson('a', { x: 1 }, storage) && readJson<{ x: number }>('a', storage)?.x === 1)
  check('readRaw 缺省返回 null', readRaw('missing', storage) === null)
  data.set('bad', '{')
  check('readJson 遇到坏 JSON 返回 null', readJson('bad', storage) === null)
  writeRaw('raw', 'v', storage)
  removeRaw('raw', storage)
  check('removeRaw 删除键', readRaw('raw', storage) === null)
  const throwing = { getItem: () => null, setItem: () => { throw new Error('quota') }, removeItem: () => { throw new Error('denied') } }
  check('写入抛错时返回 false', writeRaw('k', 'v', throwing) === false)
  check('读取抛错时返回 null', readRaw('k', throwing) === null)
  check('Node 环境没有 localStorage 时返回 null', getBrowserStorage() === null)
}

/* ------------------------------------------------------------------ */
/* 12. 存档写入链：分支隔离 / 只读 / 异步写失败可见 / 作为副本导入       */
/* ------------------------------------------------------------------ */

async function saveSafetySection(): Promise<void> {
  console.log('\n── 12. 存档写入链：分支隔离 / 只读 / 异步写失败可见 / 作为副本导入 ──')

  // 12.1 一条分支坏了，只隔离这条，案件其余部分照常加载
  const storageA = new FakeStorage()
  const storeA = new CaseStore({ storage: storageA })
  const caseA = storeA.createCaseInstance({ ...blueprint, caseName: '隔离测试' }, { manifest: makeManifest('run-salvage'), runId: 'run-salvage' })
  storeA.appendCheckpoint(caseA, caseA.activeBranchId, checkpointFor('salvage-1', 'opening', 0, freshState()), transcriptEntry('salvage-1', 'opening', '', '开场'))
  const rootId = caseA.activeBranchId
  const forked = storeA.forkBranch(caseA, 'salvage-1', 'run-salvage-b', '坏分支')
  storeA.switchBranch(caseA, forked.branchId)
  const dbA = JSON.parse(storageA.getItem(CASE_STORAGE_KEY) ?? '{}') as {
    cases: Array<{ activeBranchId: string; branches: Array<{ branchId: string; transcriptSeqs: number[] }> }>
  }
  const badBranch = dbA.cases[0].branches.find((item) => item.branchId === forked.branchId)
  if (badBranch) badBranch.transcriptSeqs = [999]
  storageA.setItem(CASE_STORAGE_KEY, json(dbA))
  const reloadA = new CaseStore({ storage: storageA })
  const reportA = reloadA.getLoadReport()
  check('隔离:坏分支不拖垮整案', reportA.loaded === 1 && reportA.skipped === 0, json({ loaded: reportA.loaded, skipped: reportA.skipped }))
  const loadedA = reloadA.getCase(caseA.caseInstanceId)
  check('隔离:只拿掉坏的那条分支', !!loadedA && Object.keys(loadedA.branches).length === 1 && !!loadedA.branches[rootId])
  check('隔离:当前分支指针回退到可用分支', !!loadedA && loadedA.activeBranchId === rootId)
  check('隔离:告警告诉玩家哪个案件少了分支', reportA.warnings.some((warning) => warning.includes('隔离测试') && warning.includes('隔离')), json(reportA.warnings))

  // 12.2 activeBranchId 指向不存在的分支（新分支文件还没写完就关窗）
  dbA.cases[0].branches = dbA.cases[0].branches.filter((item) => item.branchId !== forked.branchId)
  dbA.cases[0].activeBranchId = forked.branchId
  storageA.setItem(CASE_STORAGE_KEY, json(dbA))
  const reloadB = new CaseStore({ storage: storageA })
  const loadedB = reloadB.getCase(caseA.caseInstanceId)
  check('悬空指针:案件照常加载（以前整案被丢弃）', reloadB.getLoadReport().loaded === 1 && !!loadedB)
  check('悬空指针:回到还在的分支', !!loadedB && loadedB.activeBranchId === rootId)

  // 12.3 只读窗口：不写盘，改动直接报错
  const storageR = new FakeStorage()
  const storeR = new CaseStore({ storage: storageR })
  const caseR = storeR.createCaseInstance({ ...blueprint, caseId: 'case-ro', caseName: '只读测试' }, { manifest: makeManifest('run-ro'), runId: 'run-ro' })
  const beforeReadOnly = storageR.getItem(CASE_STORAGE_KEY)
  storeR.setReadOnly('存档已经在另一个窗口打开')
  storeR.switchBranch(caseR, caseR.activeBranchId)
  check('只读:切分支不写盘', storageR.getItem(CASE_STORAGE_KEY) === beforeReadOnly)
  let readOnlyError: unknown
  try {
    storeR.renameCase(caseR, '改名')
  } catch (error) {
    readOnlyError = error
  }
  check('只读:改名直接报错', errorCode(readOnlyError) === 'store:storage_blocked')
  check('只读:原因可读', storeR.readOnlyReason === '存档已经在另一个窗口打开')
  let forkError: unknown
  let forkRootError: unknown
  try { storeR.forkBranch(caseR, 'turn-any', 'run-ro-fork') } catch (error) { forkError = error }
  try { storeR.forkRootBranch(caseR, 'run-ro-root') } catch (error) { forkRootError = error }
  check('只读:从检查点分叉直接报错，不建幽灵分支', errorCode(forkError) === 'store:storage_blocked')
  check('只读:重开开场分支直接报错', errorCode(forkRootError) === 'store:storage_blocked')
  check('只读:失败的分叉没有改动内存记录', Object.keys(storeR.getCase(caseR.caseInstanceId)!.branches).length === 1)
  check('只读:分支创建失败也未写盘', storageR.getItem(CASE_STORAGE_KEY) === beforeReadOnly)
  storeR.setReadOnly(null)
  check('取消只读后恢复可写', storeR.readOnlyReason === null && storeR.renameCase(caseR, '改名').caseName === '改名')

  // 12.4 异步写盘失败要被看见（以前 hook 模式下同步清空错误、失败被写入链吞掉）
  const hookStore = new CaseStore({ storage: null })
  const seen: Array<string | null> = []
  hookStore.onStorageErrorChange((error) => seen.push(error))
  let failHook = true
  hookStore.setPersistHook(async () => {
    if (failHook) throw new Error('磁盘已满（模拟）')
  })
  hookStore.createCaseInstance({ ...blueprint, caseId: 'case-hook', caseName: '异步写' }, { manifest: makeManifest('run-hook'), runId: 'run-hook' })
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('异步写失败:lastStorageError 有原因', (hookStore.lastStorageError ?? '').includes('磁盘已满'), String(hookStore.lastStorageError))
  check('异步写失败:订阅方收到通知', seen.some((item) => (item ?? '').includes('磁盘已满')))
  failHook = false
  hookStore.retryPersist()
  await new Promise((resolve) => setTimeout(resolve, 0))
  check('重试保存成功后清空「未保存」', hookStore.lastStorageError === null && seen[seen.length - 1] === null)

  // 12.5 导入自己导出的分支：先问，再作为副本导入；报错用平实中文
  const storeI = new CaseStore({ storage: new FakeStorage() })
  const caseI = storeI.createCaseInstance({ ...blueprint, caseName: '导入测试' }, { manifest: makeManifest('run-imp'), runId: 'run-imp' })
  storeI.appendCheckpoint(caseI, caseI.activeBranchId, checkpointFor('imp-1', 'opening', 0, freshState()), transcriptEntry('imp-1', 'opening', '', '开场'))
  const exported = storeI.exportBranchJson(caseI, caseI.activeBranchId)
  let asked = ''
  const declined = importCaseFromText(storeI, exported, (name) => {
    asked = name
    return false
  })
  check('导入同一案件:先问玩家', asked === '导入测试' && !declined.ok && declined.message === null, asked)
  const copied = importCaseFromText(storeI, exported, () => true)
  check('导入同一案件:可以作为副本导入', copied.ok && copied.copied && storeI.listCases().length === 2)
  const copyRef = storeI.listCases().find((item) => item.caseInstanceId !== caseI.caseInstanceId)
  const copyInstance = copyRef ? storeI.getCase(copyRef.caseInstanceId) : null
  check('副本:新 ID、名字带（副本）、原案件不动', !!copyInstance && copyInstance.caseName.includes('副本') && storeI.getCase(caseI.caseInstanceId)?.caseName === '导入测试')
  check('副本:分支 manifest 指向新案件', !!copyInstance && Object.values(copyInstance.branches).every((branch) => branch.manifest.caseInstanceId === copyInstance.caseInstanceId))
  check('副本:正文完整', !!copyInstance && Object.values(copyInstance.branches)[0].transcript.some((entry) => entry.narratorBody === '开场'))
  const broken = importCaseFromText(storeI, '{not json', () => true)
  check('导入坏文件:平实中文提示', !broken.ok && (broken.message ?? '').includes('不是有效的 JSON'))
  const foreign = importCaseFromText(storeI, json({ hello: 1 }), () => true)
  check('导入别的文件:不出现开发者措辞', !foreign.ok && (foreign.message ?? '').includes('不是本游戏') && !(foreign.message ?? '').includes('overwrite'), String(!foreign.ok && foreign.message))
}

/**
 * P1-7：待补写的指认回弹随分支落盘。
 * 以前只写浏览器 localStorage：换 origin（dev ↔ 客户端）或清站点数据就能零代价撤回错误指认。
 */
function pendingReboundSection(): void {
  section('待补写的回弹随分支落盘（P1-7）')
  const own = new FakeStorage()
  const ownStore = new CaseStore({ storage: own })
  const ownCase = ownStore.createCaseInstance({ ...blueprint, caseName: '回弹落盘' }, { manifest: makeManifest('run-pending'), runId: 'run-pending' })
  ownStore.appendCheckpoint(ownCase, ownCase.activeBranchId, checkpointFor('pr-1', 'opening', 0, freshState()), transcriptEntry('pr-1', 'opening', '', '开场'))
  const anchorTurnId = ownStore.getCheckpoints(ownCase, ownCase.activeBranchId).slice(-1)[0]?.turnId ?? null
  ownStore.setBranchPendingRebound(ownCase, ownCase.activeBranchId, {
    rawText: '我指认老周',
    targetText: '老周',
    conclusionText: '是他写错了登记',
    citedEvidenceIds: ['ev-1'],
    unmappedQuotes: [],
    verdict: 'lose',
    loseReasonType: 'wrong_target',
    reason: '对象错误',
    missingEvidenceIds: ['ev-2'],
    anchorTurnId,
    savedAt: 1700000000000,
  })
  check('写入后内存可见', ownStore.getBranch(ownCase, ownCase.activeBranchId).pendingRebound?.targetText === '老周')
  check('已经写进存档 JSON', (own.getItem(CASE_STORAGE_KEY) ?? '').includes('pendingRebound'))
  const reopenedStorage = new FakeStorage()
  reopenedStorage.setItem(CASE_STORAGE_KEY, own.getItem(CASE_STORAGE_KEY) ?? '')
  const reopened = new CaseStore({ storage: reopenedStorage })
  const reopenedBranch = reopened.getBranch(ownCase.caseInstanceId, ownCase.activeBranchId)
  check('重新打开后回弹快照还在', reopenedBranch.pendingRebound?.reason === '对象错误' && reopenedBranch.pendingRebound?.citedEvidenceIds[0] === 'ev-1')
  check('重新打开后锚点一致', reopenedBranch.pendingRebound?.anchorTurnId === anchorTurnId)
  reopened.setBranchPendingRebound(ownCase.caseInstanceId, ownCase.activeBranchId, null)
  const afterClearStorage = new FakeStorage()
  afterClearStorage.setItem(CASE_STORAGE_KEY, reopenedStorage.getItem(CASE_STORAGE_KEY) ?? '')
  check('清空后重新打开不残留', !new CaseStore({ storage: afterClearStorage }).getBranch(ownCase.caseInstanceId, ownCase.activeBranchId).pendingRebound)
  check('旧档没有该字段也能读', (() => {
    const legacyRaw = JSON.parse(own.getItem(CASE_STORAGE_KEY) ?? '{}') as { cases?: Array<{ branches?: Array<Record<string, unknown>> }> }
    for (const item of legacyRaw.cases ?? []) for (const branch of item.branches ?? []) delete branch.pendingRebound
    const legacyStorage = new FakeStorage()
    legacyStorage.setItem(CASE_STORAGE_KEY, JSON.stringify(legacyRaw))
    const legacyStore = new CaseStore({ storage: legacyStorage })
    return !legacyStore.getBranch(ownCase.caseInstanceId, ownCase.activeBranchId).pendingRebound
  })())
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  txSection()
  await asyncSection()
  storeSection()
  pendingReboundSection()
  storageSection()
  pendingSection()
  browserStorageSection()
  await saveSafetySection()

  console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail > 0) process.exit(1)
}

void main()