/**
 * V4 流式 body 提取 + State-Sync 纯逻辑测试。
 * 运行:npx tsx scripts/v4-stream-test.ts
 */

import assert from 'node:assert/strict'
import { createBodyStreamExtractor, createStringFieldStreamExtractor, extractStringField } from '../src/game/runtime/stream-extract'
import { createInlineThinkingSplitter, splitInlineThinking, stripInlineThinking } from '../src/game/engine/inline-thinking'
import {
  __setChatTransportForTest,
  anthropicMaxTokensGuess,
  chatCompletion,
  classifyFinishReason,
  describeHttpFailure,
  LlmCallError,
  modelRejectsTemperature,
  parseOpenAiResponse,
} from '../src/game/runtime/llm-http'
import type { LlmConfig, LlmModel, LlmSnapshot } from '../src/config'
import { callStage } from '../src/game/runtime/llm-client'
import type { JournalCall } from '../src/game/governance/journal'
import {
  auditTurnSubmission,
  buildStateSyncMessages,
  parseStateSyncResult,
  type StateSyncEvidenceCandidate,
  type StateSyncInput,
  type StateSyncNpcCandidate,
} from '../src/game/engine/state-sync'

let assertions = 0
function ok(value: unknown, message: string): void {
  assert.ok(value, message)
  assertions++
  console.log('  ✅ ' + message)
}
function eq(actual: unknown, expected: unknown, message: string): void {
  assert.equal(actual, expected, message)
  assertions++
  console.log('  ✅ ' + message)
}
function deepEqual(actual: unknown, expected: unknown, message: string): void {
  assert.deepEqual(actual, expected, message)
  assertions++
  console.log('  ✅ ' + message)
}

function feed(extractor: ReturnType<typeof createBodyStreamExtractor>, chunks: string[]): string {
  let out = ''
  for (const chunk of chunks) out += extractor.push(chunk)
  return out + extractor.finish()
}

const evidence: StateSyncEvidenceCandidate[] = [
  { id: 'ev-lens', title: '灯塔透镜上的新鲜折痕', evidence: '透镜被人转动过', aliases: ['透镜折痕'] },
  { id: 'ev-log', title: '值班日志缺页', evidence: '有人撕走记录', alias: '日志缺页' },
]
const npcs: StateSyncNpcCandidate[] = [
  { id: 'npc-chen', name: '老陈' },
  { id: 'npc-cheng', name: '程砚' },
]

function baseInput(patch: Partial<StateSyncInput> = {}): StateSyncInput {
  return {
    body: '你环顾四周。',
    hasSubmitTurn: true,
    unlockedEvidenceIds: [],
    npcDeltas: [],
    riskDelta: null,
    availableEvidence: evidence,
    npcs,
    riskRules: [{ text: '保护区' }, { text: '威胁或破坏现场', keywords: ['砸窗'] }],
    discoveredEvidenceIds: [],
    ...patch,
  }
}

