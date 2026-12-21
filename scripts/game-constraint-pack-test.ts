import { createDefaultConstraintPack, normalizeConstraintPack, renderConstraintPlan, sampleSceneConstraints } from '../src/game/domain/constraint-pack'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')) }
}

console.log('========== V4 场景约束包测试 ==========')

const pack = createDefaultConstraintPack()
check('默认约束包启用', pack.enabled === true)
check('默认桶包含案件类型/场景/关系/异常/基调', ['caseType', 'setting', 'relationship', 'anomaly', 'tone'].every((id) => pack.buckets.some((bucket) => bucket.id === id)))
check('约束包没有 NPC 数量桶', !pack.buckets.some((bucket) => /npc|人数/i.test(bucket.id + bucket.label)))

const samples = sampleSceneConstraints(pack, 3)
check('采样恰好 3 组', samples.length === 3)
check('每组包含所有非空桶', samples.every((sample) => Object.keys(sample.values).length === pack.buckets.length))
check('三组至少有一组词条不同', new Set(samples.map((sample) => JSON.stringify(sample.values))).size > 1)
check('A/B/C 行数与桶数一致', samples.every((sample) => sample.lines.length === pack.buckets.length))

const plan = renderConstraintPlan(samples, pack.exclusions)
check('约束计划包含 A/B/C', plan.includes('A.') && plan.includes('B.') && plan.includes('C.'))
check('约束计划包含排除项', plan.includes('排除项') && plan.includes('雨夜旧公寓'))
check('约束计划提醒不得合并/交换', plan.includes('不得合并'))

const normalized = normalizeConstraintPack({ schemaVersion: 1, name: ' 测试包 ', enabled: false, buckets: [{ id: 'setting', label: '场景', entries: ['  旧码头 ', '旧码头', '  '] }], exclusions: ['失忆', '失忆'] })
check('normalize 去空白和重复', normalized.buckets[0].entries.length === 1 && normalized.buckets[0].entries[0] === '旧码头')
check('normalize 保留 enabled=false', normalized.enabled === false)

const noEntries = normalizeConstraintPack({ buckets: [{ id: 'setting', label: '场景', entries: [] }] })
check('显式空桶保持为空', noEntries.buckets.length === 1 && noEntries.buckets[0].entries.length === 0)

const emptyBuckets = normalizeConstraintPack({ schemaVersion: 1, name: '空约束', enabled: true, buckets: [], exclusions: [] })
check('显式空 buckets 数组保持为空，不回填默认桶', emptyBuckets.buckets.length === 0 && emptyBuckets.name === '空约束')
check('空 buckets 包采样结果为空', sampleSceneConstraints(emptyBuckets, 3).length === 0)
const invalidBuckets = normalizeConstraintPack({ name: '全非法桶', buckets: [null, {}, { id: 'only-id' }] })
check('显式 buckets 全非法时不回填默认桶', invalidBuckets.buckets.length === 0)
const missingBuckets = normalizeConstraintPack({ name: '缺 buckets 字段' })
check('缺少 buckets 字段时仍回退默认桶', missingBuckets.buckets.length === pack.buckets.length)

const noExclusions = normalizeConstraintPack({ ...pack, exclusions: [] })
check('排除项可以清空保存', noExclusions.exclusions.length === 0)

console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
if (fail > 0) process.exit(1)
