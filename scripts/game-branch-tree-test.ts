import {
  branchDisplayLabel,
  branchStatusDotClass,
  branchStatusLabel,
  buildBranchTree,
  flattenBranchTree,
  shortBranchId,
} from '../src/game/ui/branch-display'
import { checkpointStepLabel, stepLabel } from '../src/game/ui/step-display'
import { buildTimelineRows } from '../src/game/ui/timeline-rows'
import type { TurnCheckpoint } from '../src/game/domain/checkpoint'
import { STAGE_ICON, processIconOf, validationIconOf } from '../src/game/ui/process-icons'
import { STAGE_META, STEP_META, TAG_META } from '../src/game/domain/stage-meta'
import { OUTCOME_META } from '../src/game/domain/outcome-meta'
import { getStatusBadge } from '../src/game/governance/journal'
import { FORMAT_CONTRACTS } from '../src/game/engine/format-contracts'
import { PROMPT_DEFS } from '../src/game/prompts'
import { STAGE_TOOL_WHITELIST, getStageTools } from '../src/game/engine/tool-defs'
import type { BranchSummary } from '../src/game/runtime/checkpoints'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail?: string) {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '（' + detail + '）' : '')) }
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
  check('失败局可显示精确原因', branchStatusLabel('lose', 'lose_wrong_target') === '裁决失败 · 指认错误' && branchStatusLabel('lose', 'lose_insufficient') === '裁决失败 · 证据不足')
  check('没有 ending 时失败局退回粗文案', branchStatusLabel('lose') === '裁决失败')
  check('胜利局保持短名', branchStatusLabel('win', 'win') === '已破案')
  check('未知分支状态原样返回', branchStatusLabel('custom') === 'custom')
  check('状态点按 tone 取色', branchStatusDotClass('win') === 'bg-emerald-400' && branchStatusDotClass('social_fail') === 'bg-slate-400' && branchStatusDotClass('active') === 'bg-amber-300')
  check('结局注册表覆盖复盘与分支两种说法', OUTCOME_META.win.label === '破案成功' && OUTCOME_META.win.short === '已破案' && OUTCOME_META.social_fail.label === '社交崩盘' && OUTCOME_META.social_fail.short === '调查中断')
  check('复盘徽章与结局注册表同源', getStatusBadge('lose_insufficient').label === '裁决失败 · 证据不足' && getStatusBadge('win').icon === '✓')

  check('分支短码稳定', shortBranchId('branch-abcdef123456').length === 8 && shortBranchId(null) === '—')
  check('步骤名覆盖断点与叙事', stepLabel('opening') === '开场' && stepLabel('epilogue') === '后日谈')
  check('旧 verdict 步骤名兼容', stepLabel('verdict') === '裁决')
  check('未知步骤名原样返回', stepLabel('custom') === 'custom')
  check('时间线行动带回合', checkpointStepLabel('action', 3) === '第 3 回合')
  check('时间线推理用复盘名', checkpointStepLabel('reasoning', 1) === '推理复盘')
  check('时间线其他步骤用静态名', checkpointStepLabel('truth_locked', 0) === '真相锁定')
}