async function main() {
  console.log('========== V4 流式提取 / State-Sync 测试 ==========\n')

  console.log('── A. body 流式提取 ──')
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{"body":"你好"}'), '你好', 'A1 基本 body 提取')
    ok(ex.done, 'A2 body 闭合后 done=true')
    eq(ex.body, '你好', 'A3 body getter 保留完整正文')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{"options":["调查"],"body":"正文"}'), '正文', 'A4 body 不是第一个字段')
    ok(ex.done, 'A5 后置 body 结束后停止')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{ "body" :  " 前后空格 " }'), ' 前后空格 ', 'A6 字段前后空白不影响')
  }
  {
    const text = '雨夜,灯塔的铜门在风里轻响。'
    const ex = createBodyStreamExtractor()
    const raw = JSON.stringify({ body: text })
    const out = feed(ex, [...raw])
    eq(out, text, 'A7 中文逐字符流式提取')
    eq(ex.body, text, 'A8 中文逐字符累计一致')
  }
  {
    const text = '他说:"别动"'
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [...JSON.stringify({ body: text })]), text, 'A9 转义双引号')
  }
  {
    const text = 'C:\\tmp\\x'
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [...JSON.stringify({ body: text })]), text, 'A10 转义反斜杠')
  }
  {
    const text = '第一行\n第二行\t结束'
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [...JSON.stringify({ body: text })]), text, 'A11 换行与制表符')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [String.raw`{"body":"\u4F60\u597D"}`]), '你好', 'A12 Unicode 转义解码')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [String.raw`{"body":"\uD83D\uDE00"}`]), '😀', 'A13 Unicode 代理对')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [JSON.stringify({ body: '😀' })]), '😀', 'A14 原始 emoji')
  }
  {
    const ex = createBodyStreamExtractor()
    const raw = JSON.stringify({ body: '正文', options: ['不应输出'] })
    const split = raw.indexOf('"正文"') + '"正文"'.length
    const out = ex.push(raw.slice(0, split))
    ex.push(raw.slice(split))
    eq(out, '正文', 'A15 body 后字段不进入正文')
    ok(ex.done, 'A16 body 结束后后续字段被忽略')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{"body":"半截正文'), '半截正文', 'A17 JSON 未闭合仍产出已解码正文')
    eq(ex.done, false, 'A18 未闭合时 done=false')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{"body":123}'), '', 'A19 body 非字符串不输出')
    ok(ex.done, 'A20 body 非字符串时停止提取')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('{"options":["a"]}'), '', 'A21 缺 body 时为空')
    ok(ex.done, 'A22 根对象闭合时结束')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(ex.push('not json'), '', 'A23 非法 JSON 不抛异常')
    ok(ex.done, 'A24 非法 JSON 安全停止')
  }
  {
    const ex = createBodyStreamExtractor()
    const raw = String.raw`{"meta":{"body":"假的"},"list":[1,{"x":"}"}],"body":"真的"}`
    eq(feed(ex, [...raw]), '真的', 'A25 嵌套 body/特殊字符不误判')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [String.raw`{"bo\u0064y":"解码 key"}`]), '解码 key', 'A26 字段名转义后仍识别 body')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, ['{"body":"a\\', 'nb"}']), 'a\nb', 'A27 转义序列在片段边界切断')
  }
  {
    const ex = createBodyStreamExtractor()
    eq(feed(ex, [String.raw`{"body":"\uD83D`, String.raw`\uDE00"}`]), '😀', 'A28 代理对在片段边界切断')
  }
  {
    const a = createBodyStreamExtractor()
    const b = createBodyStreamExtractor()
    const rawA = JSON.stringify({ options: ['A'], body: '甲' })
    const rawB = JSON.stringify({ body: '乙', options: ['B'] })
    let outA = ''
    let outB = ''
    for (let i = 0; i < Math.max(rawA.length, rawB.length); i++) {
      if (i < rawA.length) outA += a.push(rawA[i])
      if (i < rawB.length) outB += b.push(rawB[i])
    }
    eq(outA, '甲', 'A29 多 tool call 提取器彼此隔离(A)')
    eq(outB, '乙', 'A30 多 tool call 提取器彼此隔离(B)')
  }
  {
    const ex = createStringFieldStreamExtractor('options')
    eq(ex.push('{"body":"x","options":"y"}'), 'y', 'A31 可提取其他字段')
  }
  ok(extractStringField('{"body":"完整"}', 'body') === '完整', 'A32 完整 JSON 兜底')
  ok(extractStringField('{"body":"半截', 'body') === '半截', 'A33 半截 JSON 兜底')
  ok(extractStringField('{"body":123}', 'body') === null, 'A34 非字符串字段返回 null')
  ok(extractStringField('{"options":["a"],"body":"x"}', 'options') === null, 'A35 非字符串目标字段返回 null')
  ok(extractStringField('not json', 'body') === null, 'A36 完全无 body 的坏 JSON 返回 null')
  ok(extractStringField('{"body":123', 'body') === null, 'A37 非字符串 body 的坏 JSON 返回 null')

  console.log('\n── B. State-Sync 审计 ──')
  {
    const issues = auditTurnSubmission(baseInput({ body: '', hasSubmitTurn: true }))
    ok(issues.some((item) => item.code === 'empty_body'), 'B1 空 body 触发 empty_body')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你环顾四周。', hasSubmitTurn: false }))
    ok(issues.some((item) => item.code === 'missing_submit_turn'), 'B2 无 submit_turn 触发补全')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你注意到灯塔透镜上的新鲜折痕,便拍下照片。' }))
    ok(issues.some((item) => item.code === 'missing_unlocked_evidence' && item.evidenceId === 'ev-lens'), 'B3 标题出现但未解锁证据')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你想起那道透镜折痕,心里一沉。' }))
    ok(issues.some((item) => item.code === 'missing_unlocked_evidence' && item.evidenceId === 'ev-lens'), 'B4 别名出现但未解锁证据')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你注意到灯塔透镜上的新鲜折痕。', unlockedEvidenceIds: ['ev-lens'] }))
    ok(!issues.some((item) => item.code === 'missing_unlocked_evidence' && item.evidenceId === 'ev-lens'), 'B5 已提交 unlockedEvidenceIds 不报缺失')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你注意到灯塔透镜上的新鲜折痕。', discoveredEvidenceIds: ['ev-lens'] }))
    ok(!issues.some((item) => item.code === 'missing_unlocked_evidence' && item.evidenceId === 'ev-lens'), 'B6 已发现证据不重复要求解锁')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '老陈的态度明显变得警惕,他退后了半步。' }))
    ok(issues.some((item) => item.code === 'missing_npc_delta' && item.npcId === 'npc-chen'), 'B7 NPC 态度变化但 npcDeltas 为空')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '老陈的态度明显变得警惕。', npcDeltas: [{ npcId: 'npc-chen', attitude: 'guarded' }] }))
    ok(!issues.some((item) => item.code === 'missing_npc_delta'), 'B8 有 npcDeltas 时不报缺失')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你抄起椅子砸向窗户,玻璃碎了一地。' }))
    ok(issues.some((item) => item.code === 'missing_risk_delta'), 'B9 明确危险行为但 riskDelta 缺失')
  }
  {
    const issues = auditTurnSubmission(baseInput({ body: '你抄起椅子砸向窗户。', riskDelta: { delta: 1, reason: '破坏现场' } }))
    ok(!issues.some((item) => item.code === 'missing_risk_delta'), 'B10 有 riskDelta 时不报缺失')
  }
  {
    deepEqual(auditTurnSubmission(baseInput()), [], 'B11 干净正文返回空 audit')
  }

  console.log('\n── C. State-Sync 请求 / 解析 ──')
  {
    const messages = buildStateSyncMessages(baseInput({
      body: '正文',
      discoveredEvidenceIds: ['ev-log'],
      availableEvidence: [...evidence, { id: 'ev-extra', title: '额外证据', evidence: '内容' }],
    }))
    eq(messages.length, 2, 'C1 sync 请求只有 system+user 两条')
    ok(messages[0].role === 'system' && messages[0].content.includes('不改写'), 'C2 system 明确不改写正文')
    const payload = JSON.parse(messages[1].content) as Record<string, unknown>
    deepEqual(Object.keys(payload).sort(), ['body', 'currentLocationId', 'discoveredEvidenceIds', 'locations', 'npcs', 'playerInput', 'protectedActions', 'triggers', 'undiscoveredEvidence'], 'C3 sync 上下文只含允许字段')
    const firstCandidate = (payload.undiscoveredEvidence as Array<Record<string, unknown>>)[0] ?? {}
    ok(!('alias' in firstCandidate) && Array.isArray(firstCandidate.aliases), 'C3b 候选证据只带 aliases，不再重复 alias')
    ok(!messages[1].content.includes('worldTruth') && !messages[1].content.includes('verdictSpec'), 'C4 不夹带完整蓝图/判据')
    const ids = (payload.undiscoveredEvidence as Array<{ id: string }>).map((item) => item.id)
    ok(!ids.includes('ev-log'), 'C5 已发现证据不进入未解锁候选')
    ok(ids.includes('ev-extra'), 'C6 未解锁证据进入候选')
    deepEqual((payload.npcs as Array<{ id: string }>).map((item) => item.id), ['npc-chen', 'npc-cheng'], 'C7 NPC 只传候选运行态')
  }
  const allowed = { evidenceIds: evidence.map((item) => item.id), npcIds: npcs.map((item) => item.id), locationIds: ['loc-1', 'loc-2'] }
  {
    const raw = JSON.stringify({
      unlockedEvidenceIds: ['ev-lens', 'ev-lens', 'ev-unknown'],
      options: ['一', '二', '三', '四', '五', ''],
      npcDeltas: [
        { npcId: 'npc-chen', attitude: 'guarded', reason: '被追问' },
        { npcId: 'npc-unknown', attitude: 'hostile' },
      ],
      riskDelta: { delta: 9, reason: '破坏现场' },
      unknownField: '忽略',
    })
    const patch = parseStateSyncResult(raw, allowed)
    ok(!!patch, 'C8 合法补丁可解析')
    deepEqual(patch?.unlockedEvidenceIds, ['ev-lens'], 'C9 未知/重复证据 ID 被过滤')
    deepEqual(patch?.options, ['一', '二', '三', '四'], 'C10 options 去重并最多 4 条')
    eq(patch?.npcDeltas.length, 1, 'C11 未知 NPC 丢弃')
    eq(patch?.npcDeltas[0]?.attitude, 'guarded', 'C12 attitude 保留')
    eq(patch?.riskDelta?.delta, 1, 'C14 riskDelta+9 夹到 +1')
  }
  {
    const patch = parseStateSyncResult('```json\n{"options":["A"]}\n```', allowed)
    deepEqual(patch?.options, ['A'], 'C15 Markdown 代码块可解析')
  }
  {
    const patch = parseStateSyncResult(JSON.stringify({ sceneLocationId: 'loc-2' }), allowed)
    eq(patch?.sceneLocationId, 'loc-2', 'C15b 合法移动地点可补')
    const invalid = parseStateSyncResult(JSON.stringify({ sceneLocationId: 'loc-unknown' }), allowed)
    eq(invalid?.sceneLocationId, undefined, 'C15c 未知地点丢弃')
  }
  {
    const patch = parseStateSyncResult(JSON.stringify({ riskDelta: { delta: -9, reason: '缓和' } }), allowed)
    eq(patch?.riskDelta?.delta, 0, 'C16 riskDelta-9 夹到 0（不可降）')
  }
  {
    const patch = parseStateSyncResult(JSON.stringify({ npcDeltas: [{ npcId: 'npc-chen', attitude: 'angry' }] }), allowed)
    eq(patch?.npcDeltas[0]?.attitude, undefined, 'C17 非法 attitude 丢弃')
    eq(patch?.npcDeltas.length, 0, 'C18 无有效字段的 NPC 补丁被丢弃')
  }
  {
    const patch = parseStateSyncResult(JSON.stringify({ unlockedEvidenceIds: 'ev-lens', options: 'A' }), allowed)
    deepEqual(patch, { unlockedEvidenceIds: [], options: [], npcDeltas: [], riskDelta: null }, 'C19 非法字段类型降级为空补丁')
  }
  eq(parseStateSyncResult('{bad json', allowed), null, 'C20 非法 JSON 返回 null')
  eq(parseStateSyncResult('{}', allowed), null, 'C21 无允许字段返回 null')
  eq(parseStateSyncResult('null', allowed), null, 'C22 非对象返回 null')
  eq(parseStateSyncResult('', allowed), null, 'C23 空串返回 null')

  await inlineThinkingTests()
  await streamRobustnessTests()
  await callRecordTests()
  ok(assertions >= 35, `断言数量 ${assertions} >= 35`)
  console.log(`\n========== 结果: ${assertions} 条断言通过 ==========`)
}

