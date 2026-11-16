/**
 * accessPaths / minimalSolutionPath 契约测试(纯逻辑,不调 API,秒级)
 * 运行:npx tsx scripts/access-paths-test.ts
 * 覆盖:
 *  1. save_case_outline schema 暴露 accessPaths / minimalSolutionPath
 *  2. validateTruth 拒绝非法 sourceType / 空 sourceId / 不存在的证据引用
 *  3. executor 落盘保留并 trim accessPaths / minimalSolutionPath(空项过滤、ID 去重)
 *  4. formatNarratorView 输出解锁路径,且不泄露 verdictCriteria / minimalSolutionPath
 *  5. 旧 truth(无新字段)仍通过 validateTruth
 */

import { TOOL_DEFS } from '../src/engine/tools'
import { applyTool, createInitialState } from '../src/engine/state'
import { validateTruth } from '../src/engine/tools/shared'
import { formatNarratorView } from '../src/engine/narrator-view'
import type { CaseTruth, ToolCall } from '../src/engine/types'
import type { EvidenceView } from '../src/domain/evidence-registry'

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

function apply(state: ReturnType<typeof createInitialState>, name: string, args: object) {
  return applyTool(state, { name, args } as ToolCall)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function main() {
  console.log('========== accessPaths / minimalSolutionPath 契约测试 ==========\n')

  console.log('── 1. save_case_outline schema ──')
  const tool = TOOL_DEFS.find((d) => d.name === 'save_case_outline')
  if (!tool) throw new Error('save_case_outline 未注册')
  const params = tool.parameters as {
    properties: Record<string, Record<string, unknown>>
    required?: string[]
  }
  const keyEvidenceSchema = params.properties.keyEvidence as {
    items: { properties: Record<string, Record<string, unknown>>; required?: string[] }
  }
  const evidenceProps = keyEvidenceSchema.items.properties
  const accessSchema = evidenceProps.accessPaths as {
    type?: string
    description?: string
    items?: { required?: string[]; properties?: Record<string, { type?: string; enum?: string[] }> }
  }
  check('keyEvidence.items.properties 含 accessPaths', !!accessSchema, JSON.stringify(Object.keys(evidenceProps)))
  check('accessPaths 是 array 且声明 items', accessSchema?.type === 'array' && !!accessSchema.items)
  check(
    'accessPaths.items 必填 sourceType/sourceId/conditionText',
    JSON.stringify(accessSchema?.items?.required ?? []) === JSON.stringify(['sourceType', 'sourceId', 'conditionText']),
    JSON.stringify(accessSchema?.items?.required),
  )
  check(
    'sourceType 仅 npc/location/item_combine',
    JSON.stringify(accessSchema?.items?.properties?.sourceType?.enum ?? []) === JSON.stringify(['npc', 'location', 'item_combine']),
    JSON.stringify(accessSchema?.items?.properties?.sourceType?.enum),
  )
  check('blockedWhenHostile 为可选 boolean', accessSchema?.items?.properties?.blockedWhenHostile?.type === 'boolean')
  check(
    'accessPaths 描述标明仅供设计审查、不是运行时死锁检测',
    String(accessSchema?.description ?? '').includes('设计审查') && String(accessSchema?.description ?? '').includes('不是运行时死锁检测'),
    String(accessSchema?.description ?? ''),
  )
  check('证据项不把 accessPaths 设为必填', !(keyEvidenceSchema.items.required ?? []).includes('accessPaths'))

  const solutionSchema = params.properties.minimalSolutionPath as {
    type?: string
    description?: string
    required?: string[]
    properties?: Record<string, { type?: string }>
  }
  check('顶层 properties 含 minimalSolutionPath', !!solutionSchema)
  check(
    'minimalSolutionPath 必填 description/requiredEvidenceIds',
    JSON.stringify(solutionSchema?.required ?? []) === JSON.stringify(['description', 'requiredEvidenceIds']),
    JSON.stringify(solutionSchema?.required),
  )
  check('estimatedAp 为可选 number', solutionSchema?.properties?.estimatedAp?.type === 'number')
  check('描述要求「至少一条完整可玩解法」', String(solutionSchema?.description ?? '').includes('至少一条完整可玩解法'), String(solutionSchema?.description ?? ''))
  check('顶层不把 minimalSolutionPath 设为必填', !(params.required ?? []).includes('minimalSolutionPath'))

  console.log('\n── 2. validateTruth 校验 ──')
  const legacy: CaseTruth = {
    caseType: 'daily',
    caseName: '钟楼轻推理',
    premise: '钟楼每晚多敲一下,没有人承认动过钟',
    truth: '看守为了掩盖偷藏旧钟零件,每晚多敲一下盖过调试声',
    keyEvidence: [
      { id: 'ev-1', evidence: '钟摆上有新油痕', pointsTo: '最近有人调试过钟' },
      { id: 'ev-2', evidence: '看守手套沾了机油', pointsTo: '看守接触过钟' },
    ],
    npcs: [{ name: '看守', identity: '钟楼看守' }],
  }
  check('旧 truth(无新字段)仍通过', validateTruth(legacy) === null, String(validateTruth(legacy)))

  const withPaths = clone(legacy)
  withPaths.keyEvidence[0].accessPaths = [
    { id: 'p1', sourceType: 'npc', sourceId: '看守', conditionText: '询问昨晚是否听见钟声', blockedWhenHostile: true },
  ]
  withPaths.minimalSolutionPath = { description: '先询问看守,再检查钟摆', requiredEvidenceIds: ['ev-1', 'ev-2'], estimatedAp: 3 }
  check('合法 accessPaths/minimalSolutionPath 通过', validateTruth(withPaths) === null, String(validateTruth(withPaths)))

  const badType = clone(withPaths)
  badType.keyEvidence[0].accessPaths = [
    { sourceType: 'witness' as unknown as 'npc', sourceId: '张三', conditionText: '当面作证' },
  ]
  check('拒绝非法 sourceType', validateTruth(badType)?.includes('sourceType') === true, String(validateTruth(badType)))

  const emptySource = clone(withPaths)
  emptySource.keyEvidence[0].accessPaths = [{ sourceType: 'npc', sourceId: '   ', conditionText: '追问' }]
  check('拒绝空 sourceId', validateTruth(emptySource)?.includes('sourceId') === true, String(validateTruth(emptySource)))

  const emptyCondition = clone(withPaths)
  emptyCondition.keyEvidence[0].accessPaths = [{ sourceType: 'location', sourceId: '钟楼', conditionText: '  ' }]
  check('拒绝空 conditionText', validateTruth(emptyCondition)?.includes('conditionText') === true, String(validateTruth(emptyCondition)))

  const duplicatePathId = clone(withPaths)
  duplicatePathId.keyEvidence[0].accessPaths = [
    { id: 'p1', sourceType: 'npc', sourceId: '看守', conditionText: '询问' },
    { id: 'p1', sourceType: 'location', sourceId: '钟楼', conditionText: '检查' },
  ]
  check('拒绝同证据内重复 accessPaths.id', validateTruth(duplicatePathId)?.includes('id 重复') === true, String(validateTruth(duplicatePathId)))

  const missingRef = clone(withPaths)
  missingRef.minimalSolutionPath = { description: '不存在的解法', requiredEvidenceIds: ['ev-9'] }
  check('拒绝 minimalSolutionPath 引用不存在的证据', validateTruth(missingRef)?.includes('ev-9') === true, String(validateTruth(missingRef)))

  const emptyDescription = clone(withPaths)
  emptyDescription.minimalSolutionPath = { description: '   ', requiredEvidenceIds: [] }
  check('拒绝空 minimalSolutionPath.description', validateTruth(emptyDescription)?.includes('description') === true, String(validateTruth(emptyDescription)))

  const badAp = clone(withPaths)
  badAp.minimalSolutionPath = { description: '解法', requiredEvidenceIds: ['ev-1'], estimatedAp: 0 }
  check('拒绝 estimatedAp <= 0', validateTruth(badAp)?.includes('estimatedAp') === true, String(validateTruth(badAp)))

  console.log('\n── 3. executor 落盘规范化 ──')
  const dirty = {
    ...clone(legacy),
    keyEvidence: [
      {
        id: ' ev-1 ',
        evidence: ' 钟摆上有新油痕 ',
        pointsTo: ' 最近有人调试过钟 ',
        accessPaths: [
          { id: ' p1 ', sourceType: ' location ', sourceId: ' 钟楼 ', conditionText: ' 检查钟摆 ', blockedWhenHostile: true },
          { id: '  ', sourceType: '', sourceId: '', conditionText: '' },
        ],
      },
      { id: 'ev-2', evidence: '看守手套沾了机油', pointsTo: '看守接触过钟' },
    ],
    minimalSolutionPath: {
      description: '  先询问看守,再去钟楼检查钟摆  ',
      requiredEvidenceIds: [' ev-1 ', 'ev-1', ' ev-2 '],
      estimatedAp: 3,
    },
  } as unknown as CaseTruth
  const saved = apply(createInitialState(), 'save_case_outline', dirty)
  check('带空白/空项的真相可落盘', saved.result.ok, JSON.stringify(saved.result))
  const savedPaths = saved.state.caseTruth?.keyEvidence?.[0]?.accessPaths
  check('accessPaths 过滤全空项后保留 1 条', savedPaths?.length === 1, JSON.stringify(savedPaths))
  check(
    'accessPaths 全字段 trim',
    savedPaths?.[0]?.id === 'p1' && savedPaths?.[0]?.sourceType === 'location' && savedPaths?.[0]?.sourceId === '钟楼' && savedPaths?.[0]?.conditionText === '检查钟摆',
    JSON.stringify(savedPaths?.[0]),
  )
  check('blockedWhenHostile 保留', savedPaths?.[0]?.blockedWhenHostile === true)
  check('证据 id 同步 trim', saved.state.caseTruth?.keyEvidence?.[0]?.id === 'ev-1', String(saved.state.caseTruth?.keyEvidence?.[0]?.id))
  check('minimalSolutionPath.description trim', saved.state.caseTruth?.minimalSolutionPath?.description === '先询问看守,再去钟楼检查钟摆', String(saved.state.caseTruth?.minimalSolutionPath?.description))
  check(
    'minimalSolutionPath.requiredEvidenceIds 去重',
    JSON.stringify(saved.state.caseTruth?.minimalSolutionPath?.requiredEvidenceIds ?? []) === JSON.stringify(['ev-1', 'ev-2']),
    JSON.stringify(saved.state.caseTruth?.minimalSolutionPath?.requiredEvidenceIds),
  )
  check('minimalSolutionPath.estimatedAp 保留', saved.state.caseTruth?.minimalSolutionPath?.estimatedAp === 3)

  const conflict = clone(legacy)
  conflict.keyEvidence[0].aliases = ['河堤', '钟摆']
  conflict.keyEvidence[1].aliases = ['河堤', '手套']
  const conflictSaved = apply(createInitialState(), 'save_case_outline', conflict as unknown as Record<string, unknown>)
  check('别名冲突的真相仍可落盘', conflictSaved.result.ok, JSON.stringify(conflictSaved.result))
  check(
    '冲突别名只保留给第一条证据',
    conflictSaved.state.caseTruth?.keyEvidence?.[0]?.aliases?.includes('河堤') === true
      && conflictSaved.state.caseTruth?.keyEvidence?.[1]?.aliases?.includes('河堤') !== true,
    JSON.stringify(conflictSaved.state.caseTruth?.keyEvidence?.map((e) => e.aliases)),
  )

  console.log('\n── 4. formatNarratorView ──')
  const narratorTruth: CaseTruth = {
    caseType: 'daily',
    caseName: '钟楼轻推理',
    premise: '钟楼每晚多敲一下,没有人承认动过钟',
    truth: '看守为了掩盖偷藏旧钟零件,每晚多敲一下盖过调试声',
    keyEvidence: [
      {
        id: 'ev-1',
        evidence: '钟摆上有新油痕',
        pointsTo: '最近有人调试过钟',
        accessPaths: [
          { id: 'p1', sourceType: 'npc', sourceId: '看守', conditionText: '询问昨晚是否听见钟声', blockedWhenHostile: true },
          { id: 'p2', sourceType: 'location', sourceId: '钟楼', conditionText: '检查钟摆' },
        ],
      },
    ],
    npcs: [{ name: '看守', identity: '钟楼看守' }],
    minimalSolutionPath: { description: '先询问看守,再检查钟摆', requiredEvidenceIds: ['ev-1'], estimatedAp: 2 },
  }
  const evidenceView: EvidenceView = {
    id: 'ev-1',
    label: '钟摆上有新油痕',
    category: '物证',
    description: '最近有人调试过钟',
    source: { type: 'clue' },
    disclosure: 'discoverable',
    discovered: false,
    pointsTo: ['最近有人调试过钟'],
    contradicts: [],
    aliases: [],
  }
  const narrator = formatNarratorView(narratorTruth, [evidenceView])
  check('含解锁路径行(npc + 敌对时阻断)', narrator.includes('解锁路径：[npc]看守 — 询问昨晚是否听见钟声（敌对时阻断）'), narrator)
  check('非敌对路径不带阻断标记', narrator.includes('解锁路径：[location]钟楼 — 检查钟摆') && !narrator.includes('检查钟摆（敌对时阻断）'), narrator)
  check('不输出 minimalSolutionPath', !narrator.includes('minimalSolutionPath'), narrator)
  check('不输出 verdictCriteria', !narrator.includes('verdictCriteria'), narrator)
  check('不泄露最小解法描述', !narrator.includes('先询问看守,再检查钟摆'), narrator)

  const legacyIdTruth = clone(narratorTruth)
  delete legacyIdTruth.keyEvidence[0].id
  const fallbackView = formatNarratorView(legacyIdTruth, [evidenceView])
  check('旧真相缺省 id 按 ev-N 对齐', fallbackView.includes('解锁路径：[npc]看守 — 询问昨晚是否听见钟声（敌对时阻断）'), fallbackView)

  console.log(`\n========== 结果: ${pass} 通过 / ${fail} 失败 ==========`)
  if (fail > 0) process.exit(1)
}

try {
  main()
} catch (e) {
  console.error('\n❌ 测试异常:', e instanceof Error ? e.stack ?? e.message : e)
  process.exit(1)
}