console.log('\n── 5. 时间线继承 ──')
{
  const cp = (turnId: string, turnNumber: number): TurnCheckpoint => ({
    turnId,
    parentTurnId: null,
    stepType: turnNumber === 0 ? 'opening' : 'action',
    turnNumber,
    actionSummary: '回合 ' + turnNumber,
    gameState: { discoveredEvidence: {} } as unknown as TurnCheckpoint['gameState'],
    transcriptLength: turnNumber,
    createdAt: '2026-11-20T00:00:0' + (turnNumber % 9) + 'Z',
  })
  const rootCps = [cp('root-cp0', 0), cp('root-cp1', 1), cp('root-cp2', 2), cp('root-cp3', 3), cp('root-cp4', 4)]
  const childCps = [cp('root-cp4', 4), cp('child-cp5', 5), cp('child-cp6', 6)]
  const grandCps = [cp('child-cp6', 6), cp('grand-cp7', 7)]
  const store: Record<string, readonly TurnCheckpoint[]> = { root: rootCps, child: childCps, grand: grandCps }
  const mk = (branchId: string, parentBranchId: string | null, forkFromTurnId: string | null, title: string) => ({
    branchId,
    runId: 'run-' + branchId,
    parentBranchId,
    forkFromTurnId,
    status: 'active' as const,
    title,
  })
  const timelineBranches = [
    mk('root', null, null, '根分支'),
    mk('child', 'root', 'root-cp4', '第4回合分支'),
    mk('grand', 'child', 'child-cp6', '第6回合分支'),
  ]
  const getCheckpoints = (branchId: string) => store[branchId] ?? []

  const child = buildTimelineRows({ branches: timelineBranches, currentBranchId: 'child', getCheckpoints })
  check('子分支把父分支更早的快照接在前面', child.rows.map((row) => row.checkpoint.turnId).join(',') === 'root-cp0,root-cp1,root-cp2,root-cp3,root-cp4,child-cp5,child-cp6')
  check('子分支继承 4 条', child.inheritedCount === 4)
  check('本分支起点回合号正确', child.ownStartTurnNumber === 4)
  check('继承行带父分支名', child.rows[0]?.inherited === true && child.rows[0]?.branchTitle === '根分支')
  check('自有行不带继承标记', child.rows[4]?.inherited === false)

  const grand = buildTimelineRows({ branches: timelineBranches, currentBranchId: 'grand', getCheckpoints })
  check('多级祖先全部接上', grand.rows.map((row) => row.checkpoint.turnId).join(',') === 'root-cp0,root-cp1,root-cp2,root-cp3,root-cp4,child-cp5,child-cp6,grand-cp7')
  check('多级继承计数正确', grand.inheritedCount === 6)
  check('分叉点不重复', new Set(grand.rows.map((row) => row.checkpoint.turnId)).size === grand.rows.length)

  const root = buildTimelineRows({ branches: timelineBranches, currentBranchId: 'root', getCheckpoints })
  check('根分支没有继承行', root.inheritedCount === 0 && root.rows.length === rootCps.length)

  const orphan = buildTimelineRows({
    branches: [mk('lonely', 'missing', 'x-cp', '孤儿')],
    currentBranchId: 'lonely',
    getCheckpoints: () => [cp('lonely-cp1', 1)],
  })
  check('父分支不存在时只显示自有快照', orphan.rows.length === 1 && orphan.inheritedCount === 0)

  const cycle = buildTimelineRows({
    branches: [mk('a', 'b', null, 'A'), mk('b', 'a', null, 'B')],
    currentBranchId: 'a',
    getCheckpoints: (branchId) => (branchId === 'a' ? [cp('a-cp1', 1)] : [cp('b-cp1', 1)]),
  })
  check('环状脏数据不会死循环', cycle.rows.length === 2 && new Set(cycle.rows.map((row) => row.checkpoint.turnId)).size === 2)

  const noCurrent = buildTimelineRows({ branches: timelineBranches, currentBranchId: null, getCheckpoints })
  check('未选分支时返回空时间线', noCurrent.rows.length === 0 && noCurrent.ownStartTurnNumber === null)
}