/** 把一组 SSE 事件做成可读流；chunks 按原样切分，用来模拟标签被拆在两个网络包里。 */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

function sseEvent(delta: Record<string, unknown>, finish: string | null = null): string {
  return 'data: ' + JSON.stringify({ choices: [{ delta, finish_reason: finish }] }) + '\n\n'
}

async function inlineThinkingTests(): Promise<void> {
  console.log('\n── D. 内联思考分流（<think> / <thought>） ──')
  {
    const splitter = createInlineThinkingSplitter()
    let text = ''
    let reasoning = ''
    for (const chunk of ['<thi', 'nk>凶手是', '老陈</th', 'ink>\n\n雨还在下。']) {
      const piece = splitter.push(chunk)
      text += piece.text
      reasoning += piece.reasoning
    }
    const tail = splitter.finish()
    text += tail.text
    reasoning += tail.reasoning
    eq(text, '雨还在下。', 'D1 标签跨 chunk：正文只剩故事，开头空行不外放')
    eq(reasoning, '凶手是老陈', 'D2 标签跨 chunk：思考完整进 reasoning')
  }
  {
    const splitter = createInlineThinkingSplitter()
    const first = splitter.push('他低声说：a <')
    eq(first.text, '他低声说：a ', 'D3 末尾的 `<` 先扣住，等下一个 chunk 决定')
    const second = splitter.push(' b，别信那张纸条。')
    eq(second.text, '< b，别信那张纸条。', 'D4 正文里合法的 `<` 照常放行')
    eq(splitter.finish().text, '', 'D5 没有残留')
  }
  {
    const splitter = createInlineThinkingSplitter()
    splitter.push('结尾是个小于号<')
    eq(splitter.finish().text, '<', 'D6 流结束时放出扣住的 `<`')
  }
  {
    const only = splitInlineThinking('<think>只有思考，模型还没写正文')
    eq(only.content, '', 'D7 只有思考没有正文：content 为空（不会把思考当正文）')
    eq(only.reasoning, '只有思考，模型还没写正文', 'D8 未闭合的思考仍归 reasoning')
  }
  {
    const r1 = splitInlineThinking('先想想：真凶是程砚。\n</think>\n\n灯塔的门开着。')
    eq(r1.content, '灯塔的门开着。', 'D9 R1 形态（只有闭标签）：闭标签前全部归思考')
    ok(r1.reasoning.includes('真凶是程砚'), 'D10 R1 形态思考进 reasoning')
  }
  {
    const thought = splitInlineThinking('<THOUGHT>草稿</THOUGHT>正文 <b>粗体</b> 1 < 2')
    eq(thought.content, '正文 <b>粗体</b> 1 < 2', 'D11 <thought> 大小写不敏感，其它尖括号原样保留')
    eq(stripInlineThinking('没有任何标签 a<b'), '没有任何标签 a<b', 'D12 无标签时原样返回')
  }
  {
    const parsed = parseOpenAiResponse({ choices: [{ message: { content: '<think>审查结论:FAIL 草稿</think>审查结论:PASS\n修改意见:', reasoning: 'OpenRouter 思考' }, finish_reason: 'stop' }] })
    eq(parsed.content, '审查结论:PASS\n修改意见:', 'D13 非流式响应：内联思考不进 content')
    ok(String(parsed.reasoning).includes('OpenRouter 思考') && String(parsed.reasoning).includes('草稿'), 'D14 非流式响应：message.reasoning 与内联思考都进 reasoning')
  }

  const originalFetch = globalThis.fetch
  // 浏览器流式路径：Node 直连模式的环境变量会把请求改走非流式，测试期间先拿掉
  const savedEnv = { endpoint: process.env.LLM_ENDPOINT, model: process.env.LLM_MODEL }
  delete process.env.LLM_ENDPOINT
  delete process.env.LLM_MODEL
  try {
    let streamedText = ''
    let streamedReasoning = ''
    globalThis.fetch = (async () => sseResponse([
      sseEvent({ reasoning: '路由器思考。' }),
      'data: ' + JSON.stringify({ choices: [{ delta: { content: '<th' } }] }) + '\n',
      '\n' + sseEvent({ content: 'ink>导演备忘：凶手是老陈</thi' }),
      sseEvent({ content: 'nk>雨夜，' }),
      sseEvent({ content: '门 < 窗。' }, 'stop'),
      'data: [DONE]\n\n',
    ])) as typeof fetch
    const result = await chatCompletion(
      [{ role: 'user', content: '测试' }],
      [],
      { silent: true, stage: 'epilogue' },
      {
        onText: (delta) => { streamedText += delta },
        onReasoning: (delta) => { streamedReasoning += delta },
      },
      { id: 'mock', name: 'mock', baseUrl: 'https://mock.invalid/v1', apiKey: 'k', models: [], protocol: 'openai', model: 'mock-model' },
    )
    eq(result.content, '雨夜，门 < 窗。', 'D15 流式：最终 content 不含思考')
    eq(streamedText, '雨夜，门 < 窗。', 'D16 流式：onText 从未收到思考片段')
    ok(!streamedText.includes('老陈'), 'D17 流式：实时正文不泄露真相')
    ok(String(result.reasoning).includes('路由器思考') && String(result.reasoning).includes('凶手是老陈'), 'D18 流式：delta.reasoning 与内联思考都进 reasoning')
    ok(streamedReasoning.includes('凶手是老陈'), 'D19 流式：内联思考走 onReasoning 回调')

    globalThis.fetch = (async () => sseResponse([
      sseEvent({ content: '<think>只想不写' }),
      sseEvent({ content: '</think>' }, 'stop'),
    ])) as typeof fetch
    const thinkingOnly = await chatCompletion(
      [{ role: 'user', content: '测试' }],
      [],
      { silent: true, stage: 'epilogue' },
      {},
      { id: 'mock', name: 'mock', baseUrl: 'https://mock.invalid/v1', apiKey: 'k', models: [], protocol: 'openai', model: 'mock-model' },
    )
    eq(thinkingOnly.content, null, 'D20 流式只有思考：content 为 null（按空返回处理，不当正文）')
  } finally {
    globalThis.fetch = originalFetch
    if (savedEnv.endpoint !== undefined) process.env.LLM_ENDPOINT = savedEnv.endpoint
    if (savedEnv.model !== undefined) process.env.LLM_MODEL = savedEnv.model
  }
}

