/**
 * Phase 3 ContextBuilder / NPC Knowledge 回归测试(纯逻辑,不调真实 API)
 * 运行:npx tsx scripts/context-test.ts
 *
 * 覆盖:
 * 1. 三层结构:Game State / Event History / Narrative Memory(短局不注入记忆,保持默认行为)
 * 2. Evidence narrative view:只注入玩家可见证据,director-only 永不出现
 * 3. NPC Knowledge:只注入 visibleFacts,secret/凶手身份不泄露;已发现证据成为 revealedFacts
 * 4. 历史压缩:action/body + 关键事件索引 + NPC 原话来源;长局 NPC 不失忆
 * 5. Token budget:长历史按预算裁剪,上下文长度可控
 * 6. tool 链保护:窗口起点不落在孤儿 tool 消息上
 * 7. runTurn 真实接入:9 回合后自动压缩并注入叙事记忆
 * 8. generateTruth 接入:真相阶段仍用 ContextBuilder 组装,状态层不含完整真相
 */

import { newSession, playerAction, generateTruth } from '../src/engine/game'
import { applyTool, createInitialState } from '../src/engine/state'
import { __setChatTransportForTest, type ChatResult, type LlmMessage } from '../src/engine/llm'
import type { CaseTruth, GameState, ToolCall } from '../src/engine/types'
import type { EvidenceView } from '../src/domain/evidence-registry'
import {
  buildContext,
  buildNarrativeMemory,
  formatNarrativeMemory,
  messagesToEvents,
  planHistoryWindow,
  renderGameStateLayer,
  toGameStateView,
  type ContextMessage,
} from '../src/domain/context-builder'
import { buildNpcKnowledge, visibleNpcKnowledge } from '../src/domain/npc-knowledge'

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

function apply(state: GameState, name: string, args: Record<string, unknown>) {
  return applyTool(state, { name, args } as ToolCall)
}

