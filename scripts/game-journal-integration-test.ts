/**
 * V4 人话运行记录接入测试（纯逻辑，不调真实网络）
 *
 * 用注入的 ChatTransport 跑通控制器真实链路：
 *   opening -> 3 个行动（其中 1 次失败调用）-> 推理 -> 终局裁决 -> 确认 -> 后日谈
 * 验证：
 * 1. callV4Stage 前后计时并产出 JournalCall（成功/失败都保留）；
 * 2. JournalTurn 按 turnId 归并，行动与推理分离，stateDiff 由通用 JSON diff 生成；
 * 3. buildRunJournal / summarizeRun / toHumanTimeline 可直接给 UI 使用且可 JSON 序列化；
 * 4. transcript 仍是纯净的「玩家原文 + AI 正文」，没有旧 options / tool JSON。
 */

import type { ChatTransport, ChatResult } from '../src/game/runtime/llm-http'
import { __setChatTransportForTest } from '../src/game/runtime/llm-http'
import type { CaseBlueprint } from '../src/game/domain/blueprint'
import { defaultUiTerminology } from '../src/game/domain/blueprint'
import { createInitialGameState } from '../src/game/domain/state'
import {
  act,
  appendJournalCall,
  chooseScene,
  confirmVerdict,
  newGameSession,
  prepareVerdict,
  recordJournalEvent,
  startGame,
  submitHypothesis,
  type GameCallbacks,
  type GameSession,
} from '../src/game/runtime/game-controller'
import {
  buildRunJournal,
  formatCallForDisplay,
  summarizeRun,
  toHumanTimeline,
} from '../src/game/governance/journal'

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

function json(value: unknown): string {
  return JSON.stringify(value)
}

function tool(name: string, args: Record<string, unknown>): ChatResult['toolCalls'][number] {
  return {
    id: 'call-' + name + '-' + Math.random().toString(36).slice(2, 8),
    name,
    args,
    raw: {
      id: 'raw-' + name,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    },
  }
}

function result(content: string, toolCalls: ChatResult['toolCalls'] = []): ChatResult {
  return { content, reasoning: null, toolCalls }
}

