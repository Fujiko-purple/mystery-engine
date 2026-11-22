import {
  buildRunJournal,
  buildChangeCapsules,
  toHumanTimeline,
  summarizeRun,
  formatCallForDisplay,
  formatRequestForDisplay,
  formatResponseForDisplay,
  formatToolCallsForDisplay,
  exportRunJournal,
  isPlayableRun,
  filterPlayableRuns,
  getStatusBadge,
  formatDuration,
  STATUS_BADGES,
  inheritJournalForRun,
  rebaseJournalRunId,
  type JournalCall,
  type JournalTurn,
  type JournalEvent,
  type JournalStateDiffEntry,
  type RunManifest,
} from '../src/game/governance/journal'

let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    passed++
    console.log('  ✅ ' + name)
  } else {
    failed++
    console.log('  ❌ ' + name + (detail ? ' -> ' + detail : ''))
  }
}

const manifest: RunManifest = {
  runId: 'r-1',
  caseInstanceId: 'case-1',
  branchId: 'branch-1',
  provider: 'test-provider',
  model: 'test-model',
  promptHash: 'prompt-hash',
  schemaHash: 'schema-hash',
  topologyHash: 'topology-hash',
  rulesetVersion: 'v4-rules-1',
  engineVersion: 'v4.0.0',
  truthHash: 'truth-hash',
  createdAt: '2026-11-16T09:59:00.000Z',
}

function makeCall(turnId: string, stage: string, over: Partial<JournalCall> = {}): JournalCall {
  return {
    turnId,
    stage,
    promptId: 'prompt-' + stage,
    model: 'test-model',
    startedAt: '2026-11-16T10:00:00.000Z',
    durationMs: 100,
    ok: true,
    tools: ['submit_turn'],
    tokenUsage: { promptTokens: 10, completionTokens: 20, cachedTokens: 0, totalTokens: 30 },
    request: {
      messages: [
        { role: 'system', content: '系统提示' },
        { role: 'user', content: '第一段\n第二段' },
      ],
    },
    response: {
      content: '回复正文',
      toolCalls: [{ name: 'submit_turn', args: { body: '正文内容', options: ['A', 'B'] } }],
    },
    ...over,
  }
}

function makeTurn(turnId: string, turnNumber: number, stepType: JournalTurn['stepType'], over: Partial<JournalTurn> = {}): JournalTurn {
  return {
    turnId,
    turnNumber,
    stepType,
    action: '行动 ' + turnId,
    body: '正文 ' + turnId,
    options: ['选项 A', '选项 B'],
    stateBefore: {},
    stateAfter: {},
    stateDiff: [],
    ts: '2026-11-16T10:00:00.000Z',
    ...over,
  }
}

function makeStatusRun(ending: string | null | undefined, turnCount: number) {
  const turns: JournalTurn[] = []
  for (let i = 0; i < turnCount; i++) {
    turns.push(makeTurn('status-' + i, i + 1, 'turn', {
      ending: i === turnCount - 1 ? ending ?? null : null,
      ts: '2026-11-16T10:00:0' + i + '.000Z',
    }))
  }
  return buildRunJournal({ runId: 'r-status-' + String(ending) + '-' + turnCount, turns })
}

