/**
 * V4 流式 body 提取 + State-Sync 纯逻辑测试。
 * 运行:npx tsx scripts/v4-stream-test.ts
 */

import assert from 'node:assert/strict'
import { createBodyStreamExtractor, createStringFieldStreamExtractor, extractStringField } from '../src/game/runtime/stream-extract'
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
    deepEqual(Object.keys(payload).sort(), ['body', 'currentLocationId', 'discoveredEvidenceIds', 'locations', 'npcs', 'riskRules', 'undiscoveredEvidence'], 'C3 sync 上下文只含允许字段')
    ok(!messages[1].content.includes('worldTruth') && !messages[1].content.includes('verdictSpec'), 'C4 不夹带完整蓝图/判据')
    const ids = (payload.undiscoveredEvidence as Array<{ id: string }>).map((item) => item.id)
    ok(!ids.includes('ev-log'), 'C5 已发现证据不进入未解锁候选')
    ok(ids.includes('ev-extra'), 'C6 未解锁证据进入候选')
    deepEqual((payload.npcs as Array<{ id: string }>).map((item) => item.id), ['npc-chen', 'npc-cheng'], 'C7 NPC 只传 id/name')
  }
  const allowed = { evidenceIds: evidence.map((item) => item.id), npcIds: npcs.map((item) => item.id), locationIds: ['loc-1', 'loc-2'] }
  {
    const raw = JSON.stringify({
      unlockedEvidenceIds: ['ev-lens', 'ev-lens', 'ev-unknown'],
      options: ['一', '二', '三', '四', '五', ''],
      npcDeltas: [
        { npcId: 'npc-chen', attitude: 'guarded', trustDelta: -120, hostilityDelta: 20, reason: '被追问' },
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
    eq(patch?.npcDeltas[0]?.trustDelta, -100, 'C12 trustDelta 夹到 -100')
    eq(patch?.npcDeltas[0]?.hostilityDelta, 20, 'C13 hostilityDelta 保留')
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
    const patch = parseStateSyncResult(JSON.stringify({ npcDeltas: [{ npcId: 'npc-chen', attitude: 'angry', trustDelta: 10 }] }), allowed)
    eq(patch?.npcDeltas[0]?.attitude, undefined, 'C17 非法 attitude 丢弃')
    eq(patch?.npcDeltas[0]?.trustDelta, 10, 'C18 同一条目的合法数值保留')
  }
  {
    const patch = parseStateSyncResult(JSON.stringify({ unlockedEvidenceIds: 'ev-lens', options: 'A' }), allowed)
    deepEqual(patch, { unlockedEvidenceIds: [], options: [], npcDeltas: [], riskDelta: null }, 'C19 非法字段类型降级为空补丁')
  }
  eq(parseStateSyncResult('{bad json', allowed), null, 'C20 非法 JSON 返回 null')
  eq(parseStateSyncResult('{}', allowed), null, 'C21 无允许字段返回 null')
  eq(parseStateSyncResult('null', allowed), null, 'C22 非对象返回 null')
  eq(parseStateSyncResult('', allowed), null, 'C23 空串返回 null')

  ok(assertions >= 35, `断言数量 ${assertions} >= 35`)
  console.log(`\n========== 结果: ${assertions} 条断言通过 ==========`)
}

main().catch((error) => {
  console.error('\n❌ 测试失败:', error)
  process.exit(1)
})