/* ---------------- E. 第 5 批：流式解析 / 错误分类 / 参数 / Anthropic 流式 ---------------- */

interface FakeRequest {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

/** 假 fetch：按顺序返回响应；记录模型请求（/api/log 之类的日志请求直接回 OK，不记录）。 */
function fakeFetch(responses: Array<() => Response | Promise<Response>>, requests: FakeRequest[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('/api/log')) return new Response('OK', { status: 200 })
    let body: Record<string, unknown> = {}
    try { body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> } catch { body = {} }
    requests.push({ url, headers: { ...(init?.headers as Record<string, string> | undefined) }, body })
    const next = responses.shift()
    if (!next) throw new Error('没有更多假响应')
    return next()
  }) as typeof fetch
}

function textResponse(status: number, text: string, type: string): Response {
  return new Response(text, { status, headers: { 'Content-Type': type } })
}

function cfgFor(model: string, models: LlmModel[] = [], apiKey = 'sk-test'): LlmConfig {
  return { id: 'mock', name: 'mock', baseUrl: 'https://mock.invalid/v1', apiKey, models, protocol: 'openai', model }
}

async function expectCallError(run: () => Promise<unknown>): Promise<LlmCallError | null> {
  try {
    await run()
    return null
  } catch (error) {
    return error instanceof LlmCallError ? error : null
  }
}