const truth: CaseTruth = {
  caseType: 'murder',
  caseName: '雾港旧灯塔',
  premise: '守塔人深夜失踪,灯塔却照常亮起。',
  truth: '建筑师程砚利用灯塔透镜聚焦月光,配合潮汐制造延时机关,伪造了守塔人坠海的假象。',
  keyEvidence: [
    { id: 'ev-lens', evidence: '灯塔透镜上有新鲜折痕', pointsTo: '有人转动过透镜', aliases: ['透镜折痕'], category: '物证' },
    { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录', aliases: ['日志缺页'], category: '物证' },
    { id: 'ev-testimony', evidence: '老陈说昨夜无人靠近灯塔', pointsTo: '老陈在替人隐瞒', category: '证言' },
  ],
  npcs: [
    { name: '程砚', identity: '建筑师', secret: '工程事故的肇事者' },
    { name: '老陈', identity: '守塔人', secret: '欠下赌债,替人隐瞒' },
  ],
  murderer: { identity: '程砚', motive: '掩盖工程事故' },
  method: { trick: '利用透镜与潮汐制造延时机关' },
  targetAliases: ['程砚', '建筑师'],
  conclusionAliases: ['透镜延时机关'],
  requiredEvidenceIds: ['ev-lens', 'ev-log'],
}

function makeSession(caseTruth: CaseTruth): ReturnType<typeof newSession> {
  const session = newSession()
  session.state = {
    ...createInitialState(),
    phase: 'playing',
    difficulty: '标准',
    caseName: caseTruth.caseName,
    sceneName: caseTruth.caseName,
    sceneDesc: '雾港的旧灯塔立在礁石上。',
    ap: 99,
    maxAp: 99,
    caseTruth,
  }
  session.fullNarrativeContext = false // 旧压缩测试基线;生产叙事默认完整上下文
  return session
}

function evidenceView(partial: Partial<EvidenceView> & Pick<EvidenceView, 'id' | 'label'>): EvidenceView {
  return {
    category: '关键发现',
    description: partial.label,
    source: { type: 'clue' },
    disclosure: 'discoverable',
    discovered: false,
    pointsTo: [],
    contradicts: [],
    aliases: [],
    ...partial,
  }
}

function tinyState(): ReturnType<typeof toGameStateView> {
  return {
    caseName: '测试案',
    sceneName: '测试现场',
    difficulty: '标准',
    turnCount: 3,
    ap: 3,
    maxAp: 5,
    negativeImpacts: 0,
    maxNegativeImpacts: 3,
    clues: [],
    suspicions: [],
    clueLinks: [],
  }
}

const BODY_PREFIX =
  '你俯下身检查灯塔透镜,指尖摸到一道新鲜的折痕;窗外的潮声越来越近。'

function bodyFor(turn: number): string {
  return `${BODY_PREFIX}第${turn}次调查记录:老陈站在楼梯口,压低声音说:「第${turn}夜我什么也没看见,日志本本来就在那里。」他的袖口还沾着盐霜,你注意到他的目光一直躲向那扇被撕去一页的日志本。`
}

async function main() {
  console.log('========== ContextBuilder / NPC Knowledge 测试 ==========')

  // 1. 默认短局:三层结构且不注入记忆
  console.log('\n── 1. 默认短局结构与默认行为 ──')
  {
    const session = makeSession(truth)
    // 先登记一条已发现证据,验证 Evidence narrative view 会进入 Game State 层
    session.state = apply(session.state, 'add_clue', { category: '物证', text: '灯塔透镜上有新鲜折痕' }).state
    let captured: LlmMessage[] = []
    __setChatTransportForTest(async (messages) => {
      captured = messages
      return reply(bodyFor(1), [call('submit_turn', { body: bodyFor(1), options: [{ text: '继续调查', cost: 1 }] }, 's1')])
    })
    await playerAction(session, '自由行动:检查灯塔透镜')
    check('发送 3 条消息(system + Game State + Event History)', captured.length === 3, 'len=' + captured.length)
    check('第一条是 system', captured[0]?.role === 'system')
    const stateContent = String(captured[1]?.content ?? '')
    check('Game State 层含状态快照', stateContent.includes('【当前游戏状态】'))
    check('Game State 层含叙事可见证据', stateContent.includes('【叙事可见证据】'))
    check('Game State 层含 NPC 可见知识', stateContent.includes('【NPC 可见知识】'))
    check('短局不注入叙事记忆', !stateContent.includes('【叙事记忆'))
    check('短局 session.narrativeMemory 为空', session.narrativeMemory === undefined)
    check('ContextBuilder 统计存在', session.lastContextStats?.stage === 'turn' && session.lastContextStats.budget > 0, JSON.stringify(session.lastContextStats))
    check('玩家行动进入 Event History', String(captured[2]?.content ?? '').includes('检查灯塔透镜'))
  }

  // 2. Evidence narrative view:director-only 不进入上下文
  console.log('\n── 2. Evidence narrative view 过滤 ──')
  {
    const evidence = [
      evidenceView({ id: 'ev-lens', label: '灯塔透镜上有新鲜折痕', disclosure: 'discovered', discovered: true }),
      evidenceView({ id: 'ev-log', label: '值班日志被撕去一页', disclosure: 'hint' }),
      evidenceView({ id: 'ev-secret', label: '导演才知道的密室机关', disclosure: 'director-only', discovered: true }),
    ]
    const built = buildContext({
      stage: 'turn',
      system: '系统规则',
      gameState: tinyState(),
      evidence,
      history: [],
      tokenBudget: 4000,
    })
    const user = String(built.messages[1]?.content ?? '')
    check('已发现证据进入状态层', user.includes('灯塔透镜上有新鲜折痕'))
    check('hint 证据以可暗示进入状态层', user.includes('值班日志被撕去一页') && user.includes('可暗示'))
    check('director-only 证据不进入状态层', !user.includes('密室机关'))
    check('统计 evidenceVisible=2', built.stats.evidenceVisible === 2, 'visible=' + built.stats.evidenceVisible)
    check('证据层不输出 pointsTo 结论', !user.includes('有人转动过透镜'))
  }

  // 3. NPC Knowledge 可见知识
  console.log('\n── 3. NPC Knowledge:secret/凶手身份不泄露 ──')
  {
    const evidence = [
      evidenceView({
        id: 'ev-testimony',
        label: '老陈说昨夜无人靠近灯塔',
        category: '证言',
        description: '老陈在替人隐瞒',
        source: { type: 'npc', refId: '老陈' },
        disclosure: 'discovered',
        discovered: true,
      }),
      evidenceView({ id: 'ev-lens', label: '灯塔透镜上有新鲜折痕', disclosure: 'discovered', discovered: true }),
    ]
    const knowledge = buildNpcKnowledge({ truth, evidence })
    const chen = knowledge.find((npc) => npc.name === '老陈')
    const cheng = knowledge.find((npc) => npc.name === '程砚')
    check('每个 NPC 都有身份事实', chen?.knownFacts.some((fact) => fact.text.includes('守塔人')) === true)
    check('老陈 secret 进入 hiddenFacts', chen?.hiddenFacts.some((fact) => fact.text.includes('赌债')) === true)
    check('程砚凶手身份进入 hiddenFacts', cheng?.hiddenFacts.some((fact) => fact.kind === 'murderer') === true)
    check('已发现证言成为老陈 revealedFacts', chen?.revealedFacts.some((fact) => fact.refId === 'ev-testimony') === true)
    const views = visibleNpcKnowledge(knowledge)
    const chenView = views.find((view) => view.name === '老陈')
    check('可见视图含身份与已揭示事实', chenView?.visibleFacts.some((fact) => fact.includes('守塔人')) === true && chenView?.visibleFacts.some((fact) => fact.includes('昨夜无人靠近灯塔')) === true)
    check('可见视图不含赌债', !chenView?.visibleFacts.some((fact) => fact.includes('赌债')))
    check('可见视图不含凶手身份', !views.some((view) => view.visibleFacts.some((fact) => fact.includes('凶手'))))
    check('hiddenFactCount 反映被隐藏事实', (chenView?.hiddenFactCount ?? 0) >= 1, 'count=' + chenView?.hiddenFactCount)

    const stateText = renderGameStateLayer(tinyState(), evidence, views)
    check('Game State 渲染不含 secret', !stateText.includes('赌债') && !stateText.includes('工程事故'))
    check('Game State 渲染不含凶手身份', !stateText.includes('凶手'))
    check('Game State 渲染包含老陈可见知识', stateText.includes('老陈') && stateText.includes('昨夜无人靠近灯塔'))

    const scoped = visibleNpcKnowledge(
      knowledge.map((npc) => (npc.name === '老陈' ? { ...npc, scene: '灯塔顶层' } : npc)),
      { sceneName: '地下室' },
    )
    check('声明场景的 NPC 按当前场景过滤', !scoped.some((view) => view.name === '老陈'))
  }

  // 4. 历史压缩与 NPC 原话来源
  console.log('\n── 4. Narrative Memory:action/body + NPC 原话来源 ──')
  {
    const messages: ContextMessage[] = [
      { role: 'user', content: '【行动】玩家:你追问老陈昨夜的行踪' },
      {
        role: 'assistant',
        content:
          '你把日志本推到老陈面前。老陈压低声音说:「昨夜没人靠近灯塔,我发誓。」他的手指却一直摩挲着袖口,盐霜簌簌落下。',
      },
      { role: 'user', content: '【行动】玩家:你检查灯塔透镜' },
      {
        role: 'assistant',
        content:
          '你俯身检查透镜,发现一道新鲜的折痕。老陈在身后沉默了很久,才低声说:「那东西本来就有。」',
      },
    ]
    const events = messagesToEvents(messages)
    check('抽取 2 条玩家行动 + 2 条正文', events.filter((event) => event.role === 'action').length === 2 && events.filter((event) => event.role === 'narration').length === 2)
    check('识别 NPC 说话人', events[1]?.speaker === '老陈', String(events[1]?.speaker))
    check('识别 NPC 原话', events[1]?.quote?.includes('昨夜没人靠近灯塔') === true, String(events[1]?.quote))
    const memory = buildNarrativeMemory({ events, state: tinyState() })
    check('保留 2 个回合 action/body', memory.turns.length === 2 && memory.turns[0]?.action.includes('追问老陈'))
    check('NPC 原话索引保留来源回合', memory.npcStatements[0]?.sourceTurn === 1 && memory.npcStatements[0]?.speaker === '老陈', JSON.stringify(memory.npcStatements[0]))
    const formatted = formatNarrativeMemory(memory)
    check('叙事记忆含关键事件索引', formatted.includes('关键事件索引'))
    check('叙事记忆含 NPC 原话与来源', formatted.includes('老陈') && formatted.includes('昨夜没人靠近灯塔') && formatted.includes('第1回合'))
    check('叙事记忆不包含真相句', !formatted.includes(truth.truth))
  }

  // 5. Token budget 与压缩
  console.log('\n── 5. Token budget:长历史可控 ──')
  {
    const longHistory: ContextMessage[] = []
    for (let turn = 1; turn <= 40; turn++) {
      longHistory.push({ role: 'user', content: `【行动】玩家:第${turn}次调查,你继续追问老陈关于第${turn}夜的细节。` })
      longHistory.push({
        role: 'assistant',
        content: `第${turn}次调查:老陈站在灯塔阴影里,压低声音说:「第${turn}夜我什么也没看见,日志本一直放在桌上。」你注意到他的袖口有盐霜,楼梯上还留着新鲜的泥印。`,
      })
    }
    const budget = 1800
    const built = buildContext({
      stage: 'turn',
      system: '你是推理游戏主持人。',
      gameState: tinyState(),
      evidence: [],
      npcKnowledge: [],
      history: longHistory,
      tokenBudget: budget,
    })
    const user = String(built.messages[1]?.content ?? '')
    check('长历史触发压缩', built.stats.droppedHistoryMessages > 0, 'dropped=' + built.stats.droppedHistoryMessages)
    check('估算 token 不超预算', built.stats.estimatedTokens <= budget, `tokens=${built.stats.estimatedTokens} budget=${budget}`)
    check('注入叙事记忆段', user.includes('【叙事记忆'))
    check('早期 NPC 原话未丢失', user.includes('第1夜我什么也没看见') || user.includes('第2夜我什么也没看见'), user.slice(-700))
    check('压缩后仍保留最近回合', String(built.messages[built.messages.length - 1]?.content ?? '').includes('第40次调查'))
    check('上下文不泄露真相', !user.includes(truth.truth))
  }

  // 6. tool 链保护
  console.log('\n── 6. 历史窗口不产生孤儿 tool 消息 ──')
  {
    const messages: ContextMessage[] = [
      { role: 'user', content: '行动一' },
      { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'submit_turn', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 't1', content: 'ok' },
      { role: 'user', content: '行动二' },
      { role: 'assistant', content: '正文二' },
    ]
    const plan = planHistoryWindow(messages, { maxMessages: 3 })
    check('窗口起点向前跳过 tool 消息', messages[plan.start]?.role === 'user', 'role=' + messages[plan.start]?.role)
    check('窗口内 tool 链完整', plan.start === 3 && messages[plan.start]?.content === '行动二', 'start=' + plan.start)
  }

  // 7. runTurn 真实接入:长局自动压缩、NPC 不失忆
  console.log('\n── 7. runTurn 接入:9 回合长局 ──')
  {
    const session = makeSession(truth)
    let captured: LlmMessage[] = []
    let turn = 0
    __setChatTransportForTest(async (messages) => {
      captured = messages
      turn++
      return reply(bodyFor(turn), [
        call('submit_turn', { body: bodyFor(turn), options: [{ text: '继续调查', cost: 1 }] }, `s${turn}`),
      ])
    })
    for (let i = 0; i < 9; i++) await playerAction(session, `自由行动:第${i + 1}次调查灯塔`)
    check('长局产生历史压缩记忆', (session.narrativeMemory?.compactedMessages ?? 0) > 0, JSON.stringify(session.narrativeMemory?.compactedMessages))
    check('物理历史仍受 12 条窗口约束', session.messages.length <= 14, 'len=' + session.messages.length)
    check('最近一次请求注入叙事记忆', String(captured[1]?.content ?? '').includes('【叙事记忆'))
    check('记忆保留第 1 回合 NPC 原话', String(captured[1]?.content ?? '').includes('第1夜我什么也没看见'), String(captured[1]?.content ?? '').slice(-500))
    check('ContextBuilder 统计 stage=turn', session.lastContextStats?.stage === 'turn', String(session.lastContextStats?.stage))
    check('长局上下文不泄露 secret', !String(captured[1]?.content ?? '').includes('赌债'))
    check('长局上下文不泄露完整 truth', !String(captured[1]?.content ?? '').includes(truth.truth))
  }

  // 8. generateTruth 接入
  console.log('\n── 8. generateTruth 接入 ContextBuilder ──')
  {
    const session = newSession()
    session.state = {
      ...session.state,
      phase: 'difficulty-select',
      caseName: truth.caseName,
      sceneName: truth.caseName,
      sceneDesc: '雾港的旧灯塔立在礁石上。',
      difficulty: '标准',
    }
    let truthGenerateMessages: LlmMessage[] = []
    __setChatTransportForTest(async (messages, _tools, opts) => {
      if (opts.stage === 'truth_generate') {
        truthGenerateMessages = messages
        return reply(null, [call('save_case_outline', { ...truth } as unknown as Record<string, unknown>, 'truth-1')])
      }
      if (opts.stage === 'truth_review') return reply('审查结论:PASS\n修改意见:', [])
      return reply('意外阶段:' + opts.stage, [])
    })
    const generated = await generateTruth(session, '标准', '')
    const userContent = String(truthGenerateMessages[1]?.content ?? '')
    check('generateTruth 仍返回真相', generated.caseName === truth.caseName)
    check('真相阶段使用 ContextBuilder 状态层', userContent.includes('【当前游戏状态】'))
    check('真相阶段状态层不含完整真相', !userContent.includes(truth.truth) && !userContent.includes('【案件真相·导演备忘录】'))
    check('generateTruth 后无暂停点', session.pipelinePause === undefined)
  }

  __setChatTransportForTest(null)
  console.log('')
  console.log('========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (fail > 0) process.exit(1)
}

main().catch((error) => {
  console.error('测试异常:', error)
  process.exit(1)
})
