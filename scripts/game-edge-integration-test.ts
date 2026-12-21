/**
 * V4 controller 边界集成测试（mock LLM transport）。
 * 只测 controller 的完整链路，不直接调用 reducer；不依赖真实模型/网络。
 *
 * 运行：npx tsx scripts/v4-edge-integration-test.ts
 */
import { __setChatTransportForTest, type ChatResult, type ChatTransport } from '../src/game/runtime/llm-http'
import {
  newGameSession,
  requestSceneOptions,
  chooseScene,
  chooseDifficulty,
  act,
  prepareVerdict,
  confirmVerdict,
  regenerateEpilogue,
  branchFromCheckpoint,
  playerView,
  type GameSession,
  type ValidationReport,
} from '../src/game/runtime/game-controller'
import { createCaseStore } from '../src/game/runtime/checkpoints'
import { defaultUiTerminology, type CaseBlueprint, type Difficulty } from '../src/game/domain/blueprint'
import type { GameState } from '../src/game/domain/state'
import { STATE_SYNC_RISK_REASON } from '../src/game/engine/state-reducer'

let passed = 0
let failed = 0
const failures: string[] = []

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed++
    console.log('  ✓ ' + name)
  } else {
    failed++
    failures.push(name + (detail ? '：' + detail : ''))
    console.log('  ✗ ' + name + (detail ? '：' + detail : ''))
  }
}

function checkEqual(name: string, actual: unknown, expected: unknown): void {
  check(name, Object.is(actual, expected), 'actual=' + String(actual) + ' expected=' + String(expected))
}

interface MockCall {
  stage: string
  promptId?: string
  turnId?: string
  turn?: number
}

interface MockSpec {
  blueprint: CaseBlueprint
  opening: Record<string, unknown>
  turn?: (index: number, call: MockCall) => ChatResult
  stateSync?: (index: number, call: MockCall) => ChatResult
  accuse?: (index: number, call: MockCall) => ChatResult
  rebound?: (index: number, call: MockCall) => ChatResult
  epilogue?: (index: number, call: MockCall) => ChatResult
  sceneOptions?: Array<Record<string, string>>
}

interface MockHandle {
  calls: MockCall[]
  counts: Record<string, number>
}

function toolResult(name: string, args: Record<string, unknown>): ChatResult {
  const id = 'mock-' + name + '-' + Math.random().toString(36).slice(2, 8)
  return {
    content: null,
    reasoning: null,
    toolCalls: [{
      id,
      name,
      args,
      raw: { id, type: 'function', function: { name, arguments: JSON.stringify(args) } },
    }],
  }
}

function textResult(content: string): ChatResult {
  return { content, reasoning: null, toolCalls: [] }
}