async function streamRobustnessTests(): Promise<void> {
  console.log('\n── E. 第 5 批：流式解析健壮性 / 错误分类 / 参数 ──')
  const originalFetch = globalThis.fetch
  const savedEnv = { endpoint: process.env.LLM_ENDPOINT, model: process.env.LLM_MODEL }
  delete process.env.LLM_ENDPOINT
  delete process.env.LLM_MODEL
  const ask = [{ role: 'user' as const, content: '测试' }]
  try {
    // E1 CRLF 分隔的 SSE
    {
      const requests: FakeRequest[] = []
      globalThis.fetch = fakeFetch([() => sseResponse([
        'data: ' + JSON.stringify({ choices: [{ delta: { content: '雨夜，' } }] }) + '\r\n\r',
        '\ndata: ' + JSON.stringify({ choices: [{ delta: { content: '灯亮着。' }, finish_reason: 'stop' }] }) + '\r\n\r\n',
        'data: [DONE]\r\n\r\n',
      ])], requests)
      const result = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model'))
      eq(result.content, '雨夜，灯亮着。', 'E1 B2 \\r\\n\\r\\n 分隔（且被拆在两个包里）的事件照常解析')
    }
    // E2 最后一个事件后面没有空行：finish_reason=length 不能丢
    {
      globalThis.fetch = fakeFetch([() => sseResponse([
        sseEvent({ content: '半截' }),
        'data: ' + JSON.stringify({ choices: [{ delta: { content: '正文' }, finish_reason: 'length' }] }),
      ])], [])
      const result = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model'))
      ok(result.truncated === true && result.content === '半截正文', 'E2 B2 末尾没有空行的最后一段在流结束时也被解析（截断检测不失效）')
    }
    // E3 既没有 [DONE] 也没有 finish_reason：上游中途断开
    {
      globalThis.fetch = fakeFetch([() => sseResponse([sseEvent({ content: '后日谈写到一半' })])], [])
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'epilogue' }, {}, cfgFor('mock-model')))
      ok(error?.kind === 'interrupted', 'E3 B3 没有结束标记就结束 = 中途断开，按失败处理（不当成功的半截结果）')
      ok(error?.partial?.content === '后日谈写到一半', 'E3b B3 半截输出挂在错误上（只写进运行记录）')
    }
    // E4 流内 error 对象（代理在上游断开时也发这个）
    {
      globalThis.fetch = fakeFetch([() => sseResponse([
        sseEvent({ content: '开头' }),
        'data: ' + JSON.stringify({ error: { message: '与模型服务的连接中途断开（terminated），结果不完整' } }) + '\n\n',
      ])], [])
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
      ok(error?.kind === 'upstream' && error.message.includes('中途断开'), 'E4 B3/B4 流内 error 对象抛出可读原因')
    }
    // E5 HTTP 200 + JSON 错误体（中转余额不足）
    {
      globalThis.fetch = fakeFetch([() => textResponse(200, JSON.stringify({ error: { message: '额度不足，请充值' } }), 'application/json')], [])
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
      ok(!!error && error.message.includes('额度不足') && error.message.includes('余额或额度不足'), 'E5 B4 HTTP 200 的 JSON 错误体给出原因 + 人话提示')
    }
    // E6 finish_reason=content_filter
    {
      globalThis.fetch = fakeFetch([() => sseResponse([sseEvent({ content: '他举起了' }, 'content_filter'), 'data: [DONE]\n\n'])], [])
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
      ok(error?.kind === 'filtered' && error.message.includes('内容审核'), 'E6 B4 content_filter 结束说明是被审核拦下')
    }
    // E7 502 HTML 页面 / 401 / 余额
    {
      globalThis.fetch = fakeFetch([() => textResponse(502, '<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>', 'text/html')], [])
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
      ok(!!error && error.message.includes('LLM 请求失败 (502)') && error.message.includes('502 Bad Gateway') && error.message.includes('稍后重试'), 'E7 B14 HTML 的 502 不再是空详情')
      ok(describeHttpFailure(401, 'invalid api key').includes('Key 无效'), 'E7b B14 401 提示检查 Key')
      ok(describeHttpFailure(429, 'rate limited').includes('限流'), 'E7c B14 429 提示限流')
      ok(describeHttpFailure(402, '').includes('余额'), 'E7d B14 402 提示余额不足')
      ok(describeHttpFailure(502, '').includes('没有给出原因'), 'E7e B14 502 空详情也有人话')
      ok(describeHttpFailure(502, '代理转发失败: fetch failed · ENOTFOUND').includes('域名解析失败'), 'E7f B14 代理 fetch failed 带原因码时给出具体原因')
      ok(describeHttpFailure(400, 'max_tokens: 64000 > 32000').includes('输出上限'), 'E7g B6 max_tokens 超限提示去设置里调小输出上限')
    }
    // E8 浏览器底层 Failed to fetch
    {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        if (String(input).startsWith('/api/log')) return new Response('OK')
        throw new TypeError('Failed to fetch')
      }) as typeof fetch
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
      ok(error?.kind === 'network' && error.message.includes('本机的模型代理'), 'E8 B14 Failed to fetch 翻成「连不上本机代理」')
    }
    // E9 参数：温度 / 输出上限 / stream_options / usage
    {
      const requests: FakeRequest[] = []
      const done = () => sseResponse([
        sseEvent({ content: '好' }, 'stop'),
        'data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150, prompt_tokens_details: { cached_tokens: 100 } } }) + '\n\n',
        'data: [DONE]\n\n',
      ])
      globalThis.fetch = fakeFetch([done, done, done, done], requests)
      const plain = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('deepseek-chat'))
      await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('o4-mini'))
      await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('gpt-5', [{ id: 'gpt-5', maxTokens: 20000 }]))
      await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('deepseek-chat', [{ id: 'deepseek-chat', temperature: 0.2, maxTokens: 8192 }]))
      eq(requests[0].body.temperature, 0.7, 'E9 B5 普通模型没配置温度时沿用 0.7')
      ok(!('max_tokens' in requests[0].body), 'E9b B8 没配置输出上限时不发 max_tokens（不替玩家设上限）')
      ok(!('temperature' in requests[1].body), 'E9c B5 o 系列没配置温度时不发送 temperature')
      ok(!('temperature' in requests[2].body) && requests[2].body.max_completion_tokens === 20000 && !('max_tokens' in requests[2].body), 'E9d B5 gpt-5 不发温度，输出上限用 max_completion_tokens')
      ok(requests[3].body.temperature === 0.2 && requests[3].body.max_tokens === 8192, 'E9e B5/B8 模型条目上配置的温度与输出上限生效')
      ok((requests[0].body.stream_options as { include_usage?: boolean } | undefined)?.include_usage === true, 'E9f B20 流式请求带 stream_options.include_usage')
      ok(plain.usage?.promptTokens === 120 && plain.usage.completionTokens === 30 && plain.usage.cachedTokens === 100, 'E9g B20 解析最后一块的 usage')
      ok(modelRejectsTemperature('openai/o3') && modelRejectsTemperature('gpt-5-mini') && !modelRejectsTemperature('gpt-4o') && !modelRejectsTemperature('deepseek-chat'), 'E9h B5 不接受温度的型号识别')
    }
    // E10 端点不认 stream_options：去掉重试一次
    {
      const requests: FakeRequest[] = []
      globalThis.fetch = fakeFetch([
        () => textResponse(400, JSON.stringify({ error: { message: "Unrecognized request argument supplied: stream_options" } }), 'application/json'),
        () => sseResponse([sseEvent({ content: '好' }, 'stop'), 'data: [DONE]\n\n']),
      ], requests)
      const result = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, { ...cfgFor('strict-model'), baseUrl: 'https://strict.invalid/v1' })
      ok(result.content === '好' && requests.length === 2 && !('stream_options' in requests[1].body), 'E10 B20 不认 stream_options 的端点自动去掉后重试')
    }
    // E11 Key 清洗 / 全角字符
    {
      const requests: FakeRequest[] = []
      globalThis.fetch = fakeFetch([() => sseResponse([sseEvent({ content: '好' }, 'stop')])], requests)
      await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model', [], ' Bearer sk-clean\u200B\n'))
      eq(requests[0].headers['X-Api-Key'], 'sk-clean', 'E11 B16 发出去的 Key 去掉了 Bearer 前缀、零宽字符和换行')
      const before = requests.length
      const error = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model', [], 'sk-ａｂｃ')))
      ok(error?.kind === 'invalid_request' && error.message.includes('全角') && requests.length === before, 'E11b B16 Key 含全角字符：直接给人话提示，不发请求')
    }
    // E12 Anthropic 走流式：文本 / 思考 / 工具参数 / usage
    {
      const requests: FakeRequest[] = []
      const anthropicEvent = (event: string, data: Record<string, unknown>) => 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'
      globalThis.fetch = fakeFetch([() => sseResponse([
        anthropicEvent('message_start', { type: 'message_start', message: { usage: { input_tokens: 50, cache_read_input_tokens: 200, output_tokens: 1 } } }),
        anthropicEvent('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
        anthropicEvent('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先想想' } }),
        anthropicEvent('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }),
        anthropicEvent('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '门开着。' } }),
        anthropicEvent('content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu_1', name: 'submit_turn', input: {} } }),
        anthropicEvent('content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"body":"你推开' } }),
        anthropicEvent('content_block_delta', { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '门。","options":["A"]}' } }),
        anthropicEvent('ping', { type: 'ping' }),
        anthropicEvent('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 42 } }),
        anthropicEvent('message_stop', { type: 'message_stop' }),
      ])], requests)
      let toolText = ''
      const result = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, { onToolText: (delta) => { toolText += delta } }, cfgFor('claude-opus-4-1-20250805'))
      ok(requests[0].url === '/api/anthropic/messages' && requests[0].body.stream === true, 'E12 B7 Claude 走 Anthropic 流式（不再非流式等 5 分钟）')
      eq(requests[0].body.max_tokens, 32000, 'E12b B6 Opus 4.1 没配置时 max_tokens 取该型号上限 32000（不是写死 64000）')
      ok(result.content === '门开着。' && result.reasoning === '先想想', 'E12c B7 文本与思考分别进 content / reasoning')
      ok(result.toolCalls[0]?.name === 'submit_turn' && result.toolCalls[0]?.args.body === '你推开门。', 'E12d B7 工具参数按 input_json_delta 拼好')
      eq(toolText, '你推开门。', 'E12e B7 工具参数里的正文边生成边推给界面')
      ok(result.usage?.promptTokens === 250 && result.usage.completionTokens === 42 && result.usage.cachedTokens === 200, 'E12f B20 Anthropic usage（输入含缓存读）')
    }
    // E13 Anthropic max_tokens 超限：按报错里的上限降级重试；显式配置时不擅自改
    {
      const requests: FakeRequest[] = []
      const okStream = () => sseResponse([
        'data: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } }) + '\n\n',
        'data: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + '\n\n',
        'data: ' + JSON.stringify({ type: 'message_stop' }) + '\n\n',
      ])
      const tooBig = () => textResponse(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'max_tokens: 64000 > 8192, which is the maximum allowed number of output tokens for claude-next-mini' } }), 'application/json')
      globalThis.fetch = fakeFetch([tooBig, okStream, okStream], requests)
      const result = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('claude-next-mini'))
      ok(result.content === '好' && requests[0].body.max_tokens === 64000 && requests[1].body.max_tokens === 8192, 'E13 B6 未知型号 400 超限后按报错里的上限重试')
      await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('claude-next-mini'))
      eq(requests[2].body.max_tokens, 8192, 'E13b B6 试出来的上限按「端点+模型」记住，下次直接用')
      globalThis.fetch = fakeFetch([tooBig], [])
      const explicit = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('claude-other', [{ id: 'claude-other', maxTokens: 64000 }])))
      ok(explicit?.status === 400 && explicit.message.includes('输出上限'), 'E13c B6 玩家显式配置的输出上限超限：不擅自改，明确提示去调小')
      ok(anthropicMaxTokensGuess('claude-3-5-haiku-20241022') === 8192 && anthropicMaxTokensGuess('claude-sonnet-4-20250514') === 64000, 'E13d B6 已知型号的首次猜测')
    }
    // E14 Anthropic refusal / 中途断开
    {
      globalThis.fetch = fakeFetch([() => sseResponse([
        'data: ' + JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'refusal' } }) + '\n\n',
        'data: ' + JSON.stringify({ type: 'message_stop' }) + '\n\n',
      ])], [])
      const refusal = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('claude-sonnet-4')))
      ok(refusal?.kind === 'filtered', 'E14 B4 Anthropic refusal 按审核拦截处理')
      globalThis.fetch = fakeFetch([() => sseResponse([
        'data: ' + JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '写到一半' } }) + '\n\n',
      ])], [])
      const cut = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('claude-sonnet-4')))
      ok(cut?.kind === 'interrupted' && cut.partial?.content === '写到一半', 'E14b B3 Anthropic 没有 message_stop 就断开 = 中途断开')
    }
    // E15 空闲超时：有数据到达就续期；真正没数据才超时
    {
      const g2 = globalThis as { __GAME_REQUEST_TIMEOUT_MS__?: number }
      g2.__GAME_REQUEST_TIMEOUT_MS__ = 150
      try {
        const encoder = new TextEncoder()
        const slowStream = (signal: AbortSignal | null | undefined, chunks: string[], gapMs: number, hangAtEnd: boolean) => new Response(new ReadableStream<Uint8Array>({
          async start(controller) {
            signal?.addEventListener('abort', () => {
              try { controller.error(new DOMException('aborted', 'AbortError')) } catch { /* 已关闭 */ }
            })
            for (const chunk of chunks) {
              await new Promise((resolve) => setTimeout(resolve, gapMs))
              if (signal?.aborted) return
              controller.enqueue(encoder.encode(chunk))
            }
            if (!hangAtEnd) controller.close()
          },
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
        const pieces = ['一', '二', '三', '四', '五', '六', '七', '八'].map((text, index, all) => sseEvent({ content: text }, index === all.length - 1 ? 'stop' : null))
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).startsWith('/api/log')) return new Response('OK')
          return slowStream(init?.signal, pieces, 40, false)
        }) as typeof fetch
        const steady = await chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model'))
        eq(steady.content, '一二三四五六七八', 'E15 B17 一直有数据到达：总时长超过空闲超时也不中断（空闲计时会续期）')
        globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).startsWith('/api/log')) return new Response('OK')
          return slowStream(init?.signal, [sseEvent({ content: '开头' })], 10, true)
        }) as typeof fetch
        const idle = await expectCallError(() => chatCompletion(ask, [], { silent: true, stage: 'turn' }, {}, cfgFor('mock-model')))
        ok(idle?.kind === 'idle_timeout' && idle.message.includes('没有收到模型的任何数据') && idle.partial?.content === '开头', 'E15b B17 真正没有数据才超时，文案说的是「没有收到数据」，半截输出留给运行记录')
      } finally {
        delete g2.__GAME_REQUEST_TIMEOUT_MS__
      }
    }
    ok(classifyFinishReason('STOP') === 'ok' && classifyFinishReason('max_tokens') === 'length' && classifyFinishReason('SAFETY') === 'filtered', 'E16 B4 各家 finish_reason 写法归类')
  } finally {
    globalThis.fetch = originalFetch
    if (savedEnv.endpoint !== undefined) process.env.LLM_ENDPOINT = savedEnv.endpoint
    if (savedEnv.model !== undefined) process.env.LLM_MODEL = savedEnv.model
  }
}

