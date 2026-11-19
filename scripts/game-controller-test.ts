import { __setChatTransportForTest } from '../src/game/runtime/llm-http'
import {
  newGameSession,
  requestSceneOptions,
  chooseScene,
  chooseDifficulty,
  act,
  submitHypothesis,
  prepareVerdict,
  confirmVerdict,
  revealTruth,
  branchFromCheckpoint,
  branchFromOpening,
  startGame,
  playerView,
  truthRevealView,
} from '../src/game/runtime/game-controller'
import type { CaseBlueprint } from '../src/game/domain/blueprint'

let pass = 0
let fail = 0
function check(name: string, ok: boolean) {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name) }
}

function fixtureBlueprint(): CaseBlueprint {
  return {
    caseId: 'case-mock',
    caseType: 'mystery',
    caseName: '雨夜旧书店',
    scale: 'standard',
    uiTerminology: { actionLabel: '揭晓谜底', targetLabel: '核心症结', conclusionLabel: '真实经过' },
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜,一本旧书里夹着陌生人的车票。',
      openingHook: '车票为什么在这里?',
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
      summary: '店主把借书登记写错了一行,车票是常客落下的。',
      coreMechanism: '借书登记错行,导致书与车票被误认。',
      motiveOrRootCause: '一场粗心造成的误会。',
      timeline: [{ time: '傍晚', event: '常客借书,店主写错登记', actors: ['npc-1'] }],
    },
    locations: [
      { id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: ['loc-2'] },
      { id: 'loc-2', name: '后巷', publicDesc: '雨水顺着铁皮棚落下。', hiddenDetails: '垃圾桶里有撕碎的收据。', connectedIds: ['loc-1'] },
    ],
    npcs: [{
      id: 'npc-1', name: '老周', publicIdentity: '旧书店店主', initialLocationId: 'loc-1',
      personality: { traits: ['谨慎', '自尊心强', '护短'], speechStyle: '慢吞吞,爱反问', valuesAndFears: '看重书店名声,怕被当成骗子' },
      secret: '登记写错行,他怕被追究。', knowledgeScope: '知道借书登记与常客;不知道车票主人后来的行踪。',
      initialAttitude: 'guarded',
      pressureRule: { calm: '敷衍几句', pressed: '反复搓手', exposed: '沉默后承认', wronglyAccused: '涨红脸赶人' },
      relationships: [],
      antagonistSpec: { logic: '保护书店', breakingPoint: '登记错行被当面指出', escapeCondition: '被当众羞辱' },
    }],
    keyEvidence: [
      { id: 'ev-1', title: '借书登记上的错行', category: '记录', evidence: '登记表第七行与第八行写反了。', pointsTo: '书被常客借走。', isRedHerring: false, accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的借书登记', requiredLocationId: 'loc-1' }] },
      { id: 'ev-2', title: '车票上的日期', category: '物证', evidence: '车票日期与借书日期相同。', pointsTo: '车票是当日借书时落下的。', isRedHerring: false, accessPaths: [{ id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '向老周出示借书登记并追问', requiredNpcId: 'npc-1' }] },
    ],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索', '基于已发现证据的质疑'], triggers: ['无据污蔑', '暴力威胁', '破坏现场'] },
    verdictSpec: { target: '借书登记错行', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到登记错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

const bp = fixtureBlueprint()
const playerHook = '你以受托整理旧书的临时店员身份进店盘点。'
const scenes = [
  { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜,一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook },
  { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后,教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生，发现教室后门没锁。' },
  { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时,座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
]
let truthUserMessage = ''
let reviewSystem = ''

__setChatTransportForTest(async (messages, _tools, opts) => {
  const raw = (name: string, args: Record<string, unknown>) => ({
    content: null, reasoning: null, toolCalls: [{ id: 'call-' + name, name, args, raw: { id: 'call-' + name, type: 'function' as const, function: { name, arguments: JSON.stringify(args) } } }],
  })
  switch (opts.stage) {
    case 'scene_generate':
      return raw('set_scene_options', { intro: '三份卷宗在雨声里等你翻开。', options: scenes })
    case 'truth_generate':
      truthUserMessage = String(messages.find((item) => item.role === 'user')?.content ?? '')
      return raw('save_case_outline', JSON.parse(JSON.stringify(bp)))
    case 'truth_review':
      // 故意用 Markdown 加粗 + 全角冒号，验证解析器归一化。
      reviewSystem = String(messages.find((item) => item.role === 'system')?.content ?? '')
      return { content: '**审查结论**：PASS\n**修改意见**：', reasoning: null, toolCalls: [] }
    case 'opening':
      return raw('start_game', {
        body: '你推开门,雨水味和旧纸味一起涌上来。老周站在柜台后,手指压着一张借书登记。',
        options: ['检查柜台下的借书登记', '问老周车票的事', '去后巷看看'],
        unlockedEvidenceIds: [], notes: [{ category: '环境', text: '门铃坏了,没人修。' }],
        suspicions: ['登记上为什么有涂改痕迹?'], sceneLocationId: 'loc-1',
      })
    case 'turn':
      return raw('submit_turn', {
        body: '你俯身检查柜台下的借书登记。第七行与第八行明显写反了,墨迹还新。老周的手停在半空,慢慢收了回去。',
        options: ['把登记推到老周面前', '继续翻找车票', '去后巷看看'],
        unlockedEvidenceIds: ['ev-1'], notes: [], suspicions: [], npcDeltas: [{ npcId: 'npc-1', attitude: 'guarded', reason: '被你看到登记' }],
        riskDelta: { delta: 0, reason: '' }, sceneLocationId: 'loc-1',
      })
    case 'reasoning':
      return raw('feedback_mind_palace', { mode: 'correct', feedback: '你的推理跳过了登记与车票日期的对应关系,先把两件已知事实放在一起。' })
    case 'accuse':
      return raw('submit_verdict', {
        targetText: '借书登记错行', conclusionText: '常客误拿,车票是当日落下的', citedEvidenceIds: ['ev-1'], unmappedQuotes: [],
        verdict: 'win', reason: '登记错行与车票日期相互印证。', missingEvidenceIds: [],
      })
    case 'epilogue':
      return { content: '雨停时,老周把登记本合上,低声说了一句「是我写错了」。你把车票放回书页,门外的水洼映着天光。', reasoning: null, toolCalls: [] }
    default:
      return { content: 'ok', reasoning: null, toolCalls: [] }
  }
})

const session = newGameSession()
check('初始 lobby', session.state.phase === 'lobby')
check('无 AP 字段', !('ap' in session.state))
const sceneState = await requestSceneOptions(session)
check('场景生成进入 scene-select', sceneState.phase === 'scene-select')
check('场景为 3 个', sceneState.sceneOptions.length === 3)
chooseScene(session, 0)
check('选场景进入 difficulty-select', session.state.phase === 'difficulty-select')
check('选中案件名', session.selectedCaseName === '雨夜旧书店')
check('选中场景保存玩家入口', session.selectedPlayerHook === playerHook)

await chooseDifficulty(session, '标准')
check('蓝图生成', session.blueprint?.caseName === '雨夜旧书店')
check('生成真相注入玩家入口', truthUserMessage.includes('玩家入口（playerHook）：' + playerHook))
check('蓝图保留玩家身份', session.blueprint?.premise.protagonist?.role === '受托整理旧书的临时店员')
check('审查提示词注入玩家入口', reviewSystem.includes('玩家入口（playerHook）：' + playerHook))
check('开局进入 playing', session.state.phase === 'playing')
check('开局 risk=0', session.state.risk === 0)
check('开局 maxRisk=3', session.state.maxRisk === 3)
check('开局有 3 个选项', session.state.options.length === 3)
check('开局 transcript', session.transcript.length === 1)
check('开局有案件实例', !!session.caseInstanceId)

const view0 = playerView(session)!
check('PlayerView 有案件名', view0.caseName === '雨夜旧书店')
check('PlayerView 无 secret', !JSON.stringify(view0).includes('登记写错行'))
check('PlayerView 有 risk', view0.risk === 0 && view0.maxRisk === 3)
check('PlayerView 带玩家身份', view0.premise.protagonist?.role === '受托整理旧书的临时店员')
check('PlayerView 身份只含 role', Object.keys(view0.premise.protagonist ?? {}).join(',') === 'role')

const turnState = await act(session, '检查柜台下的借书登记')
check('回合进入 turnCount=1', turnState.turnCount === 1)
check('回合发现 ev-1', !!turnState.discoveredEvidence['ev-1'])
check('回合风险仍 0', turnState.risk === 0)
check('回合 transcript 2 条', session.transcript.length === 2)
check('回合 transcript turnId 唯一', session.transcript[1].turnId.includes(':turn:'))
check('回合 checkpoint 2 个', session.checkpoints.length === 2)
check('NPC 态度 guarded', turnState.npcStates['npc-1']?.attitude === 'guarded')

await submitHypothesis(session, '老周把书借给了常客,但登记写错了。')
check('推理不推进回合', session.state.turnCount === 1)
check('推理反馈写入', session.state.mindPalace.mode === 'correct')
check('推理 transcript 3 条', session.transcript.length === 3)

const pending = await prepareVerdict(session, '登记错行导致常客误拿,车票是当天落下的。', ['ev-1'])
check('预裁决 pending', !!pending)
check('预裁决还没结束', session.state.phase === 'playing')
check('预裁决解析 target', pending.targetText === '借书登记错行')
check('预裁决引用 ev-1', pending.citedEvidenceIds.includes('ev-1'))

await confirmVerdict(session)
check('确认后结局 win', session.state.ending?.outcome === 'win')
check('确认后 phase ended', session.state.phase === 'ended')
check('后日谈非空', (session.state.ending?.epilogueText ?? '').length > 20)
check('后日谈 transcript 4 条', session.transcript.length === 4)
check('结局前 PlayerView 不含世界真相', !('worldTruth' in (playerView(session) ?? {})))
check('未授权真相视图为空', truthRevealView(session) === null)
revealTruth(session)
check('授权后真相视图可用', !!truthRevealView(session))
check('真相视图含世界真相', truthRevealView(session)?.worldTruth.summary.includes('登记写错') === true)

const branched = branchFromCheckpoint(session, session.checkpoints[1].turnId, '回到第一回合')
check('分支有新 runId', branched.runId !== session.runId)
check('分支保留 ev-1', !!branched.state.discoveredEvidence['ev-1'])
check('分支 transcript 截断到检查点', branched.transcript.length === 2)
check('原 session 未被分支修改', session.state.phase === 'ended')
check('分支 checkpoint 只有 1 个', branched.checkpoints.length === 1)

__setChatTransportForTest(async (_messages, _tools, opts) => {
  if (opts.stage === 'turn') {
    const args = {
      body: '你把登记推到老周面前，又指了指他的袖口。',
      options: ['继续追问'],
      links: [{ fromId: 'ev-1', toId: 'npc-2', relation: '关联', note: '模型误把人物当成证据链目标' }],
      riskDelta: { delta: 0, reason: '' },
      sceneLocationId: 'loc-1',
    }
    return {
      content: null,
      reasoning: null,
      toolCalls: [{ id: 'call-link', name: 'submit_turn', args, raw: { id: 'call-link', type: 'function' as const, function: { name: 'submit_turn', arguments: JSON.stringify(args) } } }],
    }
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
const linkTurn = await act(branched, '把登记推给老周')
check('非法 link 目标被丢弃而不是毁掉回合', linkTurn.turnCount === 2 && linkTurn.links.length === 0)

__setChatTransportForTest(async (_messages, _tools, opts) => {
  if (opts.stage === 'turn') {
    const args = {
      body: '你把记录本合上，暂时没有继续追问。',
      options: ['继续观察'],
      resolvedSuspicions: [{ idOrText: '一个根本不存在的疑点' }],
      riskDelta: { delta: 0, reason: '' },
      sceneLocationId: 'loc-1',
    }
    return {
      content: null,
      reasoning: null,
      toolCalls: [{ id: 'call-suspicion', name: 'submit_turn', args, raw: { id: 'call-suspicion', type: 'function' as const, function: { name: 'submit_turn', arguments: JSON.stringify(args) } } }],
    }
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
const suspicionTurn = await act(branched, '合上记录本')
check('未知 resolvedSuspicions 被丢弃而不是毁掉回合', suspicionTurn.turnCount === 3)

const stateBeforeInvalid = JSON.stringify(branched.state)
const transcriptBeforeInvalid = branched.transcript.length
const checkpointsBeforeInvalid = branched.checkpoints.length
__setChatTransportForTest(async (_messages, _tools, opts) => {
  if (opts.stage === 'turn') {
    const args = {
      body: '你翻开登记，发现了一条不存在的证据。',
      options: ['继续'],
      unlockedEvidenceIds: [],
      riskDelta: { delta: -1, reason: '测试非法降 Risk' },
      sceneLocationId: 'loc-1',
    }
    return {
      content: null,
      reasoning: null,
      toolCalls: [{ id: 'call-invalid', name: 'submit_turn', args, raw: { id: 'call-invalid', type: 'function' as const, function: { name: 'submit_turn', arguments: JSON.stringify(args) } } }],
    }
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
let invalidError = ''
try {
  await act(branched, '提交非法证据')
} catch (error) {
  invalidError = error instanceof Error ? error.message : String(error)
}
check('非法状态增量被状态归约拒绝', invalidError.includes('状态归约失败'))
check('事务回滚: state 未变', JSON.stringify(branched.state) === stateBeforeInvalid)
check('事务回滚: transcript 未变', branched.transcript.length === transcriptBeforeInvalid)
check('事务回滚: checkpoint 未变', branched.checkpoints.length === checkpointsBeforeInvalid)

const transcriptBeforeTruncated = branched.transcript.length
__setChatTransportForTest(async () => ({
  content: '半截正文，话还没说完',
  reasoning: null,
  toolCalls: [],
  truncated: true,
}))
let truncatedError = ''
try {
  await act(branched, '继续调查')
} catch (error) {
  truncatedError = error instanceof Error ? error.message : String(error)
}
check('截断输出被拒绝', truncatedError.includes('截断'))
check('截断不写 transcript', branched.transcript.length === transcriptBeforeTruncated)

const openingBranch = branchFromOpening(session, '开场重写测试')
check('重写开场创建新分支', openingBranch.branchId !== session.branchId)
check('重写开场保留同一案件', openingBranch.caseInstanceId === session.caseInstanceId)
check('重写开场从空 transcript 开始', openingBranch.transcript.length === 0)
check('重写开场没有旧 checkpoint', openingBranch.checkpoints.length === 0)
check('重写开场回到难度已选', openingBranch.state.phase === 'difficulty-select')
check('重写开场保留蓝图', openingBranch.blueprint?.caseName === session.blueprint?.caseName)
__setChatTransportForTest(async (_messages, _tools, opts) => {
  if (opts.stage === 'opening') {
    const args = {
      body: '你重新推开旧书店的门，雨水味再次涌上来。柜台后的老周抬起头，手指仍压着那本借书登记。',
      options: ['检查柜台下的借书登记', '问老周车票的事', '去后巷看看'],
      unlockedEvidenceIds: [], notes: [], suspicions: [], sceneLocationId: 'loc-1',
    }
    return {
      content: null, reasoning: null,
      toolCalls: [{ id: 'opening-rewrite', name: 'start_game', args, raw: { id: 'opening-rewrite', type: 'function' as const, function: { name: 'start_game', arguments: JSON.stringify(args) } } }],
    }
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
await startGame(openingBranch)
check('新分支重新开场进入 playing', openingBranch.state.phase === 'playing')
check('新分支只有一段开场', openingBranch.transcript.length === 1 && openingBranch.transcript[0].stepType === 'opening')
check('新分支重新生成 opening checkpoint', openingBranch.checkpoints.length === 1 && openingBranch.checkpoints[0].stepType === 'opening')

const stateBeforeCancel = JSON.stringify(branched.state)
const transcriptBeforeCancel = branched.transcript.length
let cancelSignalSeen = false
__setChatTransportForTest(async (_messages, _tools, opts) => {
  cancelSignalSeen = !!opts.signal
  if (opts.stage === 'turn') {
    await new Promise<never>((_resolve, reject) => {
      if (opts.signal?.aborted) { reject(new Error('已取消本次生成')); return }
      opts.signal?.addEventListener('abort', () => reject(new Error('已取消本次生成')), { once: true })
    })
  }
  return { content: 'ok', reasoning: null, toolCalls: [] }
})
const cancelController = new AbortController()
const cancelPending = act(branched, '取消测试', { signal: cancelController.signal })
cancelController.abort()
let cancelError = ''
try {
  await cancelPending
} catch (error) {
  cancelError = error instanceof Error ? error.message : String(error)
}
check('取消信号传入模型调用', cancelSignalSeen)
check('取消错误可读', cancelError.includes('已取消'))
check('取消后 state 不变', JSON.stringify(branched.state) === stateBeforeCancel)
check('取消后 transcript 不变', branched.transcript.length === transcriptBeforeCancel)

// 场景入口只提醒、不阻塞：过长或含剧透词时把 warning 交给过程面板。
{
  const warningSession = newGameSession()
  const reports: Array<{ label: string; ok: boolean; warnings?: string[] }> = []
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    if (opts.stage !== 'scene_generate') return { content: 'ok', reasoning: null, toolCalls: [] }
    const args = {
      intro: '三份卷宗。',
      options: [
        { caseName: '长入口', sceneName: '门厅', sceneDesc: '雨夜门厅。', genreHint: '悬疑', playerHook: '你' + '很'.repeat(90) + '。' },
        { caseName: '剧透入口', sceneName: '书房', sceneDesc: '灯下的书房。', genreHint: '悬疑', playerHook: '你是来帮忙的，其实你是凶手安排的。' },
        { caseName: '正常入口', sceneName: '走廊', sceneDesc: '安静的走廊。', genreHint: '日常', playerHook: '你是临时来替班的门房。' },
      ],
    }
    return {
      content: null,
      reasoning: null,
      toolCalls: [{
        id: 'scene-warn',
        name: 'set_scene_options',
        args,
        raw: { id: 'scene-warn', type: 'function' as const, function: { name: 'set_scene_options', arguments: JSON.stringify(args) } },
      }],
    }
  })
  await requestSceneOptions(warningSession, {
    onValidation: (report) => reports.push({ label: report.label, ok: report.ok, warnings: report.warnings }),
  })
  const hookReport = reports.find((item) => item.label === '场景候选玩家入口')
  check('过长入口只警告不失败', hookReport?.ok === true && (hookReport?.warnings ?? []).some((w) => w.includes('建议 10-80')))
  check('剧透入口只警告不失败', (hookReport?.warnings ?? []).some((w) => w.includes('可能剧透')))
}

__setChatTransportForTest(null)
console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)