function sceneOptionsFor(blueprint: CaseBlueprint): Array<Record<string, string>> {
  return [
    {
      caseName: blueprint.caseName,
      sceneName: blueprint.premise.sceneName,
      sceneDesc: blueprint.premise.sceneDesc,
      genreHint: blueprint.caseType,
      playerHook: '你是受托来现场清点记录的人。',
    },
    { caseName: '雨夜的末班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '悬疑', playerHook: '你是负责清点失物的夜班站务员。' },
    { caseName: '半块橡皮', sceneName: '放学后的教室', sceneDesc: '值日生发现黑板上多了一行没人承认的字。', genreHint: '日常', playerHook: '你是留下来补值日的学生。' },
  ]
}

function installMock(spec: MockSpec): MockHandle {
  const calls: MockCall[] = []
  const counts: Record<string, number> = {}
  const turnCalls: number[] = []
  const syncCalls: number[] = []
  const accuseCalls: number[] = []
  const reboundCalls: number[] = []
  const epilogueCalls: number[] = []

  const transport: ChatTransport = async (_messages, _tools, opts) => {
    const stage = String(opts.stage ?? '')
    counts[stage] = (counts[stage] ?? 0) + 1
    const call: MockCall = { stage, promptId: opts.promptId, turnId: opts.turnId, turn: opts.turn }
    calls.push(call)

    switch (stage) {
      case 'scene_generate':
        return toolResult('set_scene_options', {
          intro: '三份卷宗在灯下摊开，等你翻开其中一份。',
          options: spec.sceneOptions ?? sceneOptionsFor(spec.blueprint),
        })
      case 'truth_generate':
        return toolResult('save_case_outline', JSON.parse(JSON.stringify(spec.blueprint)) as Record<string, unknown>)
      case 'truth_review':
        return textResult('审查结论:PASS\n修改意见:')
      case 'opening':
        return toolResult('start_game', spec.opening)
      case 'turn': {
        if (!spec.turn) throw new Error('mock 未提供 turn 响应')
        const index = turnCalls.length
        turnCalls.push(index)
        return spec.turn(index, call)
      }
      case 'state_sync': {
        if (!spec.stateSync) throw new Error('mock 未提供 state_sync 响应')
        const index = syncCalls.length
        syncCalls.push(index)
        return spec.stateSync(index, call)
      }
      case 'accuse': {
        if (!spec.accuse) throw new Error('mock 未提供 accuse 响应')
        const index = accuseCalls.length
        accuseCalls.push(index)
        return spec.accuse(index, call)
      }
      case 'accusation_rebound': {
        if (!spec.rebound) throw new Error('mock 未提供 accusation_rebound 响应')
        const index = reboundCalls.length
        reboundCalls.push(index)
        return spec.rebound(index, call)
      }
      case 'epilogue': {
        if (!spec.epilogue) throw new Error('mock 未提供 epilogue 响应')
        const index = epilogueCalls.length
        epilogueCalls.push(index)
        return spec.epilogue(index, call)
      }
      default:
        throw new Error('mock 收到未预期阶段：' + stage)
    }
  }

  __setChatTransportForTest(transport)
  return { calls, counts }
}

function freshSession(): GameSession {
  const session = newGameSession()
  session.store = createCaseStore({ storage: null, autoLoad: false })
  return session
}

async function boot(spec: MockSpec, difficulty: Difficulty = '标准'): Promise<{ session: GameSession; mock: MockHandle }> {
  const mock = installMock(spec)
  const session = freshSession()
  await requestSceneOptions(session)
  chooseScene(session, 0)
  await chooseDifficulty(session, difficulty)
  return { session, mock }
}

function checkNoLegacy(label: string, state: GameState, view: unknown): void {
  check(label + ' state 无 ap 字段', !Object.prototype.hasOwnProperty.call(state, 'ap'))
  check(label + ' state 无 maxAp 字段', !Object.prototype.hasOwnProperty.call(state, 'maxAp'))
  check(label + ' state 无 final-call 字段', !Object.prototype.hasOwnProperty.call(state, 'final-call'))
  const viewText = JSON.stringify(view)
  check(label + ' PlayerView 无 AP/final-call 数据', !viewText.includes('"ap"') && !viewText.includes('"maxAp"') && !viewText.includes('final-call'))
  check(label + ' options 是纯文本', state.options.every((item) => typeof item === 'string'))
  check(label + ' phase 在 V4 五阶段内', ['lobby', 'scene-select', 'difficulty-select', 'playing', 'ended'].includes(state.phase))
}

// ---------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------

function dailyZeroNpcBlueprint(): CaseBlueprint {
  return {
    caseId: 'fx-daily-zero-npc',
    caseType: 'daily',
    caseName: '午后的陶罐',
    scale: 'micro',
    uiTerminology: defaultUiTerminology('daily'),
    premise: {
      sceneName: '社区展厅',
      sceneDesc: '周三下午，社区展厅里一只陶罐突然从展台跌落，碎在参观者脚边。',
      openingHook: '展台前没有风，也没有人靠近，陶罐为什么会掉下来？',
      initialLocationId: 'loc-exhibit',
      protagonist: {
        role: '社区展厅的临时值班志愿者',
        connection: '展品由你所在的社区小组负责登记与看管',
        stake: '碎掉的是你昨天刚登记过的展品，你要弄清责任在哪',
        access: '你可以查看展柜、仓库记录与维护日志',
        limits: '你不懂展柜结构，也不知道最近谁来检修过',
      },
    },
    worldTruth: {
      summary: '陶罐不是被人打碎的：展柜支架老化，仓库温湿度变化让底座开裂，最终在展厅跌落。',
      coreMechanism: '展柜支架老化与温湿度变化共同导致底座开裂。',
      motiveOrRootCause: '长期缺乏维护的自然老化，不是人为破坏。',
      timeline: [
        { time: '周三上午', event: '仓库湿度骤升，陶罐底座出现细裂', actors: [] },
        { time: '周三下午', event: '展厅展柜支架松动，陶罐跌落', actors: [] },
      ],
    },
    locations: [
      { id: 'loc-exhibit', name: '社区展厅', publicDesc: '白墙、玻璃展柜和一地陶片。', hiddenDetails: '展柜支架有旧裂纹。', connectedIds: ['loc-storage'] },
      { id: 'loc-storage', name: '社区仓库', publicDesc: '堆着清洁车和旧展具的仓库。', hiddenDetails: '温湿度记录本压在清洁车下。', connectedIds: ['loc-exhibit'] },
    ],
    npcs: [],
    keyEvidence: [
      {
        id: 'ev-1', title: '陶罐底座的旧裂纹', category: '物证',
        evidence: '陶罐底座内侧有一圈干涸的旧裂纹，裂纹边缘没有新鲜碰撞痕。',
        pointsTo: '陶罐在跌落前底座已经开裂，不是被人砸碎。', isRedHerring: false,
        accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-exhibit', conditionText: '检查陶罐碎片与展柜底座', requiredLocationId: 'loc-exhibit' }],
      },
      {
        id: 'ev-2', title: '清洁车下的温湿度记录', category: '记录',
        evidence: '仓库记录显示周三上午湿度骤升，展柜维护日志写着支架松动待修。',
        pointsTo: '环境变化与支架老化共同造成跌落。', isRedHerring: false,
        accessPaths: [{ id: 'ap-2', sourceType: 'location', sourceId: 'loc-storage', conditionText: '查看清洁车下的温湿度记录与维护日志', requiredLocationId: 'loc-storage' }],
      },
    ],
    riskRules: {
      maxRisk: 3,
      protectedActions: ['常规探索', '移动', '查看展品', '核对记录'],
      triggers: ['破坏关键物证'],
    },
    verdictSpec: {
      target: '展柜支架老化与温湿度变化',
      coreConclusion: '陶罐因支架老化与温湿度变化自然跌落，不是人为打碎。',
      validProofPaths: [{ description: '旧裂纹 + 温湿度记录证明自然跌落', requiredEvidenceIds: ['ev-1', 'ev-2'] }],
      minEvidenceFloor: 2,
    },
    tropeFingerprint: { settingTag: '社区展厅', mechanismTag: '支架老化', twistTag: '自然跌落' },
  }
}

function singleNpcBlueprint(maxRisk = 5): CaseBlueprint {
  return {
    caseId: 'fx-single-npc',
    caseType: 'mystery',
    caseName: '雨夜旧书店',
    scale: 'standard',
    uiTerminology: defaultUiTerminology('mystery'),
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜，一本旧书里夹着一张陌生人的车票。',
      openingHook: '这张车票为什么会被夹在书里？',
      initialLocationId: 'loc-1',
      protagonist: {
        role: '受托整理旧书的临时店员',
        connection: '店主是介绍你来做临时工的老邻居',
        stake: '你想弄清这张车票为什么会被夹进店里要卖的书',
        access: '店主允许你整理柜台与借书登记',
        limits: '你不知道最近一周谁值过夜班',
      },
    },
    worldTruth: {
      summary: '店主老周把借书登记写错了一行，车票是常客当天落下的。',
      coreMechanism: '借书登记错行导致书与车票被误认。',
      motiveOrRootCause: '一场粗心造成的误会。',
      timeline: [{ time: '傍晚', event: '常客借书，老周写错登记', actors: ['npc-1'] }],
    },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{
      id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1',
      personality: { traits: ['谨慎', '自尊心强', '护短'], speechStyle: '慢吞吞，爱反问', valuesAndFears: '看重书店名声，怕被当成骗子' },
      secret: '登记写错行，他怕被追究。',
      knowledgeScope: '知道借书登记与常客，不知道车票主人后来的行踪。',
      initialAttitude: 'guarded',
      pressureRule: { calm: '敷衍几句', pressed: '反复搓手', exposed: '沉默后承认', wronglyAccused: '涨红脸赶人' },
      relationships: [],
      antagonistSpec: { logic: '保护书店', breakingPoint: '登记错行被当面指出', escapeCondition: '被当众羞辱' },
    }],
    keyEvidence: [
      {
        id: 'ev-1', title: '借书登记上的错行', category: '记录',
        evidence: '登记表第七行与第八行写反了，墨迹还新。',
        pointsTo: '书被常客借走，车票是当日落下的。', isRedHerring: false,
        accessPaths: [{ id: 'ap-1', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周出示车票并追问借书登记', requiredNpcId: 'npc-1' }],
      },
      {
        id: 'ev-2', title: '后巷收据的日期', category: '物证',
        evidence: '撕碎的收据日期与借书日期相同。',
        pointsTo: '车票与书同一天离开书店。', isRedHerring: false,
        accessPaths: [{ id: 'ap-2', sourceType: 'location', sourceId: 'loc-2', conditionText: '在后巷检查垃圾桶里的收据', requiredLocationId: 'loc-2' }],
      },
    ],
    riskRules: {
      maxRisk,
      protectedActions: ['常规探索', '移动', '基于已发现证据的质疑'],
      triggers: ['无据污蔑', '暴力威胁', '破坏现场'],
    },
    verdictSpec: {
      target: '借书登记错行',
      coreConclusion: '老周把登记写错行，常客误拿，车票是当天落下的。',
      validProofPaths: [{ description: '登记错行 + 后巷收据证明时间线', requiredEvidenceIds: ['ev-1', 'ev-2'] }],
      minEvidenceFloor: 2,
    },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

function openingFor(blueprint: CaseBlueprint): Record<string, unknown> {
  return {
    body: blueprint.caseType === 'daily'
      ? '你推开展厅的玻璃门，午后光线落在展台上。陶罐的碎片散在脚边，展柜支架轻轻晃了一下，空气里有股潮味。'
      : '你推开门，雨水味和旧纸味一起涌上来。老周站在柜台后，手指压着一张借书登记，眼神躲开你的视线。',
    options: ['检查现场', '询问在场的人', '查看附近的记录'],
    unlockedEvidenceIds: [],
    notes: [{ category: '环境', text: '现场有一处不太起眼的潮湿痕迹。' }],
    suspicions: ['这里刚才发生了什么？'],
    sceneLocationId: blueprint.premise.initialLocationId,
  }
}

function turnArgs(body: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    body,
    options: ['继续调查', '换个角度检查'],
    unlockedEvidenceIds: [],
    notes: [],
    suspicions: [],
    npcDeltas: [],
    riskDelta: { delta: 0, reason: '' },
    ...extra,
  }
}

function defaultEpilogue(): ChatResult {
  return textResult('后日谈：雨停之后，展厅重新安静下来。你把最后一块陶片放回托盘，心里仍留着那一点没有说出口的余韵。')
}

function defaultWinVerdict(): ChatResult {
  return toolResult('submit_verdict', {
    targetText: '展柜支架老化与温湿度变化',
    conclusionText: '陶罐因支架老化与温湿度变化自然跌落。',
    citedEvidenceIds: ['ev-1', 'ev-2'],
    unmappedQuotes: [],
    verdict: 'win',
    reason: '旧裂纹与温湿度记录相互印证。',
    missingEvidenceIds: [],
  })
}

// ---------------------------------------------------------------------
// 1. 0 NPC daily：生成/开局/行动/终局 win
// ---------------------------------------------------------------------

async function testDailyZeroNpc(): Promise<void> {
  console.log('\n=== 1. 0 NPC daily 全链路 ===')
  const blueprint = dailyZeroNpcBlueprint()
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => index === 0
      ? toolResult('submit_turn', turnArgs(
        '你蹲下检查陶罐碎片，发现底座内侧有一圈干涸的旧裂纹，边缘没有新鲜碰撞痕。',
        { unlockedEvidenceIds: ['ev-1'] },
      ))
      : toolResult('submit_turn', turnArgs(
        '你走进社区仓库，在清洁车下翻出温湿度记录本，周三上午的湿度曲线高得反常。',
        { unlockedEvidenceIds: ['ev-2'], sceneLocationId: 'loc-storage' },
      )),
    accuse: () => defaultWinVerdict(),
    epilogue: () => defaultEpilogue(),
  })

  checkEqual('daily 蓝图 caseType', session.blueprint?.caseType, 'daily')
  checkEqual('daily 蓝图 npcs 为空', session.blueprint?.npcs.length, 0)
  check('daily 蓝图 UI 术语自适应', JSON.stringify(session.blueprint?.uiTerminology) === JSON.stringify(defaultUiTerminology('daily')))
  check('daily 蓝图无社交触发器', (session.blueprint?.riskRules.triggers ?? []).every((item) => !/无据|污蔑|社交|威胁|态度|指控/.test(item)))
  check('daily 开局 phase=playing', session.state.phase === 'playing')
  checkEqual('daily 开局 npcStates 为空', Object.keys(session.state.npcStates).length, 0)
  check('daily PlayerView 无人物', playerView(session)?.npcs.length === 0)

  const turn1 = await act(session, '检查陶罐碎片和展柜底座')
  checkEqual('daily 第 1 回合后 turnCount', turn1.turnCount, 1)
  check('daily 第 1 回合发现 ev-1', Boolean(turn1.discoveredEvidence['ev-1']))
  checkEqual('daily 第 1 回合 risk 仍为 0', turn1.risk, 0)

  const turn2 = await act(session, '去仓库查看温湿度记录')
  checkEqual('daily 第 2 回合后 turnCount', turn2.turnCount, 2)
  check('daily 第 2 回合发现 ev-2', Boolean(turn2.discoveredEvidence['ev-2']))
  check('daily 第 2 回合后仍无人物', playerView(session)?.npcs.length === 0)

  const pending = await prepareVerdict(session, '陶罐不是被人打碎的，是支架老化和温湿度变化导致的。', ['ev-1', 'ev-2'])
  check('daily 裁决前仍 playing', session.state.phase === 'playing')
  checkEqual('daily pending 引用两条证据', pending.citedEvidenceIds.length, 2)
  await confirmVerdict(session)
  check('daily 终局 phase=ended', session.state.phase === 'ended')
  checkEqual('daily 终局 outcome=win', session.state.ending?.outcome, 'win')
  check('daily 后日谈非空', (session.state.ending?.epilogueText ?? '').length > 20)
  check('daily 终局选项清空', session.state.options.length === 0)
  check('daily 结局数据不含凶手字样', !JSON.stringify({ options: session.state.options, title: session.state.ending?.title, summary: session.state.ending?.summary }).includes('凶手'))
  checkEqual('daily 调用 plan：opening=1', mock.counts.opening, 1)
  checkEqual('daily 调用 plan：turn=2', mock.counts.turn, 2)
  checkEqual('daily 调用 plan：accuse=1', mock.counts.accuse, 1)
  checkEqual('daily 调用 plan：epilogue=1', mock.counts.epilogue, 1)
  checkNoLegacy('daily', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 2. social_fail
// ---------------------------------------------------------------------

async function testSocialFail(): Promise<void> {
  console.log('\n=== 2. 连续鲁莽 social_fail ===')
  const blueprint = singleNpcBlueprint(2)
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => toolResult('submit_turn', turnArgs(
      index === 0
        ? '你揪住老周的衣领，威胁他再不说就砸了书店。'
        : '你把柜台上的登记本摔在地上，逼近老周，逼他立刻跪下承认。',
      {
        options: ['继续逼问', '停手'],
        npcDeltas: [{ npcId: 'npc-1', attitude: index === 0 ? 'hostile' : 'fled', reason: '被暴力威胁' }],
        riskDelta: { delta: 1, reason: index === 0 ? '暴力威胁' : '破坏现场并威胁' },
      },
    )),
    epilogue: () => textResult('后日谈：你被请出了旧书店。门在身后合上，雨水把台阶冲得发亮，老周没有再回头。'),
  }, '困难')

  const first = await act(session, '我揪住老周威胁他')
  checkEqual('social 第 1 回合 risk', first.risk, 1)
  check('social 第 1 回合仍 playing', first.phase === 'playing')
  checkEqual('social 第 1 回合 NPC 变 hostile', first.npcStates['npc-1']?.attitude, 'hostile')
  const second = await act(session, '我砸碎登记本继续威胁')
  checkEqual('social 第 2 回合 risk 触顶', second.risk, 2)
  checkEqual('social 结局 outcome=social_fail', second.ending?.outcome, 'social_fail')
  checkEqual('social 结局 phase=ended', second.phase, 'ended')
  check('social 后日谈有内容', (second.ending?.epilogueText ?? '').length > 20, String(second.ending?.epilogueText?.length))
  check('social 结局后选项为空', second.options.length === 0)
  check('social 结局 lastRiskReason 非空', Boolean(second.lastRiskReason))
  const branch = session.store.getBranch(session.caseInstanceId!, session.branchId!)
  checkEqual('social 分支状态落库', branch.status, 'social_fail')
  check('social transcript 含后日谈', session.transcript.some((entry) => entry.stepType === 'epilogue'))

  let blocked = false
  try {
    await act(session, '继续威胁')
  } catch (error) {
    blocked = /不能行动|playing/.test(error instanceof Error ? error.message : String(error))
  }
  check('social 结束后禁止继续行动', blocked)
  checkEqual('social 被拒绝后不再调用 turn', mock.counts.turn, 2)
  checkNoLegacy('social', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 3. 单 NPC hostile/fled：游戏不结束，仍可行动，转物证
// ---------------------------------------------------------------------

async function testSingleNpcHostileFled(): Promise<void> {
  console.log('\n=== 3. 单 NPC hostile/fled ===')
  const blueprint = singleNpcBlueprint(5)
  const { session } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => {
      if (index === 0) {
        return toolResult('submit_turn', turnArgs(
          '你把车票拍在柜台上，指责老周在借书登记上做了手脚。老周脸色沉下来，退到柜台后面。',
          { npcDeltas: [{ npcId: 'npc-1', attitude: 'hostile', reason: '被当面指责' }] },
        ))
      }
      if (index === 1) {
        return toolResult('submit_turn', turnArgs(
          '你继续逼问，老周抓起外套，从后门离开了书店。',
          { options: ['检查后巷', '查看柜台'], npcDeltas: [{ npcId: 'npc-1', attitude: 'fled', reason: '被持续逼问后离开' }] },
        ))
      }
      return toolResult('submit_turn', turnArgs(
        '你走到后巷，在垃圾桶里找到几张撕碎的收据，日期与借书日期相同。',
        { unlockedEvidenceIds: ['ev-2'], sceneLocationId: 'loc-2' },
      ))
    },
  })

  const first = await act(session, '我当面指责老周')
  checkEqual('单 NPC 第 1 回合 attitude=hostile', first.npcStates['npc-1']?.attitude, 'hostile')
  checkEqual('单 NPC 第 1 回合仍 playing', first.phase, 'playing')
  const second = await act(session, '我继续逼问老周')
  checkEqual('单 NPC 第 2 回合 attitude=fled', second.npcStates['npc-1']?.attitude, 'fled')
  checkEqual('单 NPC 翻脸后游戏不结束', second.phase, 'playing')
  check('单 NPC 翻脸后仍有选项', second.options.length > 0)
  checkEqual('单 NPC 翻脸后 PlayerView attitude=fled', playerView(session)?.npcs[0]?.attitude, 'fled')
  check('单 NPC 翻脸后仍可行动', session.state.turnCount === 2)
  const third = await act(session, '我去后巷检查垃圾桶')
  checkEqual('单 NPC 转物证后 turnCount', third.turnCount, 3)
  check('单 NPC 转物证解锁 ev-2', Boolean(third.discoveredEvidence['ev-2']))
  checkEqual('单 NPC 转物证后仍 playing', third.phase, 'playing')
  check('单 NPC 蓝图仍保留人物定义', session.blueprint?.npcs.length === 1)
  checkNoLegacy('单 NPC', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 4. 分支：3 回合后从第 2 回合 checkpoint fork
// ---------------------------------------------------------------------

async function testBranchIsolation(): Promise<void> {
  console.log('\n=== 4. 分支隔离 ===')
  const blueprint = singleNpcBlueprint(5)
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => toolResult('submit_turn', turnArgs(
      index < 3
        ? '你检查书店里的第 ' + (index + 1) + ' 处细节，把看到的记在心里。'
        : '你在分支里调查另一条线，书页间掉出一张旧收据。',
      { options: ['继续调查', '回到柜台'] },
    )),
  })

  await act(session, '检查柜台')
  await act(session, '检查书架')
  await act(session, '检查后门')
  checkEqual('分支前父分支 turnCount', session.state.turnCount, 3)
  checkEqual('分支前父分支 transcript 长度', session.transcript.length, 4)
  checkEqual('分支前父分支 checkpoint 数量', session.checkpoints.length, 4)
  const checkpoint2 = session.checkpoints.find((item) => item.stepType === 'action' && item.turnNumber === 2)
  check('找到第 2 回合 checkpoint', Boolean(checkpoint2))
  if (!checkpoint2) return

  const parentState = JSON.stringify(session.state)
  const parentTranscript = JSON.stringify(session.transcript)
  const parentCheckpointCount = session.checkpoints.length
  const parentBranchId = session.branchId!
  const caseInstanceId = session.caseInstanceId!
  const parentLastText = session.state.lastText

  const branched = branchFromCheckpoint(session, checkpoint2.turnId, 'B-第二回合分支')
  check('fork 返回新 session', branched !== session)
  check('fork 新 branchId', branched.branchId !== parentBranchId)
  checkEqual('fork 共享 caseInstanceId', branched.caseInstanceId, caseInstanceId)
  checkEqual('fork 状态回到第 2 回合', branched.state.turnCount, 2)
  checkEqual('fork transcript 截到第 2 回合', branched.transcript.length, 3)
  checkEqual('fork 继承到分叉点的全部快照', branched.checkpoints.length, 3)
  check('fork 共享同一份 blueprint 引用', branched.blueprint === session.blueprint)

  await act(branched, '分支调查一')
  await act(branched, '分支调查二')
  checkEqual('子分支推进到 turnCount=4', branched.state.turnCount, 4)
  checkEqual('子分支 transcript=5', branched.transcript.length, 5)
  checkEqual('父分支状态快照不变', JSON.stringify(session.state), parentState)
  checkEqual('父分支正文不变', JSON.stringify(session.transcript), parentTranscript)
  checkEqual('父分支 checkpoint 数量不变', session.checkpoints.length, parentCheckpointCount)
  checkEqual('父分支 lastText 不变', session.state.lastText, parentLastText)

  const instance = session.store.getCase(caseInstanceId)!
  checkEqual('CaseInstance 只有两个分支', Object.keys(instance.branches).length, 2)
  check('CaseInstance 只保留一份 blueprint 引用', instance.blueprint === session.blueprint)
  const parentBranch = session.store.getBranch(caseInstanceId, parentBranchId)
  checkEqual('父分支落库 transcript 不变', parentBranch.transcript.length, 4)
  checkEqual('父分支落库 checkpoint 不变', parentBranch.checkpoints.length, 4)
  const childBranch = session.store.getBranch(caseInstanceId, branched.branchId!)
  checkEqual('子分支 parentBranchId', childBranch.parentBranchId, parentBranchId)
  checkEqual('子分支 forkFromTurnId', childBranch.forkFromTurnId, checkpoint2.turnId)
  checkEqual('子分支落库 transcript=5', childBranch.transcript.length, 5)
  checkEqual('turn 调用覆盖父 3 + 子 2', mock.counts.turn, 5)
  checkNoLegacy('分支父', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 5. State-Sync：漏调 submit_turn / 漏填 unlockedEvidenceIds
// ---------------------------------------------------------------------

async function testStateSync(): Promise<void> {
  console.log('\n=== 5a. State-Sync：漏调 submit_turn ===')
  const blueprint = singleNpcBlueprint(5)
  const noToolBody = '你翻开借书登记，很快发现了「借书登记上的错行」：第七行与第八行写反了，墨迹还新。'
  const { session: noToolSession, mock: noToolMock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: () => textResult(noToolBody),
    stateSync: () => textResult(JSON.stringify({ unlockedEvidenceIds: ['ev-1'], options: ['继续检查登记', '询问老周'] })),
  })
  const syncInfo: Array<{ issues: string[]; used: boolean }> = []
  const noToolState = await act(noToolSession, '检查借书登记', { onStateSync: (info) => syncInfo.push(info) })
  checkEqual('漏调 submit_turn 后 turnCount=1', noToolState.turnCount, 1)
  check('漏调 submit_turn 后证据被补登', Boolean(noToolState.discoveredEvidence['ev-1']))
  check('漏调 submit_turn 后正文不丢', noToolState.lastText === noToolBody)
  check('漏调 submit_turn 后 transcript 正文一致', noToolSession.transcript[noToolSession.transcript.length - 1]?.narratorBody === noToolBody)
  check('漏调 submit_turn 后选项存在', noToolState.options.length > 0)
  checkEqual('漏调 submit_turn 只触发一次 state_sync', noToolMock.counts.state_sync, 1)
  checkEqual('漏调 submit_turn 只调用一次 turn', noToolMock.counts.turn, 1)
  check('State-Sync 回调记录 issues', syncInfo.length === 1 && syncInfo[0].used && syncInfo[0].issues.some((issue) => issue.includes('missing_submit_turn')))
  check('漏调 submit_turn 后 risk=0', noToolState.risk === 0)

  console.log('\n=== 5b. State-Sync：漏填 unlockedEvidenceIds ===')
  const missingIdBody = '你比对后确认了「借书登记上的错行」，又把车票日期和登记日期放在一起看。'
  const { session: missingSession, mock: missingMock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: () => toolResult('submit_turn', turnArgs(missingIdBody, { unlockedEvidenceIds: [] })),
    stateSync: () => textResult(JSON.stringify({ unlockedEvidenceIds: ['ev-1'], options: ['把登记推到老周面前'] })),
  })
  const missingState = await act(missingSession, '把登记和车票放在一起核对')
  check('漏填 ID 后证据被补登', Boolean(missingState.discoveredEvidence['ev-1']))
  check('漏填 ID 后正文不丢', missingState.lastText === missingIdBody)
  check('漏填 ID 后选项存在', missingState.options.length > 0)
  checkEqual('漏填 ID 只触发一次 state_sync', missingMock.counts.state_sync, 1)
  checkEqual('漏填 ID 只调用一次 turn', missingMock.counts.turn, 1)
  check('漏填 ID 提交仍成功 turnCount=1', missingState.turnCount === 1)
  check('漏填 ID 后 transcript 正文一致', missingSession.transcript[missingSession.transcript.length - 1]?.narratorBody === missingIdBody)
  checkNoLegacy('State-Sync', missingState, playerView(missingSession))

  console.log('\n=== 5c. State-Sync 失败：标题命中也不自动解锁 ===')
  const fallbackBody = '你翻开借书登记，看到「借书登记上的错行」：第七行与第八行写反了。'
  const { session: fallbackSession, mock: fallbackMock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: () => textResult(fallbackBody),
    stateSync: () => { throw new Error('simulated state_sync failure') },
  })
  const fallbackWarnings: string[] = []
  const fallbackValidations: ValidationReport[] = []
  const fallbackState = await act(fallbackSession, '检查借书登记', {
    onWarning: (message) => fallbackWarnings.push(message),
    onValidation: (report) => fallbackValidations.push(report),
  })
  check('State-Sync 失败仍能提交正文', fallbackState.lastText === fallbackBody)
  check('State-Sync 失败不按标题自动解锁证据', !fallbackState.discoveredEvidence['ev-1'])
  check('State-Sync 失败给中性兜底选项', fallbackState.options.length === 3 && fallbackState.options[0] === '继续观察四周')
  checkEqual('State-Sync 失败仍只尝试一次补丁', fallbackMock.counts.state_sync, 1)
  check('State-Sync 失败产生可读降级提示', fallbackWarnings.some((message) => message.includes('状态补全失败')))
  check('State-Sync 失败产生失败校验记录', fallbackValidations.some((report) => report.stage === 'state_sync' && !report.ok))

  console.log('\n=== 5d. State-Sync 补 sceneLocationId ===')
  const moveBody = '你穿过侧门，沿着湿漉漉的墙根走进后巷，雨声一下子变得很近。'
  const { session: moveSession, mock: moveMock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: () => textResult(moveBody),
    stateSync: () => textResult(JSON.stringify({ sceneLocationId: 'loc-2', options: ['检查垃圾桶里的收据', '回书店'] })),
  })
  const moved = await act(moveSession, '我去后巷看看')
  checkEqual('State-Sync 补移动后 currentLocationId', moved.currentLocationId, 'loc-2')
  checkEqual('State-Sync 补移动后正文保留', moved.lastText, moveBody)
  check('State-Sync 补移动后选项生效', moved.options[0] === '检查垃圾桶里的收据')
  checkEqual('State-Sync 补移动只调用一次', moveMock.counts.state_sync, 1)

  console.log('\n=== 5e. State-Sync：主模型填了一半证据 ===')
  const partialBlueprint = singleNpcBlueprint(5)
  // 让 ev-2 也能在当前地点拿到，验证「已有 ev-1 + 补丁 ev-2」的并集。
  partialBlueprint.keyEvidence[1].accessPaths = [{
    id: 'ap-2b',
    sourceType: 'location',
    sourceId: 'loc-1',
    conditionText: '在柜台边核对收据日期',
    requiredLocationId: 'loc-1',
  }]
  const partialBody = '你核对「借书登记上的错行」，又注意到「后巷收据的日期」。'
  const { session: partialSession, mock: partialMock } = await boot({
    blueprint: partialBlueprint,
    opening: openingFor(partialBlueprint),
    turn: () => toolResult('submit_turn', turnArgs(partialBody, { unlockedEvidenceIds: ['ev-1'] })),
    stateSync: () => textResult(JSON.stringify({ unlockedEvidenceIds: ['ev-2'] })),
  })
  const partialState = await act(partialSession, '把登记和收据放在一起核对')
  check('部分漏填：主模型已填证据保留', Boolean(partialState.discoveredEvidence['ev-1']))
  check('部分漏填：补丁证据并入而不是丢弃', Boolean(partialState.discoveredEvidence['ev-2']))
  checkEqual('部分漏填只触发一次 state_sync', partialMock.counts.state_sync, 1)

  console.log('\n=== 5f. State-Sync 的 riskDelta.reason 不得把未解锁真相带进玩家视图 ===')
  const sentinel = 'UNLOCKED_TRUTH_SENTINEL'
  const dangerBody = '你一把掀翻木桌，砸碎了柜台玻璃，揪住老周的衣领逼问他说出全部真相。'
  const { session: leakSession, mock: leakMock } = await boot({
    blueprint: singleNpcBlueprint(5),
    opening: openingFor(blueprint),
    turn: () => textResult(dangerBody),
    stateSync: () => textResult(JSON.stringify({ riskDelta: { delta: 1, reason: sentinel + '：老周把借书登记写错行' } })),
  })
  const leakState = await act(leakSession, '我掀翻木桌，砸碎玻璃逼问老周')
  const leakView = playerView(leakSession)
  checkEqual('风险理由来自 State-Sync 时 Risk 仍正常 +1', leakState.risk, 1)
  check('State-Sync 原文不进 PlayerView.lastRiskReason', !(leakView?.lastRiskReason ?? '').includes(sentinel))
  check('State-Sync 原文不进 state 快照', !JSON.stringify(leakState).includes(sentinel))
  check('玩家可见的是中性风险理由', leakView?.lastRiskReason === STATE_SYNC_RISK_REASON)
  checkEqual('补 risk 的用例只触发一次 state_sync', leakMock.counts.state_sync, 1)

  console.log('\n=== 5g. 主模型漏填 sceneLocationId：玩家明确去相邻地点时触发 State-Sync ===')
  const gapBody = '你走进后巷，雨声一下子变得很近，垃圾桶旁散落着撕碎的收据。'
  const { session: gapSession, mock: gapMock } = await boot({
    blueprint: singleNpcBlueprint(5),
    opening: openingFor(blueprint),
    turn: () => toolResult('submit_turn', turnArgs(gapBody)),
    stateSync: () => textResult(JSON.stringify({ sceneLocationId: 'loc-2' })),
  })
  const gapMoved = await act(gapSession, '我去后巷看看')
  checkEqual('漏填地点时补丁把玩家移到相邻地点', gapMoved.currentLocationId, 'loc-2')
  checkEqual('漏填地点时触发一次 state_sync', gapMock.counts.state_sync, 1)
  checkEqual('漏填地点时正文仍保留', gapMoved.lastText, gapBody)
}