const blueprint: CaseBlueprint = {
  caseId: 'case-journal-test',
  caseType: 'mystery',
  caseName: '雾港日志案',
  uiTerminology: defaultUiTerminology('mystery'),
  premise: {
    sceneName: '灯塔客厅',
    sceneDesc: '海雾漫进窗缝，壁炉只剩灰。',
    openingHook: '守塔人昨夜没有回港。',
    initialLocationId: 'loc-1',
  },
  worldTruth: {
    summary: '程砚伪造了值夜记录。',
    coreMechanism: '撕掉日志后重抄。',
    motiveOrRootCause: '掩盖旧事故。',
    timeline: [{ time: '昨夜', event: '程砚登塔', actors: ['程砚'] }],
  },
  locations: [
    {
      id: 'loc-1',
      name: '灯塔客厅',
      publicDesc: '一张旧木桌，墙上挂着值夜表。',
      hiddenDetails: '抽屉夹层有纸屑。',
      connectedIds: [],
    },
  ],
  npcs: [
    {
      id: 'npc-1',
      name: '程砚',
      publicIdentity: '建筑师',
      initialLocationId: 'loc-1',
      personality: {
        traits: ['克制', '自尊心强'],
        speechStyle: '句子很短，习惯反问。',
        valuesAndFears: '最怕旧事故被翻出。',
      },
      secret: '他改过日志。',
      knowledgeScope: '知道灯塔结构。',
      initialAttitude: 'cooperative',
      pressureRule: {
        calm: '配合但回避细节。',
        pressed: '先沉默再转移话题。',
        exposed: '沉默后承认。',
        wronglyAccused: '冷脸否认。',
      },
      relationships: [],
    },
  ],
  keyEvidence: [
    {
      id: 'ev-1',
      title: '撕裂的航海日志',
      category: '物证',
      evidence: '日志最后一页被撕去，纸茬很新。',
      pointsTo: '有人销毁登塔记录',
      isRedHerring: false,
      accessPaths: [
        { id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查木桌抽屉', requiredLocationId: 'loc-1' },
      ],
    },
  ],
  riskRules: {
    maxRisk: 3,
    protectedActions: ['常规探索'],
    triggers: ['无据污蔑', '破坏现场'],
  },
  verdictSpec: {
    target: '程砚',
    coreConclusion: '他伪造了值夜日志',
    validProofPaths: [{ description: '日志纸茬 + 值夜表', requiredEvidenceIds: ['ev-1'] }],
    minEvidenceFloor: 1,
  },
  tropeFingerprint: { settingTag: '灯塔', mechanismTag: '伪造日志', twistTag: '旧事故' },
}

function fixtureSession(): GameSession {
  const session = newGameSession()
  session.state.sceneOptions = [
    { caseName: '雾港日志案', sceneName: '灯塔客厅', sceneDesc: '海雾漫进窗缝。', genreHint: '悬疑' },
  ]
  session.state.phase = 'scene-select'
  chooseScene(session, 0)
  session.blueprint = blueprint
  session.state = createInitialGameState(blueprint, '标准')
  session.state.phase = 'difficulty-select'
  session.state.sceneName = '灯塔客厅'
  session.state.sceneDesc = '海雾漫进窗缝。'
  return session
}

async function main(): Promise<void> {
  console.log('========== V4 运行记录接入测试 ==========\n')

  const session = fixtureSession()
  const callbacks: GameCallbacks = {
    onCall: (call) => appendJournalCall(session, call),
  }
  recordJournalEvent(session, 'difficulty_select', '标准', { difficulty: '标准' })

  let failNextTurn = true
  let turnAnswerIndex = 0
  const transport: ChatTransport = async (_messages, _tools, opts) => {
    const stage = String(opts.stage ?? '')
    if (stage === 'opening') {
      return result('开场正文：你推开灯塔的门。', [tool('start_game', {
        body: '你推开灯塔的门，海雾跟着涌进来。',
        options: ['查看木桌', '询问程砚'],
        unlockedEvidenceIds: ['ev-1'],
        notes: [{ category: '观察', text: '杯底有一圈茶渍' }],
        suspicions: [{ text: '谁动过日志？' }],
        sceneLocationId: 'loc-1',
      })])
    }
    if (stage === 'turn') {
      if (failNextTurn) {
        failNextTurn = false
        throw new Error('mock 500：模拟网络中断')
      }
      turnAnswerIndex++
      return result('你继续检查木桌。', [tool('submit_turn', {
        body: '第' + turnAnswerIndex + '次调查：你检查木桌，什么也没发现。',
        options: ['查看抽屉', '询问程砚'],
        unlockedEvidenceIds: [],
        riskDelta: { delta: 0, reason: '' },
      })])
    }
    if (stage === 'reasoning') {
      return result('', [tool('feedback_mind_palace', {
        mode: 'guide',
        feedback: '先把时间线排出来，再对照日志纸茬。',
      })])
    }
    if (stage === 'accuse') {
      return result('', [tool('submit_verdict', {
        targetText: '程砚',
        conclusionText: '他撕掉日志重抄，掩盖旧事故。',
        citedEvidenceIds: ['ev-1'],
        unmappedQuotes: [],
        verdict: 'win',
        reason: '日志纸茬与值夜表互相印证。',
      })])
    }
    if (stage === 'epilogue') {
      return result('后日谈：雾散了，灯塔重新亮起。')
    }
    throw new Error('测试未预期的阶段：' + stage)
  }

  __setChatTransportForTest(transport)
  try {
    console.log('── 1. 真实控制器链路（含失败调用） ──')
    await startGame(session, callbacks)
    let failedAct = ''
    try {
      await act(session, '检查木桌', callbacks)
    } catch (error) {
      failedAct = error instanceof Error ? error.message : String(error)
    }
    check('行动失败向上抛出', failedAct.includes('mock 500'))
    await act(session, '查看抽屉', callbacks)
    await act(session, '询问程砚', callbacks)
    await act(session, '核对值夜表', callbacks)
    check('3 个成功行动后 turnCount=3', session.state.turnCount === 3)
    await submitHypothesis(session, '我怀疑程砚撕掉了日志', callbacks)
    const pending = await prepareVerdict(session, '就是程砚，他伪造了值夜日志', ['ev-1'], callbacks)
    check('终局主张已挂起', pending.verdict === 'win' && session.pendingVerdict !== null)
    await confirmVerdict(session, callbacks)
    check('确认后进入结局', session.state.phase === 'ended' && session.state.ending?.outcome === 'win')

    console.log('\n── 2. 调用采集（成功 + 失败） ──')
    const calls = session.journal.calls
    check('JournalCall 已收集到 session', calls.length === 8, 'calls=' + calls.length)
    check('失败调用保留 ok=false', calls.filter((call) => !call.ok).length === 1)
    check('失败调用带错误信息', calls.some((call) => !call.ok && String(call.response?.error ?? '').includes('mock 500')))
    check('每次调用有 turnId / stage / 计时', calls.every((call) => call.turnId.length > 0 && call.stage.length > 0 && call.durationMs >= 0))
    check('成功调用带工具名', calls.some((call) => call.ok && call.tools?.includes('submit_turn')))
    check('opening 与 epilogue 调用均被记录', calls.some((call) => call.stage === 'opening') && calls.some((call) => call.stage === 'epilogue'))

    console.log('\n── 3. JournalTurn / turnId 归并 ──')
    const turns = session.journal.turns
    check('控制器写入 8 个 JournalTurn', turns.length === 8, 'turns=' + turns.length)
    check('opening 回合存在', turns.some((turn) => turn.stepType === 'opening' && turn.turnId.endsWith(':opening:1')))
    check('3 个行动回合存在', turns.filter((turn) => turn.stepType === 'turn' && turn.action !== '确认终局裁决').length === 3)
    check('推理回合与行动回合分离', turns.some((turn) => turn.stepType === 'reasoning') && turns.filter((turn) => turn.stepType === 'reasoning').length === 1)
    check('推理回合 turnNumber 与行动回合相同但 turnId 不同', (() => {
      const action = turns.filter((turn) => turn.stepType === 'turn').at(-1)
      const reasoning = turns.find((turn) => turn.stepType === 'reasoning')
      return !!action && !!reasoning && action.turnNumber === reasoning.turnNumber && action.turnId !== reasoning.turnId
    })())
    check('终局裁决回合存在', turns.filter((turn) => turn.stepType === 'verdict').length === 2)
    check('后日谈回合存在', turns.some((turn) => turn.stepType === 'epilogue'))
    check('JournalTurn options 全是纯文本', turns.every((turn) => Array.isArray(turn.options) && turn.options.every((option) => typeof option === 'string')))

    console.log('\n── 4. stateDiff（通用 JSON diff） ──')
    const openingTurn = turns.find((turn) => turn.stepType === 'opening')
    check('开场 stateDiff 记录证据解锁', !!openingTurn && openingTurn.stateDiff.some((entry) => entry.path.includes('discoveredEvidence') && entry.kind === 'added'))
    check('开场 stateDiff 记录笔记/疑点', !!openingTurn && openingTurn.stateDiff.some((entry) => entry.path.startsWith('notes')) && openingTurn.stateDiff.some((entry) => entry.path.startsWith('suspicions')))
    const verdictTurn = turns.find((turn) => turn.stepType === 'verdict' && turn.action === '确认终局裁决')
    check('确认裁决 stateDiff 记录 ending', !!verdictTurn && verdictTurn.stateDiff.some((entry) => entry.path === 'ending' && (entry.kind === 'changed' || entry.kind === 'added')))
    check('stateDiff 不依赖旧 GameState 字段（无负值/AP）', turns.every((turn) => turn.stateDiff.every((entry) => !/negativeImpacts|maxAp|final-call/.test(entry.path))))

    console.log('\n── 5. buildRunJournal / KPI / UI 数据 ──')
    const run = buildRunJournal({
      runId: session.runId,
      calls: session.journal.calls,
      turns: session.journal.turns,
      events: session.journal.events,
    })
    check('RunJournal 包含全部 turn', run.turns.length === 8)
    check('RunJournal 包含全部 call', run.calls.length === 8)
    check('RunJournal 包含全部 step', run.steps.length === 8)
    check('scene_select 事件进入 globalEvents', run.globalEvents.some((event) => event.kind === 'scene_select'))
    check('difficulty_select 事件进入 globalEvents', run.globalEvents.some((event) => event.kind === 'difficulty_select'))
    const failedTurnStep = run.steps.find((step) => step.turnId === run.turns.find((turn) => turn.stepType === 'turn')?.turnId)
    check('失败调用与同 turnId 成功调用归并在同一 step', !!failedTurnStep && failedTurnStep.calls.length === 2 && failedTurnStep.calls.some((call) => !call.ok))
    check('run 无未归因调用', run.unattributedCalls.length === 0, 'unattributed=' + run.unattributedCalls.length)
    check('run 状态为 win', run.status === 'win')
    const kpi = summarizeRun(run)
    check('KPI: 调用数正确', kpi.callCount === 8)
    check('KPI: 失败调用数正确', kpi.failedCallCount === 1)
    check('KPI: 回合/步骤数正确', kpi.turnCount === 8 && kpi.stepCount === 8)
    check('KPI: 总耗时为非负数', kpi.totalDurationMs >= 0 && Number.isFinite(kpi.totalDurationMs))
    check('KPI: 峰值步骤存在', kpi.peakStep !== null && kpi.peakStep.durationMs >= 0)
    const timeline = toHumanTimeline(run)
    check('时间线每个 step 一行', timeline.length === 8)
    check('时间线行包含 turnId 与调用数', timeline.every((row) => row.line.includes('turnId=') && row.line.includes('调用')))
    check('时间线没有 JSON 墙', timeline.every((row) => !row.line.trim().startsWith('{')))
    check('UI 数据可 JSON 序列化', json(JSON.parse(json(run))) === json(run))
    check('KPI 可 JSON 序列化', json(JSON.parse(json(kpi))) === json(kpi))
    check('调用展示包含调用/结果/正文', formatCallForDisplay(calls[0]).includes('【调用】') && formatCallForDisplay(calls[0]).includes('【结果】'))

    console.log('\n── 6. transcript 纯净性 ──')
    const transcriptJson = json(session.transcript)
    check('transcript 不含 toolCalls', !transcriptJson.includes('toolCalls'))
    check('transcript 不含工具 JSON 参数', !transcriptJson.includes('"args"') && !transcriptJson.includes('"arguments"'))
    check('transcript 不含旧 options 字段', !transcriptJson.includes('"options"'))
    check('transcript 不含 riskDelta/unlockedEvidenceIds', !transcriptJson.includes('riskDelta') && !transcriptJson.includes('unlockedEvidenceIds'))
    check('transcript 不含工具名', !transcriptJson.includes('submit_turn') && !transcriptJson.includes('start_game'))
    check('transcript 每条只有六个纯净字段', session.transcript.every((entry) => Object.keys(entry).sort().join(',') === 'narratorBody,playerInput,stepType,timestamp,turnId,turnSeq'))
    check('transcript 的 stepType 合法', session.transcript.every((entry) => ['opening', 'action', 'reasoning', 'epilogue'].includes(entry.stepType)))
    check('失败回合未污染 transcript', session.transcript.filter((entry) => entry.stepType === 'action').length === 3)

    console.log('\n── 7. 事件/边界 ──')
    check('session.journal.events 含 scene_select', session.journal.events.some((event) => event.kind === 'scene_select'))
    check('session.journal.events 含 confirm_claim', session.journal.events.some((event) => event.kind === 'confirm_claim'))
    check('JournalEvent 可 JSON 序列化', json(JSON.parse(json(session.journal.events))) === json(session.journal.events))
    check('空 journal 也能构建 RunJournal', (() => {
      const empty = buildRunJournal({ runId: 'run-empty' })
      return empty.turns.length === 0 && empty.calls.length === 0 && empty.status === 'abandoned'
    })())
  } finally {
    __setChatTransportForTest(null)
  }

  console.log('\n========== 结果 ==========')
  console.log('通过: ' + pass + '，失败: ' + fail)
  if (fail > 0) process.exitCode = 1
}

void main()