console.log('\n── 6. 阶段图标区分度 ──')
{
  const stageIcons = Object.values(STAGE_ICON)
  const stageKeys = Object.keys(STAGE_ICON)
  check('每个阶段都有自己的图标', new Set(stageIcons).size === stageIcons.length, 'icons=' + stageIcons.join(','))
  check('阶段数量与图标数量一致', stageKeys.length === stageIcons.length, String(stageKeys.length))

  check('生成场景与生成真相不再共用图标', STAGE_ICON.scene_generate !== STAGE_ICON.truth_generate)
  check('写开场与行动回合不再共用图标', STAGE_ICON.opening !== STAGE_ICON.turn)
  check('后日谈不再用校验的对勾', STAGE_ICON.epilogue === 'sunrise', String(STAGE_ICON.epilogue))
  check('终局裁决与指认回弹区分开', STAGE_ICON.accuse !== STAGE_ICON.accusation_rebound)

  const validationIcons = [
    validationIconOf('turn', '程序校验 · 行动输出格式校验'),
    validationIconOf('truth_generate', '程序校验 · 蓝图结构校验'),
    validationIconOf('truth_review', '程序校验 · 审查输出解析'),
    validationIconOf('opening', '程序校验 · 开场结构校验'),
    validationIconOf('state_sync', '程序校验 · 补丁调用'),
    validationIconOf('epilogue', '程序校验 · 后日谈正文校验'),
  ]
  check('六类校验各有图标', new Set(validationIcons).size === validationIcons.length, validationIcons.join(','))
  const collision = Object.entries(STAGE_ICON)
    .filter(([stage, icon]) => String(validationIconOf(stage, '程序校验 · ' + stage)) === String(icon))
    .map(([stage]) => stage)
  check('校验图标不与同名阶段撞车', collision.length === 0, collision.join(','))
  check('后日谈校验与后日谈调用不同图标', validationIconOf('epilogue', '程序校验 · 后日谈正文校验') !== STAGE_ICON.epilogue)
  check('字段完整性有独立图标', validationIconOf('turn', '程序校验 · 行动字段完整性') === 'list-checks')
  check('修复调用用修复图标', processIconOf({ stage: 'turn', label: '格式修复 · 行动回合', kind: 'repair' }) === 'cog')
  check('校验条目优先用校验图标', processIconOf({ stage: 'turn', label: '程序校验 · 行动输出格式校验', validationStage: 'turn' }) === 'checklist')
  check('主调用用阶段图标', processIconOf({ stage: 'epilogue', label: '后日谈' }) === 'sunrise')
  check('换一批有自己的图标', processIconOf({ stage: 'scene_generate', label: '生成场景候选', tagMode: 'reroll' }) === 'sparkles')
  check('重新生成有自己的图标', processIconOf({ stage: 'turn', label: '行动回合', tagMode: 'regenerate' }) === 'refresh')
  check('改写有自己的图标', processIconOf({ stage: 'turn', label: '行动回合', tagMode: 'rewrite' }) === 'pencil')
  check('三种操作标签图标互不重复', new Set(['sparkles', 'refresh', 'pencil']).size === 3)

}

  check('阶段注册表：名字互不重复', new Set(Object.values(STAGE_META).map((meta) => meta.name)).size === Object.keys(STAGE_META).length)
  check('阶段注册表：每个阶段都有进度文案与短名', Object.values(STAGE_META).every((meta) => meta.progress.startsWith('正在') && meta.short.length > 0 && meta.icon.length > 0))
  check('阶段注册表：图标互不重复', new Set(Object.values(STAGE_META).map((meta) => meta.icon)).size === Object.keys(STAGE_META).length)
  check('操作标签注册表完整', TAG_META.reroll.label === '换一批' && TAG_META.regenerate.label === '重新生成' && TAG_META.rewrite.label === '改写')
  check('操作标签图标互不重复', new Set(Object.values(TAG_META).map((meta) => meta.icon)).size === 3)
  check('步骤注册表覆盖时间线步骤', ['scene_select', 'truth_locked', 'opening', 'action', 'reasoning', 'accuse', 'failed_accusation', 'epilogue'].every((step) => step in STEP_META))
  check('步骤注册表图标互不重复', new Set(Object.values(STEP_META).map((meta) => meta.icon)).size === Object.keys(STEP_META).length)

  check('格式契约的阶段都已在注册表', Object.keys(FORMAT_CONTRACTS).every((stage) => stage in STAGE_META))
  check('除共享修复外每个阶段都有格式契约', Object.keys(STAGE_META).filter((stage) => stage !== 'format_repair').every((stage) => stage in FORMAT_CONTRACTS))
  check('提示词阶段都在注册表', PROMPT_DEFS.every((def) => def.stage === 'system' || def.stage in STAGE_META))
  check('工具白名单键都在注册表', Object.keys(STAGE_TOOL_WHITELIST).every((stage) => stage in STAGE_META))
  check('未知阶段不返回工具', getStageTools('not-a-stage').length === 0)

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)