// ---------------------------------------------------------------------
// 6. 防盲猜：0 证据直接 prepare/confirm 终局
// ---------------------------------------------------------------------

async function testBlindGuessBlocked(): Promise<void> {
  console.log('\n=== 6. 防盲猜硬边界 ===')
  const blueprint = singleNpcBlueprint(5)
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    accuse: () => toolResult('submit_verdict', {
      targetText: '老周',
      conclusionText: '老周就是凶手。',
      citedEvidenceIds: [],
      unmappedQuotes: ['老周就是凶手'],
      verdict: 'win',
      reason: 'AI 误判为成立。',
      missingEvidenceIds: [],
    }),
    epilogue: () => defaultEpilogue(),
  })

  checkEqual('盲猜前无发现证据', Object.keys(session.state.discoveredEvidence).length, 0)
  const pending = await prepareVerdict(session, '老周就是凶手。', [])
  checkEqual('盲猜 pending verdict 来自 AI', pending.verdict, 'win')
  checkEqual('盲猜 prepare 后仍 playing', session.state.phase, 'playing')
  check('盲猜 prepare 后 ending 仍为空', session.state.ending === null)
  await confirmVerdict(session)
  checkEqual('盲猜 confirm 后 phase=ended', session.state.phase, 'ended')
  checkEqual('盲猜 confirm 被硬拦为 lose_insufficient', session.state.ending?.outcome, 'lose_insufficient')
  check('盲猜后日谈非空', (session.state.ending?.epilogueText ?? '').length > 20)
  check('盲猜 pending 已清除', session.pendingVerdict === null)
  checkEqual('盲猜仍只调用一次 accuse', mock.counts.accuse, 1)
  checkEqual('盲猜调用一次 epilogue', mock.counts.epilogue, 1)
  checkEqual('盲猜未产生行动回合', mock.counts.turn ?? 0, 0)
  checkNoLegacy('盲猜', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 7. 后日谈失败：不阻塞结算，但必须给玩家降级提示
// ---------------------------------------------------------------------

async function testEpilogueFallback(): Promise<void> {
  console.log('\n=== 7. 后日谈失败兜底 ===')
  const blueprint = singleNpcBlueprint(5)
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    accuse: () => toolResult('submit_verdict', {
      targetText: '老周',
      conclusionText: '登记写错行导致常客误拿。',
      citedEvidenceIds: [],
      unmappedQuotes: [],
      verdict: 'win',
      reason: '证据不足，按硬边界降级。',
      missingEvidenceIds: [],
    }),
    epilogue: (index) => {
      if (index === 0) throw new Error('simulated epilogue failure')
      return textResult('重新生成的后日谈：雨停之后，旧书店重新亮起了灯。')
    },
  })
  const warnings: string[] = []
  const epilogueValidations: ValidationReport[] = []
  await prepareVerdict(session, '老周把登记写错了。', [])
  let firstError = ''
  try {
    await confirmVerdict(session, {
      onWarning: (message) => warnings.push(message),
      onValidation: (report) => epilogueValidations.push(report),
    })
  } catch (error) {
    firstError = error instanceof Error ? error.message : String(error)
  }
  checkEqual('后日谈失败仍进入 ended', session.state.phase, 'ended')
  check('后日谈失败不自动写摘要', (session.state.ending?.epilogueText ?? '') === '')
  check('后日谈失败保留待确认状态，供玩家选择重试', session.pendingVerdict !== null)
  check('后日谈失败产生可读提示', warnings.some((message) => message.includes('后日谈生成失败')))
  check('后日谈失败错误可读', firstError.includes('simulated epilogue failure') || firstError.includes('后日谈'))
  check('后日谈失败产生失败校验记录', epilogueValidations.some((report) => report.stage === 'epilogue' && !report.ok))
  await regenerateEpilogue(session, { onValidation: (report) => epilogueValidations.push(report) })
  check('重试后日谈后写入正文', (session.state.ending?.epilogueText ?? '').includes('重新生成的后日谈'))
  check('重试后日谈产生通过校验记录', epilogueValidations.some((report) => report.stage === 'epilogue' && report.ok))
  check('重试成功后清除待确认状态', session.pendingVerdict === null)
  checkEqual('后日谈只调用两次模型', mock.counts.epilogue, 2)
}