/* ---------------- F. 第 5 批：调用记录（截断半截输出 / token 用量 / 模型快照） ---------------- */

async function callRecordTests(): Promise<void> {
  console.log('\n── F. 第 5 批：调用记录 ──')
  const calls: JournalCall[] = []
  const seenSnapshots: unknown[] = []
  __setChatTransportForTest(async (_messages, _tools, opts) => {
    seenSnapshots.push(opts.llmSnapshot ?? null)
    if (opts.stage === 'truth_generate') {
      return { content: '{"truth":"写到一半', reasoning: '思考', toolCalls: [], truncated: true, usage: { promptTokens: 10, completionTokens: 4096, cachedTokens: 0, totalTokens: 4106 } }
    }
    if (opts.stage === 'reasoning') return { content: '没有用量', reasoning: null, toolCalls: [] }
    return { content: '好', reasoning: null, toolCalls: [], usage: { promptTokens: 7, completionTokens: 1, cachedTokens: 3, totalTokens: 8 } }
  })
  const snapshot: LlmSnapshot = { profiles: { profiles: [], selection: null }, routing: { roles: {}, stages: {}, params: {} } }
  try {
    let message = ''
    try {
      await callStage([{ role: 'user', content: 'x' }], [], { stage: 'truth_generate', promptId: 'p', runId: 'r', callbacks: { onCall: (call) => { calls.push(call) }, llmSnapshot: snapshot } })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    ok(message.includes('截断') && message.includes('输出上限'), 'F1 B8 截断提示指向「在设置里调大输出上限」而不是只说「请重试」')
    ok(calls[0]?.ok === false && calls[0].response?.content === '{"truth":"写到一半' && calls[0].response?.reasoning === '思考', 'F2 B8 截断时半截输出写进运行记录')
    ok(seenSnapshots[0] === snapshot, 'F3 B18 callbacks 里的模型快照传到了这次调用')
    await callStage([{ role: 'user', content: 'x' }], [], { stage: 'turn', promptId: 'p', runId: 'r', callbacks: { onCall: (call) => { calls.push(call) } } })
    ok(calls[1]?.tokenUsage?.promptTokens === 7 && calls[1].tokenUsage.cachedTokens === 3, 'F4 B20 服务商返回的用量写进调用记录')
    await callStage([{ role: 'user', content: 'x' }], [], { stage: 'reasoning', promptId: 'p', runId: 'r', callbacks: { onCall: (call) => { calls.push(call) } } })
    ok(calls[2]?.ok === true && calls[2].tokenUsage === undefined, 'F5 B20 没返回用量时不写 tokenUsage（不再写死 0）')
  } finally {
    __setChatTransportForTest(null)
  }
}

main().catch((error) => {
  console.error('\n❌ 测试失败:', error)
  process.exit(1)
})
