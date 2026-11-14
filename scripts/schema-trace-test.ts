/**
 * 输出 Schema + Trace/Run 回归测试（纯逻辑，不调 API，秒级）
 * 运行：npx tsx scripts/schema-trace-test.ts
 */

import { TOOL_DEFS } from '../src/engine/tools'
import { createInitialState } from '../src/engine/state'
import { applyToolSchemaOverrides, normalizeToolSchemaOverrides } from '../src/governance/tool-schema-registry'
import { parseAndValidateToolSchema, validateToolSchemaInput } from '../src/governance/tool-schema'
import {
  buildRuns,
  cloneGameState,
  createRunExport,
  diffGameState,
  runExportFilename,
  searchRuns,
  type TraceCall,
  type TraceTurn,
} from '../src/governance/trace'
import type { GameState } from '../src/engine/types'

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

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function main() {
  console.log('========== 输出 Schema / Trace 测试 ==========\n')

  const base = TOOL_DEFS.find((d) => d.name === 'add_clue')
  if (!base) throw new Error('add_clue 未注册')
  const baseParams = clone(base.parameters) as Record<string, unknown>
  const baseProps = clone((baseParams.properties ?? {}) as Record<string, unknown>)

  console.log('── 工具 schema 校验 ──')
  const valid = {
    description: '编辑后的线索工具说明',
    parameters: {
      ...baseParams,
      properties: {
        ...baseProps,
        confidence: { type: 'number', minimum: 0, maximum: 1, description: '可选置信度' },
      },
    },
  }
  const validResult = validateToolSchemaInput(base, valid)
  check('合法覆盖通过', validResult.ok, validResult.errors.join(';'))
  check('返回归一化 description', validResult.value?.description === valid.description)

  const missingRequired = clone(valid)
  delete (missingRequired.parameters as { required?: string[] }).required
  check('删除 required 被拒', !validateToolSchemaInput(base, missingRequired).ok)

  const changedType = clone(valid)
  ;(changedType.parameters.properties as Record<string, { type: string }>).text.type = 'number'
  check('必填字段改类型被拒', !validateToolSchemaInput(base, changedType).ok)

  const badArray = clone(valid)
  ;(badArray.parameters.properties as Record<string, Record<string, unknown>>).options = { type: 'array' }
  check('array 缺 items 被拒', !validateToolSchemaInput(base, badArray).ok)

  const unknownKey = clone(valid)
  ;(unknownKey.parameters.properties as Record<string, Record<string, unknown>>).text.$ref = '#/x'
  check('不支持 $ref 被拒', !validateToolSchemaInput(base, unknownKey).ok)

  const badNumber = clone(valid)
  ;(badNumber.parameters.properties as Record<string, Record<string, unknown>>).confidence.minimum = '0'
  check('字符串 minimum 被拒', !validateToolSchemaInput(base, badNumber).ok)

  const malformed = parseAndValidateToolSchema(base, '{ not json')
  check('坏 JSON 给出解析错误', !malformed.ok && malformed.errors[0]?.includes('JSON'))

  const emptyDescription = { ...valid, description: '   ' }
  check('空 description 被拒', !validateToolSchemaInput(base, emptyDescription).ok)

  console.log('\n── 覆盖归一化与合并 ──')
  const normalized = normalizeToolSchemaOverrides({
    add_clue: { ...valid, version: 3, updatedAt: '2026-11-15T00:00:00.000Z' },
    unknown_tool: { description: 'x', parameters: { type: 'object' }, version: 1 },
    set_options: { description: '', parameters: {}, version: 1 },
  })
  check('只保留合法且已注册的工具', Object.keys(normalized).length === 1 && !!normalized.add_clue)
  check('保留版本号', normalized.add_clue?.version === 3)
  const merged = applyToolSchemaOverrides([base], normalized)
  check('合并后 description 生效', merged[0]?.description === valid.description)
  check('合并后 executor 不变', merged[0]?.executor === base.executor)
  check('合并后 limit 不变', merged[0]?.limit === base.limit)

  console.log('\n── 完整 state diff ──')
  const before = createInitialState()
  const snapshot = cloneGameState(before)
  before.ap = 1
  check('状态深拷贝不受后续修改影响', snapshot.ap === 5, `snapshot.ap=${snapshot.ap}`)
  const after: GameState = cloneGameState(snapshot)
  after.ap = 4
  after.sceneName = '钟楼'
  after.clues = [{
    id: 'c1', category: '物证', text: '半枚脚印', isKey: true, isNew: true,
  }]
  after.suspicions = [{ id: 's1', text: '谁上过钟楼?', resolved: false, isNew: true }]
  after.mindPalace = { mode: 'guide', feedback: '继续查', accuseAvailable: false }
  const diff = diffGameState(snapshot, after)
  const pathOf = (p: string) => diff.find((d) => d.path === p)
  check('记录数值变化', pathOf('ap')?.before === 5 && pathOf('ap')?.after === 4, JSON.stringify(pathOf('ap')))
  check('记录字符串变化', pathOf('sceneName')?.kind === 'changed' && pathOf('sceneName')?.after === '钟楼')
  check('记录数组新增元素', pathOf('clues[0]')?.kind === 'added')
  check('记录嵌套对象变化', pathOf('mindPalace.mode')?.after === 'guide')
  check('完整 diff 不丢字段', diff.length >= 6, `diff=${diff.length}`)

  const removed = diffGameState(after, { ...after, clues: [] })
  check('记录数组元素删除', removed.some((d) => d.path === 'clues[0]' && d.kind === 'removed'), JSON.stringify(removed))

  console.log('\n── Run 聚合 / 搜索 / 导出 ──')
  const calls: TraceCall[] = [
    { ts: '2026-11-15T10:00:00.000Z', runId: 'r1', turn: 1, stage: 'turn', promptId: 'action-protocol', model: 'm1', durationMs: 100 },
    { ts: '2026-11-15T10:01:00.000Z', runId: 'r1', turn: 1, stage: 'reasoning', promptId: 'reasoning-prompt', model: 'm1', durationMs: 50 },
    { ts: '2026-11-15T11:00:00.000Z', runId: 'r2', turn: 1, stage: 'turn', promptId: 'action-protocol', model: 'm2', durationMs: 200 },
  ]
  const turns: TraceTurn[] = [
    {
      ts: '2026-11-15T10:00:30.000Z', runId: 'r1', turn: 1, phase: 'playing', action: '搜查钟楼',
      caseName: '雪夜钟楼', sceneName: '钟楼', difficulty: '标准', model: 'm1',
      stateDiff: [{ path: 'clues[0].text', kind: 'added', after: '半枚脚印' }],
      stateBefore: snapshot, stateAfter: after,
    },
    {
      ts: '2026-11-15T11:00:30.000Z', runId: 'r2', turn: 1, phase: 'playing', action: '询问门卫',
      caseName: '雨夜车站', sceneName: '候车厅', difficulty: '简单', model: 'm2',
      stateDiff: [], stateBefore: snapshot, stateAfter: snapshot,
    },
  ]
  const runs = buildRuns(calls, turns)
  check('按 runId 聚合成 2 个 Run', runs.length === 2, `runs=${runs.length}`)
  const r1 = runs.find((r) => r.runId === 'r1')
  check('Run 包含 2 次调用 + 1 个回合', r1?.calls.length === 2 && r1?.turns.length === 1)
  check('Run 汇总耗时', r1?.totalDurationMs === 150)
  check('Run 汇总案件名', r1?.caseName === '雪夜钟楼', r1?.caseName)
  check('最新 Run 排前', runs[0]?.runId === 'r2')
  check('按案件名搜索', searchRuns(runs, '雪夜').length === 1 && searchRuns(runs, '雪夜')[0]?.runId === 'r1')
  check('按模型搜索', searchRuns(runs, 'm2')[0]?.runId === 'r2')
  check('按 state diff 内容搜索', searchRuns(runs, '半枚脚印')[0]?.runId === 'r1')
  check('空搜索返回全部', searchRuns(runs, '  ').length === 2)

  const exported = createRunExport(r1!, '2026-11-15T12:00:00.000Z')
  check('导出含 schemaVersion', exported.schemaVersion === 1)
  check('导出保留完整 stateBefore', exported.run.turns[0]?.stateBefore?.ap === 5)
  check('导出保留完整 stateAfter', exported.run.turns[0]?.stateAfter?.clues[0]?.text === '半枚脚印')
  check('导出保留完整 diff', exported.run.turns[0]?.stateDiff?.[0]?.path === 'clues[0].text')
  check('导出文件名安全', !/[\\/:*?"<>|\s]/.test(runExportFilename(r1!)), runExportFilename(r1!))

  console.log(`\n========== 结果：${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

try {
  main()
} catch (e) {
  console.error('\n❌ 测试异常:', e instanceof Error ? e.stack ?? e.message : e)
  process.exit(1)
}