// ---------------------------------------------------------------------
// 8. 指认失败回弹：0 NPC daily（自我复核，不造人、不补状态）
// ---------------------------------------------------------------------

async function testReboundDailyZeroNpc(): Promise<void> {
  console.log('\n=== 8. 0 NPC daily 回弹 ===')
  const blueprint = dailyZeroNpcBlueprint()
  const { session, mock } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => index === 0
      ? toolResult('submit_turn', turnArgs(
        '你蹲下检查陶罐碎片，发现底座内侧有一圈干涸的旧裂纹，边缘没有新鲜碰撞痕。',
        { unlockedEvidenceIds: ['ev-1'] },
      ))
      : toolResult('submit_turn', turnArgs(
        '你走进社区仓库，在清洁车下翻出温湿度记录本，周三上午的湿度曲线高得反常。',
        { unlockedEvidenceIds: ['ev-2'], sceneLocationId: 'loc-storage' },
      )),
    accuse: () => toolResult('submit_verdict', {
      targetText: '清洁工',
      conclusionText: '是清洁工打碎了陶罐。',
      citedEvidenceIds: ['ev-1', 'ev-2'],
      unmappedQuotes: [],
      verdict: 'lose',
      loseReasonType: 'wrong_target',
      reason: '真相不是人为破坏，而是支架老化与温湿度变化。',
      missingEvidenceIds: [],
    }),
    rebound: () => toolResult('submit_turn', {
      body: '你把结论说出口，仓库里安静了一瞬。你把温湿度记录重新摊开，数字对得上，可它们指向的不是清洁工。',
      options: ['回到展厅再看一眼底座', '把两条记录按时间排一遍'],
      consequenceType: 'reaction',
      riskDelta: { delta: 1, reason: '把自然老化说成人為破坏，自己也开始不踏实' },
      npcDeltas: [],
      // 可选字段的小越界：必须被确定性裁剪并记过程校验，不能把已经写完的回弹整条拒收。
      links: [{ fromId: 'ev-1', toId: 'ev-1', relation: '支持' }],
      sceneImage: '图'.repeat(201),
    }),
  })
  await act(session, '检查陶罐碎片和展柜底座')
  await act(session, '去仓库查看温湿度记录')
  const syncBefore = mock.counts.state_sync ?? 0
  const epilogueBefore = mock.counts.epilogue ?? 0
  const riskBefore = session.state.risk
  await prepareVerdict(session, '是清洁工打碎了陶罐。', ['ev-1', 'ev-2'])
  await confirmVerdict(session)

  checkEqual('daily 回弹后 phase', session.state.phase, 'playing')
  check('daily 回弹后没有结局', session.state.ending === null)
  checkEqual('daily 回弹 Risk 按 AI 增量', session.state.risk, riskBefore + 1)
  checkEqual('daily 回弹失败次数', session.state.failedAccusationCount, 1)
  check('daily 回弹仍然 0 NPC', Object.keys(session.state.npcStates).length === 0)
  check('daily 回弹不凭空造人', playerView(session)?.npcs.length === 0)
  check('daily 回弹选项非空', session.state.options.length > 0)
  checkEqual('daily 回弹不调用后日谈', mock.counts.epilogue ?? 0, epilogueBefore)
  checkEqual('daily 回弹不触发 State-Sync', mock.counts.state_sync ?? 0, syncBefore)
  checkEqual('daily 只调用一次回弹', mock.counts.accusation_rebound, 1)
  check('daily 回弹写 transcript', session.transcript.some((entry) => entry.stepType === 'failed_accusation'))
  check('daily 回弹写 checkpoint', session.checkpoints.some((cp) => cp.stepType === 'failed_accusation'))
  check('daily 回弹正文进入 lastText', session.state.lastText.includes('温湿度记录'))
  check('daily 回弹非法 links/sceneImage 只裁剪不丢正文', session.state.links.length === 0 && session.transcript.some((entry) => entry.stepType === 'failed_accusation'))
  checkNoLegacy('daily 回弹', session.state, playerView(session))
}

