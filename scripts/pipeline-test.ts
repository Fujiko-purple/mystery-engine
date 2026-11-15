/**
 * 流程拓扑 / 编排器纯逻辑测试(不调 API、不依赖浏览器)。
 * 运行:npx tsx scripts/pipeline-test.ts
 *
 * 覆盖:
 * 1. 默认拓扑与现有流程一致(阶段顺序/真相审查分支/修正条件)
 * 2. 阶段增删/复制/重排/启用/prompt/model/参数绑定
 * 3. 条件表达式与条件分支选择
 * 4. orchestrator 顺序执行/条件跳过/失败分支/循环保护/human 暂停
 * 5. localStorage 持久化 + 旧 enabled 配置迁移 + 脏数据归一化
 * 6. StageExecutor 八类档案 + Runtime 可执行区间 + 状态机节点只读
 * 7. PipelineRuntime:顺序/条件/分支/循环保护/HumanGate/checkpoint/resume/retry
 * 8. Game State Machine ↔ Runtime 暂停协议 + 真相段接入(Runtime 等价旧行为)
 */

import {
  END_NODE,
  addPipelineNode,
  addRuntimePipelineNode,
  canMovePipelineNode,
  createDefaultPipeline,
  duplicatePipelineNode,
  getPipelineNode,
  getRuntimeStageRange,
  getRuntimeSubTopology,
  isNodeRuntimeExecutable,
  loadPipelineTopology,
  movePipelineNode,
  movePipelineNodeTo,
  movePipelineNodeWithinRuntime,
  normalizePipelineTopology,
  removePipelineNode,
  resetPipelineTopology,
  resolvePipelineNodeParams,
  resolvePipelineStageBinding,
  savePipelineTopology,
  setPipelineNodeEnabled,
  summarizePipeline,
  updatePipelineNode,
  validatePipelineTopology,
  type PipelineNode,
  type PipelineTopology,
} from '../src/governance/stage-registry'
import {
  STAGE_EXECUTOR_IDS,
  STAGE_EXECUTOR_PROFILES,
  StageExecutorRegistry,
  isRuntimeExecutableStage,
  stageExecutorIdOf,
  type StageExecutor as StageExecutorDef,
} from '../src/governance/stage-executors'
import {
  PipelineRuntime,
  createMemoryCheckpointStore,
  topologyFingerprint,
} from '../src/governance/pipeline-runtime'
import { GAME_PHASE_STAGE, stageForPhase, truthResumePhaseError } from '../src/engine/pipeline-protocol'
import { getStageDef, STAGE_CATALOG } from '../src/governance/stage-catalog'
import {
  chooseBranch,
  evaluateCondition,
  readVariable,
  runPipeline,
  type OrchestratorContext,
  type StageExecutor,
} from '../src/governance/orchestrator'

let pass = 0
let fail = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log(`  ✅ ${label}`)
  } else {
    fail++
    console.log(`  ❌ ${label} ${detail}`)
  }
}

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
    removeItem: (key: string) => { map.delete(key) },
  }
}

function ctx(initial: Record<string, unknown> = {}): OrchestratorContext {
  return { vars: { ...initial }, results: {} }
}

