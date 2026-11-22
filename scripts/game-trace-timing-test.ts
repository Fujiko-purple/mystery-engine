/**
 * 过程明细分段耗时测试（纯字符串渲染，不依赖 DOM）。
 *
 * 验证：模型思考 / 模型回复 / 工具调用三行会显示各自流式区间；
 * 旧记录没有 timing 时不显示 undefined，也不报错。
 */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StageTraceDetails } from '../src/game/ui/ProcessTraceDetails'
import { isTruthRevealed, stageContainsTruth, stageOutputIsTruth } from '../src/game/ui/spoiler-stages'
import { caseTruthViewable } from '../src/game/ui/case-meta'
import type { ProcessEntry } from '../src/game/store'
import type { JournalCall } from '../src/game/governance/journal'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

function callWith(timing?: JournalCall['timing']): JournalCall {
  return {
    runId: 'run-test',
    turnId: 'run-test:turn:1',
    stage: 'turn',
    promptId: 'action-protocol',
    model: 'mock-model',
    startedAt: new Date(0).toISOString(),
    durationMs: 8500,
    ok: true,
    tools: ['submit_turn'],
    toolSchema: '{"name":"submit_turn"}',
    request: { messages: [{ role: 'user', content: '检查借书登记' }] },
    response: {
      content: '你检查了借书登记。',
      reasoning: '先核对第七行和第八行。',
      toolCalls: [{ name: 'submit_turn', args: { body: '你检查了借书登记。' } }],
    },
    ...(timing ? { timing } : {}),
  }
}

function entryWith(call: JournalCall): ProcessEntry {
  return {
    id: 'entry-test',
    stage: 'turn',
    label: '行动回合',
    status: 'done',
    startedAt: 0,
    endedAt: 8500,
    durationMs: 8500,
    tools: ['submit_turn'],
    call,
  }
}

function render(entry: ProcessEntry): string {
  return renderToStaticMarkup(React.createElement(StageTraceDetails, {
    entry,
    busy: false,
    ended: false,
    streamText: '',
    thinkingStream: '',
    toolStream: '',
    streamStage: null,
  }))
}

console.log('\n=== 1. 分段耗时展示 ===')
const html = render(entryWith(callWith({ thinkingMs: 2100, textMs: 3400, toolArgsMs: 1200 })))
check('显示本次调用总耗时', html.includes('本次调用 8.5s'), html)
check('思考流显示思考区间', html.includes('思考 2.1s'), html)
check('回复行显示正文区间', html.includes('正文 3.4s'), html)
check('工具行显示参数流区间', html.includes('参数流 1.2s'), html)
check('旧字符统计仍在', html.includes('字符'), html)

console.log('\n=== 2. 旧记录兼容 ===')
const legacy = render(entryWith(callWith()))
check('没有 timing 时不显示 undefined', !legacy.includes('undefined'), legacy)
check('没有 timing 时不显示本次调用摘要', !legacy.includes('本次调用'), legacy)
check('旧记录仍能渲染思考/回复', legacy.includes('模型思考') && legacy.includes('模型回复'), legacy)

console.log('\n=== 3. 单分片显示 ===')
const single = render(entryWith(callWith({ thinkingMs: 0, textMs: 0 })))
check('0ms 显示为 <0.1s', single.includes('思考 &lt;0.1s') && single.includes('正文 &lt;0.1s'), single)

console.log('\n=== 4. 剧透提示（D8 / E24 / D14） ===')
check('真相三阶段 / 行动回合 / State-Sync 都算含真相', ['truth_generate', 'truth_review', 'truth_revise', 'opening', 'turn', 'state_sync', 'accusation_rebound', 'epilogue'].every(stageContainsTruth))
check('场景候选与推理复盘不算含真相', !stageContainsTruth('scene_generate') && !stageContainsTruth('reasoning'))
check('真相审查的输出本身是真相，行动回合的回复不是', stageOutputIsTruth('truth_review') && !stageOutputIsTruth('turn'))
check('失败局没揭晓 = 未揭晓；破案或点过揭晓 = 已揭晓',
  !isTruthRevealed(null)
  && !isTruthRevealed({ outcome: 'social_fail', truthRevealedToPlayer: false })
  && isTruthRevealed({ outcome: 'social_fail', truthRevealedToPlayer: true })
  && isTruthRevealed({ outcome: 'win', truthRevealedToPlayer: false }))
const truthEntry: ProcessEntry = {
  ...entryWith({ ...callWith(), stage: 'truth_review', promptId: 'truth-review' }),
  id: 'entry-truth',
  stage: 'truth_review',
  label: '独立审查',
  status: 'running',
}
const runningTruth = renderToStaticMarkup(React.createElement(StageTraceDetails, {
  entry: truthEntry,
  busy: true,
  ended: false,
  streamText: '审查结论:FAIL 凶手其实是老周',
  thinkingStream: '',
  toolStream: '',
  streamStage: 'truth_review',
}))
check('真相审查生成中：显示剧透提示', runningTruth.includes('剧透提示'), runningTruth)
check('真相审查生成中：模型回复不自动展开', !/<details[^>]*\sopen/.test(runningTruth), runningTruth)
const revealedTruth = renderToStaticMarkup(React.createElement(StageTraceDetails, {
  entry: { ...truthEntry, status: 'done' },
  busy: false,
  ended: true,
  truthRevealed: true,
  streamText: '',
  thinkingStream: '',
  toolStream: '',
  streamStage: null,
}))
check('真相揭晓后：不再提示剧透', !revealedTruth.includes('剧透提示'), revealedTruth)
check('行动回合（未揭晓）也有剧透提示', html.includes('剧透提示'), html)
check('总档案：只有失败且没揭晓的分支 → 不能直接看真相', !caseTruthViewable([{ status: 'lose', outcome: 'social_fail', truthRevealed: false }, { status: 'active' }]))
check('总档案：有破案分支 → 可看', caseTruthViewable([{ status: 'win', outcome: 'win' }]))
check('总档案：失败分支点过揭晓 → 可看', caseTruthViewable([{ status: 'lose', outcome: 'lose_wrong_target', truthRevealed: true }]))
check('总档案：旧数据没有 truthRevealed 字段 → 按未揭晓处理', !caseTruthViewable([{ status: 'lose', outcome: 'lose_insufficient' }]))

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