async function main(): Promise<void> {
  console.log('\n── 1. turnId 归并 / 同回合号分离 ──')
  const diff: JournalStateDiffEntry[] = [
    { path: 'risk', kind: 'changed', before: 0, after: 1 },
    { path: 'evidenceDiscovered', kind: 'added', before: [], after: ['ev-1'] },
    { path: 'npcStates.老周.attitude', kind: 'changed', before: '配合', after: '戒备' },
    { path: 'ending.result', kind: 'added', after: 'win' },
    { path: 'clues[1]', kind: 'added', after: { id: 'clue-1' } },
    { path: 'sceneName', kind: 'changed', before: '拉面馆', after: '后巷' },
    { path: 'notes[0]', kind: 'added', after: '笔记内容' },
  ]
  const opening = makeTurn('opening-1', 0, 'opening', {
    action: '开场',
    body: '雨夜，你推开拉面馆的门。',
    ts: '2026-11-16T10:00:00.000Z',
  })
  const actionTurn = makeTurn('t-1', 1, 'turn', {
    action: '检查拉面馆后厨',
    body: '你俯下身检查灶台，发现一抹不属于店里的油渍。',
    stateDiff: diff,
    ts: '2026-11-16T10:00:10.000Z',
  })
  const reasoningTurn = makeTurn('t-reason', 1, 'reasoning', {
    action: '整理推理：第七碗是谁的',
    body: '你把时间线和碗数对齐，意识到第七碗是留给死者的。',
    ts: '2026-11-16T10:00:30.000Z',
  })
  const verdictTurn = makeTurn('t-verdict', 2, 'verdict', {
    action: '最终裁决',
    body: '你指出老板用第七碗掩盖了时间差。',
    ending: 'win',
    stateDiff: [{ path: 'ending.result', kind: 'added', after: 'win' }],
    ts: '2026-11-16T10:01:00.000Z',
  })
  const calls: JournalCall[] = [
    makeCall('opening-1', 'opening', { startedAt: '2026-11-16T10:00:00.000Z', durationMs: 50 }),
    makeCall('t-1', 'turn', { startedAt: '2026-11-16T10:00:10.000Z', durationMs: 200 }),
    makeCall('t-1', 'turn', {
      startedAt: '2026-11-16T10:00:12.000Z',
      durationMs: 100,
      ok: false,
      attempt: 2,
      tokenUsage: { promptTokens: 20, completionTokens: 40, cachedTokens: 10, totalTokens: 60 },
    }),
    makeCall('t-reason', 'reasoning', { startedAt: '2026-11-16T10:00:30.000Z', durationMs: 300 }),
    makeCall('t-verdict', 'verdict', { startedAt: '2026-11-16T10:01:00.000Z', durationMs: 400 }),
    makeCall('ghost', 'stream-error', { startedAt: '2026-11-16T10:01:10.000Z', durationMs: 25 }),
    makeCall('', 'noop', { startedAt: '2026-11-16T10:01:11.000Z', durationMs: 1 }),
    makeCall('t-other', 'opening', { runId: 'r-other', startedAt: '2026-11-16T10:01:12.000Z' }),
  ]
  const events: JournalEvent[] = [
    { turnId: 't-1', ts: '2026-11-16T10:00:09.000Z', kind: 'confirm_claim', label: '确认主张' },
    { ts: '2026-11-16T09:59:00.000Z', kind: 'scene_select', label: '选择场景' },
    { ts: '2026-11-16T09:59:10.000Z', kind: 'difficulty_select', label: '选择难度' },
  ]
  const run = buildRunJournal({
    runId: 'r-1',
    manifest,
    calls,
    turns: [opening, actionTurn, reasoningTurn, verdictTurn],
    events,
  })

  check('按 turnId 归并出 4 个步骤', run.steps.length === 4, 'steps=' + run.steps.length)
  check('行动步只拿到自己的 2 条调用', run.steps[1].calls.length === 2, 'calls=' + run.steps[1].calls.length)
  check('推理步只拿到自己的 1 条调用', run.steps[2].calls.length === 1, 'calls=' + run.steps[2].calls.length)
  check('裁决步只拿到自己的 1 条调用', run.steps[3].calls.length === 1, 'calls=' + run.steps[3].calls.length)
  check('行动与推理同回合号仍是两个步骤', run.steps[1].turnNumber === 1 && run.steps[2].turnNumber === 1 && run.steps[1].turnId !== run.steps[2].turnId)
  check('步骤按开场→行动→推理→裁决排序', run.steps.map((step) => step.turnId).join(',') === 'opening-1,t-1,t-reason,t-verdict', run.steps.map((step) => step.turnId).join(','))
  check('其他 runId 的调用被过滤', !run.calls.some((call) => call.runId === 'r-other'))
  check('Run 总调用数包含未归因调用', run.calls.length === 7, 'calls=' + run.calls.length)

  console.log('\n── 2. 未归因调用不丢弃 ──')
  const unattributedRun = buildRunJournal({
    runId: 'r-un',
    turns: [makeTurn('u-1', 1, 'turn')],
    calls: [makeCall('u-1', 'turn'), makeCall('ghost', 'stream-error'), makeCall('', 'noop')],
  })
  check('未知/空 turnId 进入 unattributedCalls', unattributedRun.unattributedCalls.length === 2, 'n=' + unattributedRun.unattributedCalls.length)
  check('未归因调用仍保留在 Run.calls', unattributedRun.calls.length === 3, 'n=' + unattributedRun.calls.length)
  check('未归因调用不会伪造步骤', unattributedRun.steps.length === 1, 'n=' + unattributedRun.steps.length)
  check('JSON 导出保留未归因调用', exportRunJournal(unattributedRun, 'json').includes('ghost'))
  check('时间线不把未归因调用当作步骤', toHumanTimeline(unattributedRun).every((row) => row.turnId !== 'ghost'))
  check('未归因调用没有对应回合时仍保留原始 stage', unattributedRun.unattributedCalls.some((call) => call.stage === 'stream-error'))

  console.log('\n── 3. 非 LLM 事件 / global 事件 ──')
  const eventRun = buildRunJournal({
    runId: 'r-ev',
    turns: [makeTurn('e-1', 1, 'turn')],
    events: [
      { turnId: 'e-1', ts: '2026-11-16T10:00:00.000Z', kind: 'confirm_claim', label: '确认主张' },
      { ts: '2026-11-16T10:00:01.000Z', kind: 'branch', label: '从回合 1 分支' },
    ],
  })
  check('带 turnId 的事件归入步骤', eventRun.steps[0].events.length === 1)
  check('无 turnId 的事件进入 globalEvents', eventRun.globalEvents.length === 1)
  check('global 事件不丢 kind', eventRun.globalEvents[0].kind === 'branch')
  check('时间线显示步骤事件标签', toHumanTimeline(eventRun)[0].line.includes('事件:确认主张'), toHumanTimeline(eventRun)[0].line)

  console.log('\n── 4. 变化胶囊只来自 stateDiff ──')
  const capsules = buildChangeCapsules(diff)
  check('警戒 0→1', capsules.includes('警戒 0→1'), capsules.join('|'))
  check('证据 +1', capsules.includes('证据 +1'), capsules.join('|'))
  check('NPC 老周→戒备', capsules.includes('老周→戒备'), capsules.join('|'))
  check('结局 win', capsules.includes('结局 win'), capsules.join('|'))
  check('线索 +1', capsules.includes('线索 +1'), capsules.join('|'))
  check('地点 拉面馆→后巷', capsules.includes('地点 拉面馆→后巷'), capsules.join('|'))
  check('笔记 +1', capsules.includes('笔记 +1'), capsules.join('|'))
  check('空 diff 不产出胶囊', buildChangeCapsules([]).length === 0)
  check('undefined diff 不产出胶囊', buildChangeCapsules(undefined).length === 0)
  const extraCapsules = buildChangeCapsules([
    { path: 'evidence.ev-2.discovered', kind: 'changed', before: false, after: true },
    { path: 'suspicions[0]', kind: 'added', after: { text: '疑点' } },
    { path: 'npcs[0].attitude', kind: 'changed', label: '老王', before: '配合', after: '敌对' },
  ])
  check('证据 discovered 布尔翻转 → 证据 +1', extraCapsules.includes('证据 +1'), extraCapsules.join('|'))
  check('疑点 +1', extraCapsules.includes('疑点 +1'), extraCapsules.join('|'))
  check('npcs 索引路径使用 label 命名', extraCapsules.includes('老王→敌对'), extraCapsules.join('|'))
  check('时间线变化与胶囊同源', toHumanTimeline(run).find((row) => row.turnId === 't-1')!.changes.includes('警戒 0→1'))

  console.log('\n── 5. 因果时间线字段 ──')
  const rows = toHumanTimeline(run)
  const actionRow = rows.find((row) => row.turnId === 't-1')!
  check('时间线行数等于步骤数', rows.length === 4, 'rows=' + rows.length)
  check('时间线包含 turnId', actionRow.line.includes('turnId=t-1'), actionRow.line)
  check('时间线包含行动原文', actionRow.line.includes('行动:检查拉面馆后厨'), actionRow.line)
  check('时间线包含正文摘要', actionRow.line.includes('正文:你俯下身检查灶台'), actionRow.line)
  check('时间线包含变化胶囊', actionRow.line.includes('变化:警戒 0→1'), actionRow.line)
  check('时间线包含调用次数/耗时', actionRow.line.includes('调用 2 次 / 300ms'), actionRow.line)
  check('时间线 stepType 图标正确', actionRow.icon === '🔍' && rows[0].icon === '🎬')
  check('时间线标签含回合号', actionRow.label === '探索 #1', actionRow.label)
  check('推理步骤标签为推理', rows.find((row) => row.turnId === 't-reason')!.label === '推理 #1')
  check('formatDuration 毫秒', formatDuration(500) === '500ms')
  check('formatDuration 秒', formatDuration(1500) === '1.5s')
  check('formatDuration 分钟', formatDuration(65_000) === '1m5s')
  check('正文摘要截断到 80 字', summarizeRun(run).stepCount === 4 && toHumanTimeline(run).every((row) => row.bodySummary.length <= 81))

  console.log('\n── 6. summarizeRun KPI ──')
  const summaryCalls: JournalCall[] = [
    makeCall('s-1', 'turn', { durationMs: 100, tokenUsage: { promptTokens: 10, completionTokens: 20, cachedTokens: 5, totalTokens: 30 } }),
    makeCall('s-2', 'turn', { durationMs: 300, tokenUsage: { promptTokens: 20, completionTokens: 40, cachedTokens: 5, totalTokens: 60 } }),
    makeCall('s-2', 'turn', { durationMs: 50, ok: false, attempt: 2, tokenUsage: { promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0 } }),
  ]
  const summaryRun = buildRunJournal({
    runId: 'r-summary',
    manifest: { ...manifest, runId: 'r-summary' },
    turns: [makeTurn('s-1', 1, 'turn'), makeTurn('s-2', 2, 'turn')],
    calls: summaryCalls,
  })
  const summary = summarizeRun(summaryRun)
  check('KPI 总耗时', summary.totalDurationMs === 450, String(summary.totalDurationMs))
  check('KPI 调用数', summary.callCount === 3, String(summary.callCount))
  check('KPI 峰值步骤', summary.peakStep?.turnId === 's-2' && summary.peakStep.durationMs === 350, JSON.stringify(summary.peakStep))
  check('KPI token 输入', summary.tokenUsage.promptTokens === 30, String(summary.tokenUsage.promptTokens))
  check('KPI token 输出', summary.tokenUsage.completionTokens === 60, String(summary.tokenUsage.completionTokens))
  check('KPI token 缓存', summary.tokenUsage.cachedTokens === 10, String(summary.tokenUsage.cachedTokens))
  check('KPI token 总量', summary.tokenUsage.totalTokens === 90, String(summary.tokenUsage.totalTokens))
  check('KPI 缓存命中率', Math.abs(summary.tokenUsage.cacheHitRate - 1 / 3) < 0.0001, String(summary.tokenUsage.cacheHitRate))
  check('KPI 重试数', summary.retryCount === 1, String(summary.retryCount))
  check('KPI 失败调用数', summary.failedCallCount === 1, String(summary.failedCallCount))
  check('KPI 模型指纹', summary.model === 'test-model' && summary.provider === 'test-provider')
  check('KPI prompt/schema/拓扑指纹', summary.promptHash === 'prompt-hash' && summary.schemaHash === 'schema-hash' && summary.topologyHash === 'topology-hash')
  check('KPI 回合/步骤数', summary.turnCount === 2 && summary.stepCount === 2)
  check('空 Run 没有峰值步骤', summarizeRun(buildRunJournal({ runId: 'r-empty-kpi' })).peakStep === null)
  // 第 5 批 B20：调用层永远写 attempt=1，以前重试数恒为 0、Token 恒为 0
  const repairRun = buildRunJournal({
    runId: 'r-repair-kpi',
    manifest: { ...manifest, runId: 'r-repair-kpi' },
    turns: [makeTurn('k-1', 1, 'turn')],
    calls: [
      makeCall('k-1', 'turn', { tokenUsage: undefined }),
      makeCall('k-1', 'turn', { kind: 'format-repair', promptId: 'format-repair', tokenUsage: undefined }),
      makeCall('k-1', 'state_sync', { tokenUsage: undefined }),
      makeCall('k-1', 'turn', { tokenUsage: undefined }),
    ],
  })
  const repairKpi = summarizeRun(repairRun)
  check('B20 格式修复调用 + 同回合同阶段再次出现的主调用都算重试（State-Sync 不算）', repairKpi.retryCount === 2, String(repairKpi.retryCount))
  check('B20 没有任何用量时标记为未统计', repairKpi.tokenUsage.recorded === false)
  check('B20 导出复盘里 Token 写「未统计」而不是 0', exportRunJournal(repairRun, 'markdown').includes('| Token | 未统计'))
  check('B20 有用量时照常统计', summary.tokenUsage.recorded === true && exportRunJournal(summaryRun, 'markdown').includes('| Token | 输入 30'))

  console.log('\n── 7. 状态徽章 / 废局过滤 ──')
  const winRun = makeStatusRun('win', 1)
  const wrongRun = makeStatusRun('lose_wrong_target', 1)
  const insufficientRun = makeStatusRun('lose_insufficient', 1)
  const socialRun = makeStatusRun('social_fail', 1)
  const playingRun = makeStatusRun(null, 2)
  const abandonedRun = makeStatusRun(null, 0)
  check('win 状态', winRun.status === 'win', winRun.status)
  check('lose_wrong_target 状态', wrongRun.status === 'lose_wrong_target', wrongRun.status)
  check('lose_insufficient 状态', insufficientRun.status === 'lose_insufficient', insufficientRun.status)
  check('social_fail 状态', socialRun.status === 'social_fail', socialRun.status)
  check('playing 状态', playingRun.status === 'playing', playingRun.status)
  check('abandoned 状态', abandonedRun.status === 'abandoned', abandonedRun.status)
  check('状态徽章文字', getStatusBadge('win').label.includes('破案') && STATUS_BADGES.lose_insufficient.label.includes('证据不足'))
  check('0 回合是废局', !isPlayableRun(abandonedRun))
  check('1 回合未入局试跑是废局', !isPlayableRun(makeStatusRun(null, 1)))
  check('2 回合进行中保留', isPlayableRun(playingRun))
  check('1 回合已完成结局保留', isPlayableRun(winRun))
  check('1 回合仍进行中仍是试跑', !isPlayableRun(makeStatusRun('playing', 1)))
  check('filterPlayableRuns 过滤 0/1 回合废局', filterPlayableRuns([abandonedRun, makeStatusRun(null, 1), makeStatusRun('playing', 1), playingRun, winRun]).length === 2)

  console.log('\n── 8. formatCallForDisplay 可读块 ──')
  const display = formatCallForDisplay(calls[0])
  check('格式化含 System 块', display.includes('【System】'), display)
  check('格式化含 User 块', display.includes('【User】'), display)
  check('格式化保留真实换行', display.includes('第一段\n  第二段'), JSON.stringify(display))
  check('格式化不输出字面量 \\n', !display.includes('\\n'), JSON.stringify(display))
  check('格式化有多行而不是一坨', display.split('\n').length > 8, 'lines=' + display.split('\n').length)
  check('工具名单独高亮', display.includes('▸ submit_turn'), display)
  check('工具参数逐项展示', display.includes('  body: 正文内容') && display.includes('  options: ["A","B"]'), display)
  check('回复正文单独成块', display.includes('【回复正文】') && display.includes('回复正文'))
  const noRequest = formatCallForDisplay({ ...calls[0], request: undefined })
  check('无请求快照时给出明确提示', noRequest.includes('【请求】(无消息)'), noRequest)

  const requestOnly = formatRequestForDisplay(calls[0])
  check('发送给模型不含调用元信息', !requestOnly.includes('【调用】') && !requestOnly.includes('【参数】'), requestOnly)
  const withReasoning = { ...calls[0], response: { ...calls[0].response, reasoning: '思考内容' } }
  const responseDisplay = formatResponseForDisplay(withReasoning)
  check('思考在回复正文之前', responseDisplay.indexOf('【思考】') >= 0 && responseDisplay.indexOf('【思考】') < responseDisplay.indexOf('【回复正文】'), responseDisplay)
  const toolDisplay = formatToolCallsForDisplay(calls[0])
  check('工具调用可独立成块', toolDisplay.includes('▸ submit_turn') && toolDisplay.includes('body: 正文内容'), toolDisplay)

  console.log('\n── 9. 导出 / round-trip ──')
  const json = exportRunJournal(run, 'json')
  const parsed = JSON.parse(json) as typeof run
  check('JSON 导出可解析', parsed.runId === 'r-1')
  check('JSON 导出保留 calls', parsed.calls.length === run.calls.length)
  check('JSON 导出保留 turns', parsed.turns.length === run.turns.length)
  check('JSON 导出保留 steps', parsed.steps.length === run.steps.length)
  check('JSON 导出 round-trip 全等', JSON.stringify(parsed) === JSON.stringify(run))
  check('JSON 导出保留原始 request', parsed.calls[0].request?.messages[0].content === '系统提示')
  const markdown = exportRunJournal(run, 'markdown')
  check('markdown 有人话标题', markdown.startsWith('# Run 复盘'), markdown.slice(0, 40))
  check('markdown 有 KPI 段', markdown.includes('## KPI') && markdown.includes('总耗时'))
  check('markdown 有因果时间线', markdown.includes('## 因果时间线') && markdown.includes('turnId=t-1'))
  check('markdown 有状态变化段', markdown.includes('## 状态变化') && markdown.includes('警戒 0→1'))
  check('markdown 有调用明细', markdown.includes('## 调用明细') && markdown.includes('【调用】'))
  check('markdown 不输出原始 JSON 墙', !markdown.includes('"messages":') && !markdown.includes('"request":'))
  check('markdown 含未归因调用小节', markdown.includes('### 未归因调用'))
  const markdownNoUnattributed = exportRunJournal(eventRun, 'markdown')
  check('没有未归因调用时不输出空小节', !markdownNoUnattributed.includes('### 未归因调用'))

  console.log('\n── 10. 重复调用 / 同 turnId 回合 / 多 Run ──')
  const duplicateRun = buildRunJournal({
    runId: 'r-dup',
    turns: [makeTurn('d-1', 1, 'turn')],
    calls: [makeCall('d-1', 'turn'), makeCall('d-1', 'turn', { attempt: 2 })],
  })
  check('同 turnId 重复调用全部保留', duplicateRun.steps[0].calls.length === 2, String(duplicateRun.steps[0].calls.length))
  check('重复调用计入总调用数', duplicateRun.calls.length === 2)
  check('重复调用计入重试数', summarizeRun(duplicateRun).retryCount === 1)
  const duplicateTurnRun = buildRunJournal({
    runId: 'r-dup-turn',
    turns: [
      makeTurn('x-1', 1, 'turn', { action: '旧行动', ts: '2026-11-16T10:00:00.000Z' }),
      makeTurn('x-1', 1, 'turn', { action: '新行动', ts: '2026-11-16T10:00:05.000Z' }),
    ],
  })
  check('同 turnId 回合以后写为准', duplicateTurnRun.steps[0].turn?.action === '新行动', duplicateTurnRun.steps[0].turn?.action)
  check('同 turnId 回合只产生一个步骤', duplicateTurnRun.steps.length === 1)
  const mismatchedManifest = buildRunJournal({ runId: 'r-x', manifest: { ...manifest, runId: 'r-y' } })
  check('manifest runId 不匹配时归 null', mismatchedManifest.manifest === null)
  const filteredRun = buildRunJournal({
    runId: 'r-filter',
    calls: [makeCall('f-1', 'turn'), makeCall('f-2', 'turn', { runId: 'r-other' })],
    turns: [makeTurn('f-1', 1, 'turn')],
  })
  check('多 Run 输入按 runId 过滤', filteredRun.calls.length === 1 && filteredRun.calls[0].turnId === 'f-1')
  check('多 Run 输入不影响步骤', filteredRun.steps.length === 1)
  check('空输入构建空 Run', buildRunJournal({ runId: 'r-empty' }).calls.length === 0)
  check('空 Run 状态为 abandoned', buildRunJournal({ runId: 'r-empty' }).status === 'abandoned')

  console.log('\n── 指认失败步骤 ──')
  const failedAccusationRun = buildRunJournal({
    runId: 'r-rebound',
    turns: [
      makeTurn('t-1', 1, 'turn', { ts: '2026-11-16T10:00:00.000Z' }),
      makeTurn('rebound-1', 2, 'failed_accusation', {
        action: '指认失败 · 后巷的陌生人',
        body: '老周把登记本往回一抽：「这话可不能乱讲。」',
        ts: '2026-11-16T10:01:00.000Z',
      }),
      makeTurn('t-2', 3, 'turn', { ts: '2026-11-16T10:02:00.000Z' }),
    ],
  })
  const reboundRows = toHumanTimeline(failedAccusationRun)
  check('指认失败有独立步骤', failedAccusationRun.steps.some((step) => step.stepType === 'failed_accusation'))
  check('指认失败标签为「指认失败」', reboundRows.some((row) => row.label === '指认失败'))
  check('指认失败排在探索之后、后续回合之前', reboundRows.map((row) => row.stepType).join(',') === 'turn,failed_accusation,turn')
  const reboundStageRun = buildRunJournal({
    runId: 'r-rebound-stage',
    calls: [makeCall('rb-1', 'accusation_rebound')],
  })
  check('只有回弹调用时也能推断步骤类型', reboundStageRun.unattributedCalls.length === 1)

  console.log('\n── 分支继承与复盘过滤 ──')
  const parentBundle = {
    calls: [
      makeCall('t1', 'turn', { startedAt: '2026-11-16T10:00:00.000Z', runId: 'run-parent' }),
      makeCall('t2', 'turn', { startedAt: '2026-11-16T11:00:00.000Z', runId: 'run-parent' }),
    ],
    turns: [
      makeTurn('t1', 1, 'turn', { runId: 'run-parent', ts: '2026-11-16T10:00:00.000Z' }),
      makeTurn('t2', 2, 'turn', { runId: 'run-parent', ts: '2026-11-16T11:00:00.000Z' }),
    ],
    events: [
      { kind: 'branch', label: '父分支', runId: 'run-parent', ts: '2026-11-16T09:00:00.000Z' } as JournalEvent,
    ],
  }
  const inherited = inheritJournalForRun(parentBundle, '2026-11-16T10:30:00.000Z', 'run-child')
  check('继承保留分叉点之前的调用与回合', inherited.calls.length === 1 && inherited.turns.length === 1)
  check('分叉点之后的记录不继承', !inherited.turns.some((turn) => turn.turnId === 't2'))
  check('继承记录改成新 runId', inherited.calls.every((call) => call.runId === 'run-child') && inherited.turns.every((turn) => turn.runId === 'run-child'))
  check('继承事件同步 runId', inherited.events[0]?.runId === 'run-child')
  const inheritedRun = buildRunJournal({ runId: 'run-child', calls: inherited.calls, turns: inherited.turns, events: inherited.events })
  check('复盘按新 runId 能读到继承回合', inheritedRun.turns.length === 1 && inheritedRun.steps.length === 1)
  const rebased = rebaseJournalRunId(parentBundle, 'run-fixed')
  check('旧记录可在读入时统一改写 runId', rebased.calls.every((call) => call.runId === 'run-fixed') && rebased.turns.every((turn) => turn.runId === 'run-fixed') && rebased.events.every((event) => event.runId === 'run-fixed'))
  const rebasedRun = buildRunJournal({ runId: 'run-fixed', calls: rebased.calls, turns: rebased.turns, events: rebased.events })
  check('改写后复盘能读到全部回合', rebasedRun.turns.length === 2)

  console.log('\n========== 结果: ' + passed + ' 通过 / ' + failed + ' 失败 ==========')
  if (failed > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