// ---------------------------------------------------------------------
// 9. 回弹：被指认对象不在场时不得改其态度
// ---------------------------------------------------------------------

async function testReboundDropsAbsentNpc(): Promise<void> {
  console.log('\n=== 9. 回弹丢弃不在场 NPC 的 delta ===')
  const blueprint = singleNpcBlueprint(5)
  const { session } = await boot({
    blueprint,
    opening: openingFor(blueprint),
    turn: (index) => index === 0
      ? toolResult('submit_turn', turnArgs(
        '你向老周出示车票，追问借书登记，第七行与第八行果然写反了。',
        { unlockedEvidenceIds: ['ev-1'] },
      ))
      : toolResult('submit_turn', turnArgs(
        '你穿过侧门走进后巷，在垃圾桶里翻出撕碎的收据，日期与借书日期相同。',
        { unlockedEvidenceIds: ['ev-2'], sceneLocationId: 'loc-2' },
      )),
    accuse: () => toolResult('submit_verdict', {
      targetText: '常客',
      conclusionText: '是常客偷走了书。',
      citedEvidenceIds: ['ev-1', 'ev-2'],
      unmappedQuotes: [],
      verdict: 'lose',
      loseReasonType: 'wrong_target',
      reason: '没有偷书，只是登记写错行。',
      missingEvidenceIds: [],
    }),
    rebound: () => toolResult('submit_turn', {
      body: '后巷的雨声盖住了你的话。没有人接话，只有铁皮棚上的水一滴一滴落下来。',
      options: ['回到店里再问一次', '把收据收好'],
      consequenceType: 'reaction',
      riskDelta: { delta: 1, reason: '在无人的后巷把结论说给空气听，自己也觉得站不住' },
      // 老周人在 loc-1，不在当前地点：controller 必须丢弃，不得隔空改态度。
      npcDeltas: [{ npcId: 'npc-1', attitude: 'hostile', reason: '被隔空指认' }],
    }),
  })
  await act(session, '向老周出示车票并追问登记')
  await act(session, '去后巷检查垃圾桶里的收据')
  const attitudeBefore = session.state.npcStates['npc-1']?.attitude
  await prepareVerdict(session, '是常客偷走了书。', ['ev-1', 'ev-2'])
  await confirmVerdict(session)
  checkEqual('回弹后仍在后巷', session.state.currentLocationId, 'loc-2')
  checkEqual('不在场 NPC 态度不被隔空修改', session.state.npcStates['npc-1']?.attitude, attitudeBefore)
  checkEqual('在场无人时不硬造 NPC delta', session.state.npcStates['npc-1']?.recentNotes.length, 0)
  checkEqual('回弹后仍 playing', session.state.phase, 'playing')
  checkEqual('回弹失败次数 1', session.state.failedAccusationCount, 1)
}

// ---------------------------------------------------------------------
// run
// ---------------------------------------------------------------------

async function main(): Promise<void> {
  try {
    await testDailyZeroNpc()
    await testSocialFail()
    await testSingleNpcHostileFled()
    await testBranchIsolation()
    await testStateSync()
    await testBlindGuessBlocked()
    await testEpilogueFallback()
    await testReboundDailyZeroNpc()
    await testReboundDropsAbsentNpc()
  } finally {
    __setChatTransportForTest(null)
  }
  console.log('\n========================================')
  console.log('结果: ' + passed + ' 通过 / ' + failed + ' 失败（共 ' + (passed + failed) + ' 条断言）')
  if (failed > 0) {
    console.log('失败明细:')
    for (const item of failures) console.log(' - ' + item)
    process.exit(1)
  }
}

main().catch((error) => {
  __setChatTransportForTest(null)
  console.error('测试异常:', error)
  process.exit(1)
})