async function main() {
  console.log('========== 流程拓扑 / 编排器测试 ==========\n')

  // 1. 默认拓扑 = 现有流程
  console.log('── 默认拓扑 ──')
  const def = createDefaultPipeline()
  check('默认阶段数量与阶段目录一致', def.nodes.length === STAGE_CATALOG.length, `${def.nodes.length}/${STAGE_CATALOG.length}`)
  const confirm = getPipelineNode(def, 'truth_confirm')
  check('truth_confirm 是可选人类闸门且默认停用', confirm?.stageId === 'truth_confirm' && confirm.enabled === false && getStageDef('truth_confirm')?.kind === 'human', JSON.stringify(confirm))
  check(
    '默认顺序:scene_generate → scene_select → truth_generate → truth_confirm(停用) → truth_review → truth_revise → opening → turn → reasoning → accuse → archive',
    def.nodes.map((n) => n.stageId).join(',') === 'scene_generate,scene_select,truth_generate,truth_confirm,truth_review,truth_revise,opening,turn,reasoning,accuse,archive',
    def.nodes.map((n) => n.stageId).join(','),
  )
  const review = getPipelineNode(def, 'truth_review')
  check('审查节点默认有 FAIL→revise / PASS→end 两条分支', review?.branches.length === 2, JSON.stringify(review?.branches))
  check('审查 FAIL 分支目标正确', review?.branches[0]?.target === 'truth_revise', review?.branches[0]?.target ?? '')
  check('审查 PASS 分支结束流程', review?.branches[1]?.target === END_NODE, review?.branches[1]?.target ?? '')
  const revise = getPipelineNode(def, 'truth_revise')
  check('修正节点默认只在审查失败时进入', revise?.when?.variable === 'review.pass' && revise.when.operator === 'eq' && revise.when.value === false, JSON.stringify(revise?.when))
  check('默认拓扑校验无 error', validatePipelineTopology(def).every((i) => i.level !== 'error'), JSON.stringify(validatePipelineTopology(def)))

  // 2. 增删/重排/绑定
  console.log('\n── 阶段编辑 ──')
  const withCustom = addPipelineNode(def, 'custom', 2)
  check('新增自定义阶段插入指定下标', withCustom.nodes[2]?.stageId === 'custom' && withCustom.nodes[3]?.stageId === 'truth_generate', withCustom.nodes.map((n) => n.stageId).join(','))
  const dup = duplicatePipelineNode(def, 'truth_review')
  check('复制节点生成唯一 id 且插在原节点后', dup.nodes.length === def.nodes.length + 1 && dup.nodes[5]?.stageId === 'truth_review' && dup.nodes[5]?.id !== 'truth_review', dup.nodes.map((n) => n.id).join(','))
  const moved = movePipelineNode(def, 'turn', -1)
  check('上移 turn 到 opening 前', moved.nodes.findIndex((n) => n.id === 'turn') === moved.nodes.findIndex((n) => n.id === 'opening') - 1, moved.nodes.map((n) => n.stageId).join(','))
  const movedTo = movePipelineNodeTo(def, 'archive', 0)
  check('重排到首节点', movedTo.nodes[0]?.id === 'archive', movedTo.nodes[0]?.id)
  const removed = removePipelineNode(def, 'truth_revise')
  check('删除修正节点后指向它的分支被清除', removed.nodes.every((n) => n.branches.every((b) => b.target !== 'truth_revise')), JSON.stringify(removed.nodes.map((n) => n.branches)))
  const disabled = setPipelineNodeEnabled(def, 'turn', false)
  check('停用阶段写入 enabled=false', getPipelineNode(disabled, 'turn')?.enabled === false)

  const bound = updatePipelineNode(def, 'truth_generate', {
    promptId: 'custom-director-prompt',
    model: { profileId: 'p1', model: 'm1' },
    params: { temperature: 0.3, maxTokens: 4096 },
    name: '自定义真相生成',
  })
  const boundNode = getPipelineNode(bound, 'truth_generate')
  check('节点绑定 prompt/model/params/name', boundNode?.promptId === 'custom-director-prompt' && boundNode.model?.model === 'm1' && boundNode.params.temperature === 0.3 && boundNode.params.maxTokens === 4096 && boundNode.name === '自定义真相生成', JSON.stringify(boundNode))
  const normalized = normalizePipelineTopology(JSON.parse(JSON.stringify(bound)))
  const normalizedNode = getPipelineNode(normalized, 'truth_generate')
  check('绑定经归一化/序列化后保留', normalizedNode?.promptId === 'custom-director-prompt' && normalizedNode.model?.profileId === 'p1' && normalizedNode.params.maxTokens === 4096, JSON.stringify(normalizedNode))
  check('resolvePipelineNodeParams 保留节点覆盖', resolvePipelineNodeParams(normalizedNode!).maxTokens === 4096, JSON.stringify(resolvePipelineNodeParams(normalizedNode!)))
  check('summarizePipeline 输出节点摘要', summarizePipeline(bound).find((s) => s.id === 'truth_generate')?.promptId === 'custom-director-prompt')

  // 3. 条件求值 / 分支
  console.log('\n── 条件与分支 ──')
  const c = ctx({ review: { pass: false, advice: 'x' }, state: { turnCount: 3, ap: 0 } })
  check('eq false 命中', evaluateCondition({ variable: 'review.pass', operator: 'eq', value: false }, c))
  check('eq true 不命中', !evaluateCondition({ variable: 'review.pass', operator: 'eq', value: true }, c))
  check('neq 取反', evaluateCondition({ variable: 'review.pass', operator: 'neq', value: true }, c))
  check('数字比较', evaluateCondition({ variable: 'state.turnCount', operator: 'gte', value: 3 }, c))
  check('truthy / falsy', evaluateCondition({ variable: 'state.ap', operator: 'falsy' }, c) && evaluateCondition({ variable: 'review', operator: 'truthy' }, c))
  check('exists 对缺失变量为 false', !evaluateCondition({ variable: 'review.missing', operator: 'exists' }, c))
  check('空条件视为 true', evaluateCondition(undefined, c))
  c.results.truth_review = { nodeId: 'truth_review', stageId: 'truth_review', name: '审查', status: 'failed', startedAt: 0, durationMs: 0 }
  check('stages.<id>.status 可读', evaluateCondition({ variable: 'stages.truth_review.status', operator: 'eq', value: 'failed' }, c))
  check('readVariable 支持 vars 前缀', readVariable(ctx({ x: { y: 2 } }), 'x.y') === 2)
  const branchNode: PipelineNode = {
    ...createDefaultPipeline().nodes.find((n) => n.id === 'truth_review')!,
    branches: [
      { id: 'b1', when: { variable: 'review.pass', operator: 'eq', value: false }, target: 'truth_revise' },
      { id: 'b2', target: END_NODE },
    ],
  }
  check('分支按顺序取第一条命中', chooseBranch(branchNode, c) === 'truth_revise', String(chooseBranch(branchNode, c)))
  check('无命中时回退顺序流转', chooseBranch({ ...branchNode, branches: [] }, c) === undefined)

  // 4. 编排器
  console.log('\n── 编排器 ──')
  const truthTopology: PipelineTopology = {
    version: 2,
    nodes: ['truth_generate', 'truth_review', 'truth_revise'].map((id) => ({ ...getPipelineNode(def, id)! })),
  }
  const makeExecutors = (passReview: boolean): Record<string, StageExecutor> => ({
    truth_generate: () => ({ status: 'ok', vars: { truth: { caseName: 'x' } } }),
    truth_review: () => ({ status: 'ok', vars: { review: { pass: passReview, advice: passReview ? '' : '改一下' } } }),
    truth_revise: () => ({ status: 'ok', vars: { review: { pass: true, advice: '' } } }),
  })
  const failedRun = await runPipeline(truthTopology, makeExecutors(false), { startAt: 'truth_generate' })
  check('审查失败 → 进入修正', failedRun.visited.join(',') === 'truth_generate,truth_review,truth_revise', failedRun.visited.join(','))
  check('审查失败修正后 completed', failedRun.status === 'completed', failedRun.status)
  check('执行结果按节点记录', Object.keys(failedRun.results).length === 3, Object.keys(failedRun.results).join(','))
  const passRun = await runPipeline(truthTopology, makeExecutors(true), { startAt: 'truth_generate' })
  check('审查通过 → PASS 分支直接结束(不进入修正)', passRun.visited.join(',') === 'truth_generate,truth_review', passRun.visited.join(','))
  check('审查通过后没有修正执行记录', passRun.results.truth_revise === undefined, JSON.stringify(passRun.results.truth_revise))
  check('审查通过直接完成', passRun.status === 'completed', passRun.status)

  const disabledReview = {
    ...truthTopology,
    nodes: truthTopology.nodes.map((n) => (n.id === 'truth_review' ? { ...n, enabled: false } : n)),
  }
  const noReview = await runPipeline(disabledReview, makeExecutors(false), { startAt: 'truth_generate' })
  check('停用审查 → 跳过审查与修正', noReview.results.truth_review?.status === 'skipped' && noReview.results.truth_revise?.status === 'skipped' && noReview.status === 'completed', JSON.stringify(noReview.visited))

  const failTopology: PipelineTopology = {
    version: 2,
    nodes: [
      { ...getPipelineNode(def, 'truth_generate')!, branches: [{ id: 'retry', when: { variable: 'stages.truth_generate.status', operator: 'eq', value: 'failed' }, target: 'truth_generate' }] },
    ],
  }
  const loopRun = await runPipeline(failTopology, { truth_generate: () => ({ status: 'failed', message: 'x' }) }, { startAt: 'truth_generate', maxSteps: 3 })
  check('失败分支成环时触发循环保护', loopRun.status === 'loop', loopRun.status)

  const humanTopology: PipelineTopology = { version: 2, nodes: [{ ...getPipelineNode(def, 'scene_select')! }] }
  const humanRun = await runPipeline(humanTopology, {}, {})
  check('human 阶段无执行器时暂停', humanRun.status === 'waiting' && humanRun.waitingAt === 'scene_select', JSON.stringify(humanRun))

  const missingExecutor = await runPipeline({ version: 2, nodes: [{ ...getPipelineNode(def, 'truth_generate')! }] }, {}, {})
  check('LLM 阶段缺执行器 → 跳过(程序阶段语义)', missingExecutor.status === 'completed' && missingExecutor.results.truth_generate?.status === 'skipped', JSON.stringify(missingExecutor.results))

  // 5. 持久化 / 迁移 / 脏数据
  console.log('\n── 持久化与迁移 ──')
  const storage = memoryStorage()
  const saved = savePipelineTopology(disabled, { storage })
  check('保存返回归一化拓扑', saved.version === 2)
  const loaded = loadPipelineTopology({ storage })
  check('保存后可读回停用状态', getPipelineNode(loaded, 'turn')?.enabled === false, JSON.stringify(getPipelineNode(loaded, 'turn')))
  const legacyStorage = memoryStorage({ 'mystery-pipeline-config': JSON.stringify({ enabled: { truth_review: false, truth_revise: false } }) })
  const legacy = loadPipelineTopology({ storage: legacyStorage })
  check('旧 enabled 配置迁移到节点', getPipelineNode(legacy, 'truth_review')?.enabled === false && getPipelineNode(legacy, 'truth_revise')?.enabled === false, JSON.stringify(summarizePipeline(legacy)))
  const dirty = normalizePipelineTopology({ nodes: [
    { id: 'unknown', stageId: 'nope' },
    { id: 'a', stageId: 'truth_generate', promptId: 'x', model: 'p|m', params: { temperature: 'bad' }, branches: [{ target: 'missing' }, { target: END_NODE }] },
  ] })
  check('未知阶段被丢弃', dirty.nodes.length === 1 && dirty.nodes[0].stageId === 'truth_generate', JSON.stringify(dirty.nodes))
  check('非法参数被过滤、字符串 model 被解析', dirty.nodes[0]?.params.temperature === undefined && dirty.nodes[0]?.model?.model === 'm', JSON.stringify(dirty.nodes[0]))
  check('指向不存在节点的分支被丢弃', dirty.nodes[0]?.branches.length === 1 && dirty.nodes[0].branches[0].target === END_NODE, JSON.stringify(dirty.nodes[0]?.branches))
  storage.setItem('mystery-pipeline-topology', '{bad json')
  check('损坏 JSON 回退默认拓扑', loadPipelineTopology({ storage }).nodes.length === STAGE_CATALOG.length)
  storage.setItem('mystery-pipeline-topology', JSON.stringify(def))
  resetPipelineTopology({ storage })
  check('恢复默认清除持久化键', storage.getItem('mystery-pipeline-topology') === null)

  // 5.5 默认拓扑可达性(顺序边不能被忽略)
  const defaultIssues = validatePipelineTopology(createDefaultPipeline())
  check('默认拓扑没有不可达/错误', defaultIssues.length === 0, JSON.stringify(defaultIssues))

  // 6. 旧 API 兼容
  const { isStageEnabled, loadPipelineConfig, savePipelineConfig } = await import('../src/governance/pipeline-config')
  // 兼容层使用真实 localStorage;Node 下无 localStorage 时回退默认,这里只验证 API 形状
  check('旧 API 仍可调用', typeof isStageEnabled('truth_review') === 'boolean' && typeof loadPipelineConfig().enabled === 'object')
  savePipelineConfig({ enabled: { truth_review: false } })

  // 6.5 Game State Machine ↔ Runtime 暂停/恢复协议
  console.log('\n── 状态机/Runtime 暂停协议 ──')
  check(
    'GamePhase 映射到固定状态机阶段',
    stageForPhase('difficulty-select') === 'truth' && stageForPhase('playing') === 'turn' && GAME_PHASE_STAGE.ended === 'accuse',
    JSON.stringify(GAME_PHASE_STAGE),
  )
  check(
    '真相暂停只在 difficulty-select 可恢复',
    truthResumePhaseError('difficulty-select') === null && !!truthResumePhaseError('playing'),
    String(truthResumePhaseError('playing')),
  )

  // 7. StageExecutor 接口 / 执行器目录 / 可执行区间
  console.log('\n── StageExecutor 与可执行区间 ──')
  check(
    '八类 StageExecutor 完整',
    STAGE_EXECUTOR_IDS.join(',') === 'scene,truth,opening,turn,reasoning,accuse,archive,custom',
    STAGE_EXECUTOR_IDS.join(','),
  )
  check(
    '八类执行器档案齐全且与阶段目录一致',
    STAGE_EXECUTOR_IDS.every((id) => STAGE_EXECUTOR_PROFILES[id]?.id === id)
      && Object.values(STAGE_EXECUTOR_PROFILES).every((p) => p.stages.every((stageId) => stageExecutorIdOf(stageId) === p.id)),
    JSON.stringify(STAGE_EXECUTOR_PROFILES),
  )
  check(
    '每个阶段类型都映射到执行器',
    STAGE_CATALOG.every((stage) => stageExecutorIdOf(stage.id) === stage.executor && STAGE_EXECUTOR_IDS.includes(stage.executor)),
    JSON.stringify(STAGE_CATALOG.map((s) => [s.id, s.executor])),
  )
  check(
    'truth/custom 已接入 Runtime,其余为状态机管理',
    ['truth_generate', 'truth_confirm', 'truth_review', 'truth_revise', 'custom'].every(isRuntimeExecutableStage)
      && ['scene_generate', 'scene_select', 'opening', 'turn', 'reasoning', 'accuse', 'archive'].every((id) => !isRuntimeExecutableStage(id)),
    JSON.stringify(STAGE_CATALOG.map((s) => [s.id, s.runtime])),
  )
  const range = getRuntimeStageRange(def)
  check(
    '默认可执行区间 = truth_generate→truth_revise(含停用的 truth_confirm)',
    !!range && range.nodeIds.join(',') === 'truth_generate,truth_confirm,truth_review,truth_revise',
    range?.nodeIds.join(','),
  )
  check(
    '真相段子拓扑只含可执行节点',
    getRuntimeSubTopology(def)?.nodes.map((n) => n.stageId).join(',') === 'truth_generate,truth_confirm,truth_review,truth_revise',
    getRuntimeSubTopology(def)?.nodes.map((n) => n.stageId).join(','),
  )
  const inserted = addRuntimePipelineNode(def, 'custom', 'truth_generate')
  check(
    '新增自定义阶段落在真相段内',
    inserted.nodes.map((n) => n.stageId).join(',').startsWith('scene_generate,scene_select,truth_generate,custom,truth_confirm,truth_review'),
    inserted.nodes.map((n) => n.stageId).join(','),
  )
  check(
    '状态机节点不可上移/下移',
    !canMovePipelineNode(def, 'opening', -1)
      && movePipelineNodeWithinRuntime(def, 'opening', -1).nodes.map((n) => n.id).join(',') === def.nodes.map((n) => n.id).join(','),
    'opening',
  )
  check(
    '可执行节点可在区间内重排',
    canMovePipelineNode(def, 'truth_review', -1)
      && movePipelineNodeWithinRuntime(def, 'truth_review', -1).nodes.findIndex((n) => n.id === 'truth_review')
        === def.nodes.findIndex((n) => n.id === 'truth_confirm'),
    'truth_review',
  )
  const messyTopology: PipelineTopology = {
    version: 2,
    nodes: ['opening', 'scene_generate', 'truth_generate', 'truth_confirm', 'truth_review', 'truth_revise', 'scene_select', 'turn', 'reasoning', 'accuse', 'archive']
      .map((id) => ({ ...getPipelineNode(def, id)! })),
  }
  const canonicalMessy = normalizePipelineTopology(JSON.parse(JSON.stringify(messyTopology)))
  check(
    '归一化恢复状态机阶段固定顺序',
    canonicalMessy.nodes.map((n) => n.stageId).join(',') === def.nodes.map((n) => n.stageId).join(','),
    canonicalMessy.nodes.map((n) => n.stageId).join(','),
  )
  const customAtEnd: PipelineTopology = {
    version: 2,
    nodes: [
      ...def.nodes.map((n) => ({ ...n, branches: [...n.branches] })),
      { id: 'custom-tail', stageId: 'custom', promptId: 'truth-protocol', model: null, params: {}, enabled: true, branches: [] },
    ],
  }
  const canonicalCustom = normalizePipelineTopology(JSON.parse(JSON.stringify(customAtEnd)))
  check(
    '旧的尾部自定义阶段被归一化回真相段',
    canonicalCustom.nodes.findIndex((n) => n.id === 'custom-tail') < canonicalCustom.nodes.findIndex((n) => n.stageId === 'opening'),
    canonicalCustom.nodes.map((n) => n.stageId).join(','),
  )
  const noTruthGenerate: PipelineTopology = { version: 2, nodes: def.nodes.filter((n) => n.stageId !== 'truth_generate').map((n) => ({ ...n })) }
  check(
    '缺少 truth_generate 时拓扑校验报错',
    validatePipelineTopology(noTruthGenerate).some((issue) => issue.level === 'error' && /truth_generate/.test(issue.message)),
    JSON.stringify(validatePipelineTopology(noTruthGenerate)),
  )
  check(
    '节点可编辑性:真相=true / 开场=false',
    isNodeRuntimeExecutable(getPipelineNode(def, 'truth_generate')!)
      && !isNodeRuntimeExecutable(getPipelineNode(def, 'opening')!),
    'truth_generate/opening',
  )
  check(
    '统一绑定解析返回 prompt/params',
    (() => {
      const node = getPipelineNode(bound, 'truth_generate')!
      const resolved = resolvePipelineStageBinding(node, 'fallback')
      return resolved.promptId === 'custom-director-prompt' && resolved.params.maxTokens === 4096
    })(),
    'resolvePipelineStageBinding',
  )
  check(
    '节点缺失时绑定解析回退 fallback',
    resolvePipelineStageBinding(undefined, 'fallback-prompt').promptId === 'fallback-prompt',
    'fallback',
  )

  // 8. PipelineRuntime:顺序 / 条件 / 分支 / 循环
  console.log('\n── PipelineRuntime ──')
  function customNode(id: string, branches: PipelineNode['branches'] = []): PipelineNode {
    return { id, stageId: 'custom', promptId: '', model: null, params: {}, enabled: true, branches }
  }
  const order: string[] = []
  const sequenceExecutor: StageExecutorDef = {
    id: 'custom',
    name: '测试顺序执行器',
    stages: ['custom'],
    execute: (node) => {
      order.push(node.id)
      return { status: 'ok' }
    },
  }
  const sequenceTopology: PipelineTopology = { version: 2, nodes: [customNode('a'), customNode('b')] }
  const sequenceRuntime = new PipelineRuntime({ topology: sequenceTopology, executors: [sequenceExecutor], now: () => 1000 })
  const sequenceRun = await sequenceRuntime.run()
  check('按拓扑顺序执行', sequenceRun.status === 'completed' && order.join(',') === 'a,b', order.join(','))
  check('RunManifest 记录节点与耗时', sequenceRun.manifest.nodes.length === 2 && sequenceRun.manifest.visited.join(',') === 'a,b', JSON.stringify(sequenceRun.manifest))

  const movableTopology: PipelineTopology = { version: 2, nodes: [customNode('m1'), customNode('m2')] }
  const movedTopology = movePipelineNodeWithinRuntime(movableTopology, 'm2', -1)
  const movedOrder: string[] = []
  const movedRuntime = new PipelineRuntime({
    topology: movedTopology,
    executors: [{
      id: 'custom',
      name: '重排执行器',
      stages: ['custom'],
      execute: (node) => {
        movedOrder.push(node.id)
        return { status: 'ok' }
      },
    }],
    now: () => 1050,
  })
  const movedRun = await movedRuntime.run()
  check('画布重排改变真实执行顺序', movedRun.status === 'completed' && movedOrder.join(',') === 'm2,m1', movedOrder.join(','))

  const branchTopology: PipelineTopology = {
    version: 2,
    nodes: [
      { ...customNode('start', [{ id: 'to-c', when: { variable: 'flag', operator: 'eq', value: true }, target: 'c' }]) },
      customNode('b'),
      customNode('c'),
    ],
  }
  const branchExecutor: StageExecutorDef = {
    id: 'custom',
    name: '分支执行器',
    stages: ['custom'],
    execute: () => ({ status: 'ok' }),
  }
  const branchRun = await new PipelineRuntime({ topology: branchTopology, executors: [branchExecutor], now: () => 1100 }).run({ initialVars: { flag: true } })
  check('条件分支命中后跳转', branchRun.visited.join(',') === 'start,c', branchRun.visited.join(','))
  const skipTopology: PipelineTopology = {
    version: 2,
    nodes: [
      { ...customNode('start'), when: { variable: 'flag', operator: 'eq', value: false } },
      customNode('b'),
    ],
  }
  const skipRun = await new PipelineRuntime({ topology: skipTopology, executors: [branchExecutor], now: () => 1200 }).run({ initialVars: { flag: true } })
  check('进入条件不满足时跳过', skipRun.results.start?.status === 'skipped' && skipRun.visited.join(',') === 'start,b', JSON.stringify(skipRun.visited))

  const loopTopology: PipelineTopology = { version: 2, nodes: [customNode('loop', [{ id: 'again', target: 'loop' }])] }
  const loopRuntime = await new PipelineRuntime({ topology: loopTopology, executors: [branchExecutor], now: () => 1300 }).run({ maxSteps: 3 })
  check('Runtime 循环保护', loopRuntime.status === 'loop', loopRuntime.status)

  // 9. HumanGate + checkpoint/resume/retry
  console.log('\n── HumanGate / checkpoint ──')
  const gateTopology: PipelineTopology = { version: 2, nodes: [customNode('gate')] }
  const gateExecutor: StageExecutorDef = {
    id: 'custom',
    name: '闸门执行器',
    stages: ['custom'],
    execute: (_node, ctx) => {
      if (ctx.human?.action === 'submit') return { status: 'ok', vars: { choice: ctx.human.input } }
      return {
        status: 'waiting',
        gate: {
          title: '选择下一步',
          input: 'choice',
          options: [{ id: 'x', label: '调查 X' }, { id: 'y', label: '调查 Y' }],
        },
      }
    },
  }
  const gateStore = createMemoryCheckpointStore()
  const gateRuntime = new PipelineRuntime({ topology: gateTopology, executors: [gateExecutor], store: gateStore, now: () => 2000 })
  const gateRun = await gateRuntime.run()
  check(
    'HumanGate 暂停并返回 gate',
    gateRun.status === 'waiting' && gateRun.gate?.title === '选择下一步' && gateRun.gate?.options?.length === 2,
    JSON.stringify(gateRun.gate),
  )
  check(
    'checkpoint 保存等待节点',
    gateRun.checkpoint?.status === 'waiting' && gateRun.checkpoint?.waitingAt === 'gate' && gateStore.load(gateRun.runId)?.runId === gateRun.runId,
    JSON.stringify(gateRun.checkpoint),
  )
  const resumed = await gateRuntime.resume(gateRun.runId, { action: 'submit', input: 'y' })
  check(
    'resume 注入玩家决定并完成',
    resumed.status === 'completed' && resumed.context.vars.choice === 'y',
    JSON.stringify(resumed.context.vars),
  )
  check('完成后清理 checkpoint', gateStore.load(gateRun.runId) === null)

  const humanOnlyTopology: PipelineTopology = { version: 2, nodes: [{ ...getPipelineNode(def, 'scene_select')! }] }
  const humanOnlyRun = await new PipelineRuntime({ topology: humanOnlyTopology, executors: [], now: () => 2050 }).run()
  check(
    'human 阶段无执行器时生成默认 gate',
    humanOnlyRun.status === 'waiting' && humanOnlyRun.gate?.input === 'none' && humanOnlyRun.gate?.stageId === 'scene_select',
    JSON.stringify(humanOnlyRun.gate),
  )

  const crossStore = createMemoryCheckpointStore()
  const runtimeA = new PipelineRuntime({ topology: gateTopology, executors: [gateExecutor], store: crossStore, now: () => 2100 })
  const runA = await runtimeA.run()
  const runtimeB = new PipelineRuntime({ topology: gateTopology, executors: [gateExecutor], store: crossStore, now: () => 2200 })
  const runB = await runtimeB.resume(runA.runId, { action: 'submit', input: 'x' })
  check('新 Runtime 实例可从持久化 checkpoint 恢复', runB.status === 'completed' && runB.context.vars.choice === 'x', JSON.stringify(runB.context.vars))

  const mismatchStore = createMemoryCheckpointStore()
  const mismatchRuntimeA = new PipelineRuntime({ topology: gateTopology, executors: [gateExecutor], store: mismatchStore, now: () => 2300 })
  const mismatchRunA = await mismatchRuntimeA.run()
  const changedTopology: PipelineTopology = { version: 2, nodes: [{ ...customNode('gate'), promptId: 'changed-prompt' }] }
  const mismatchRuntimeB = new PipelineRuntime({ topology: changedTopology, executors: [gateExecutor], store: mismatchStore, now: () => 2400 })
  const mismatchRun = await mismatchRuntimeB.resume(mismatchRunA.runId, { action: 'submit', input: 'x' })
  check('拓扑变更后拒绝恢复 checkpoint', mismatchRun.status === 'failed' && /拓扑已变更/.test(mismatchRun.error ?? ''), mismatchRun.error)
  check('拓扑指纹随节点绑定变化', topologyFingerprint(gateTopology) !== topologyFingerprint(changedTopology))

  let attempts = 0
  const flakyExecutor: StageExecutorDef = {
    id: 'custom',
    name: '可重试执行器',
    stages: ['custom'],
    execute: () => {
      attempts++
      if (attempts === 1) return { status: 'failed', message: '第一次失败' }
      return { status: 'ok' }
    },
  }
  const retryStore = createMemoryCheckpointStore()
  const retryRuntime = new PipelineRuntime({ topology: gateTopology, executors: [flakyExecutor], store: retryStore, now: () => 2500 })
  const retryFailedRun = await retryRuntime.run()
  check(
    '失败保存 failed checkpoint',
    retryFailedRun.status === 'failed' && retryFailedRun.checkpoint?.status === 'failed' && retryFailedRun.checkpoint?.failedAt === 'gate',
    JSON.stringify(retryFailedRun.checkpoint),
  )
  const retriedRun = await retryRuntime.retry(retryFailedRun.runId)
  check('retry 重跑失败节点并完成', retriedRun.status === 'completed' && attempts === 2, `attempts=${attempts}`)

  // 10. 默认真相段接入 Runtime(行为与旧编排器等价)
  console.log('\n── 真相段 Runtime 接入 ──')
  const truthSub = getRuntimeSubTopology(def)!
  const truthRuntimeExecutors = (passReview: boolean): StageExecutorDef[] => [{
    id: 'truth',
    name: 'fake truth',
    stages: ['truth_generate', 'truth_confirm', 'truth_review', 'truth_revise'],
    execute: (node) => {
      if (node.stageId === 'truth_generate') return { status: 'ok', vars: { truth: { caseName: 'x' } } }
      if (node.stageId === 'truth_review') return { status: 'ok', vars: { review: { pass: passReview, advice: passReview ? '' : '改一下' } } }
      return { status: 'ok', vars: { review: { pass: true, advice: '' } } }
    },
  }]
  const truthPass = await new PipelineRuntime({ topology: truthSub, executors: truthRuntimeExecutors(true), now: () => 3000 }).run({ initialVars: { review: { pass: true, advice: '' } } })
  check('默认真相段 PASS 路径与旧行为一致(停用闸门被跳过)', truthPass.status === 'completed' && truthPass.visited.join(',') === 'truth_generate,truth_confirm,truth_review' && truthPass.results.truth_confirm?.status === 'skipped', truthPass.visited.join(','))
  const truthFail = await new PipelineRuntime({ topology: truthSub, executors: truthRuntimeExecutors(false), now: () => 3100 }).run({ initialVars: { review: { pass: true, advice: '' } } })
  check('默认真相段 FAIL → 修正路径与旧行为一致(停用闸门被跳过)', truthFail.status === 'completed' && truthFail.visited.join(',') === 'truth_generate,truth_confirm,truth_review,truth_revise', truthFail.visited.join(','))
  check(
    'Registry 按阶段类型解析执行器',
    (() => {
      const registry = new StageExecutorRegistry(truthRuntimeExecutors(true))
      return registry.resolve('truth_generate')?.id === 'truth' && typeof registry.toExecutorMap().truth_review === 'function'
    })(),
    'registry',
  )

  console.log(`\n========== 结果: ${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

main().catch((e) => {
  console.error('\n❌ 测试异常:', e?.message ?? e)
  process.exit(1)
})
