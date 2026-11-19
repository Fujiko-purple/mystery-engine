import {
  branchDisplayLabel,
  branchStatusDotClass,
  branchStatusLabel,
  buildBranchTree,
  flattenBranchTree,
  shortBranchId,
} from '../src/game/ui/branch-display'
import { checkpointStepLabel, stepLabel } from '../src/game/ui/step-display'
import type { BranchSummary } from '../src/game/runtime/checkpoints'

let pass = 0
let fail = 0
function check(name: string, ok: boolean) {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name) }
}

function branch(
  branchId: string,
  parentBranchId: string | null,
  title: string,
  status: BranchSummary['status'] = 'active',
): BranchSummary {
  return { branchId, runId: 'run-1', parentBranchId, forkFromTurnId: null, status, title }
}

const caseName = '雨夜旧书店'
const branches = [
  branch('branch-root', null, caseName),
  branch('branch-open', 'branch-root', caseName + ' · 开场分支'),
  branch('branch-turn1', 'branch-open', caseName + ' · 开场分支 · 第1回合分支'),
  branch('branch-turn2', 'branch-open', caseName + ' · 开场分支 · 第2回合分支', 'win'),
  branch('branch-custom', 'branch-root', '回到第一回合'),
]

console.log('\n── 1. 分支树 ──')
{
  const tree = buildBranchTree(branches, caseName)
  check('只有一个根', tree.length === 1)
  check('根是根分支', tree[0]?.label === '根分支' && tree[0]?.depth === 0)
  check('根有两个子分支', tree[0]?.children.length === 2)
  const open = tree[0]?.children.find((node) => node.branch.branchId === 'branch-open')
  check('子分支去掉案件名与父标题', open?.label === '开场分支')
  check('孙分支只保留相对名', open?.children.map((node) => node.label).join(',') === '第1回合分支,第2回合分支')
  check('自定义分支名原样保留', tree[0]?.children.some((node) => node.label === '回到第一回合'))
}

console.log('\n── 2. 展平顺序 ──')
{
  const flat = flattenBranchTree(buildBranchTree(branches, caseName))
  check('展平保留全部节点', flat.length === branches.length)
  check('展平是深度优先', flat.map((node) => node.depth).join(',') === '0,1,2,2,1')
  check('展平顺序稳定', flat.map((node) => node.branch.branchId).join(',') === 'branch-root,branch-open,branch-turn1,branch-turn2,branch-custom')
}

console.log('\n── 3. 异常数据 ──')
{
  const orphan = buildBranchTree([branch('branch-a', 'branch-missing', '孤儿分支')], caseName)
  check('父分支不存在时作为根显示并保留名字', orphan.length === 1 && orphan[0].label === '孤儿分支')
}
{
  const selfParent = buildBranchTree([branch('branch-a', 'branch-a', '自引用')], caseName)
  check('自引用不会递归', selfParent.length === 1 && flattenBranchTree(selfParent).length === 1)
  check('自引用按根处理并保留名字', selfParent[0]?.label === '自引用')
}
{
  const parentWithoutTitle = buildBranchTree([
    branch('branch-a', null, ''),
    branch('branch-b', 'branch-a', '子分支'),
  ], caseName)
  check('父分支存在但无标题时不误判为根', parentWithoutTitle[0]?.children[0]?.label === '子分支')
}
{
  const cycle = buildBranchTree([
    branch('branch-a', 'branch-b', '甲'),
    branch('branch-b', 'branch-a', '乙'),
  ], caseName)
  const flat = flattenBranchTree(cycle)
  check('环里的分支不丢失', flat.length === 2)
  check('环里的分支各出现一次', new Set(flat.map((node) => node.branch.branchId)).size === 2)
}
{
  const empty = buildBranchTree([], caseName)
  check('空列表返回空树', empty.length === 0 && flattenBranchTree(empty).length === 0)
}

console.log('\n── 4. 展示辅助 ──')
{
  check('根分支默认名', branchDisplayLabel(caseName, undefined, caseName) === '根分支')
  check('根分支保留自定义名', branchDisplayLabel(caseName + ' · 自定义根', undefined, caseName) === '自定义根')
  check('父标题为空串时不是根', branchDisplayLabel('子分支', '', caseName) === '子分支')
  check('标题不含案件名前缀时原样返回', branchDisplayLabel('回到第一回合', caseName + ' · 开场分支', caseName) === '回到第一回合')
  check('空标题给兜底名', branchDisplayLabel('', caseName, caseName) === '分支')
  check('已知状态有中文名', branchStatusLabel('win') === '已破案' && branchStatusLabel('social_fail') === '调查中断')
  check('未知状态原样返回', branchStatusLabel('custom') === 'custom')
  check('状态点颜色非空', branchStatusDotClass('active').length > 0 && branchStatusDotClass('win') !== branchStatusDotClass('lose'))
  check('分支短码稳定', shortBranchId('branch-abcdef123456').length === 8 && shortBranchId(null) === '—')
  check('步骤名覆盖断点与叙事', stepLabel('opening') === '开场' && stepLabel('epilogue') === '后日谈')
  check('旧 verdict 步骤名兼容', stepLabel('verdict') === '裁决')
  check('未知步骤名原样返回', stepLabel('custom') === 'custom')
  check('时间线行动带回合', checkpointStepLabel('action', 3) === '第 3 回合')
  check('时间线推理用复盘名', checkpointStepLabel('reasoning', 1) === '推理复盘')
  check('时间线其他步骤用静态名', checkpointStepLabel('truth_locked', 0) === '真相锁定')
}

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)
