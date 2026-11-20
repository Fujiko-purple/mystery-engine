import type { BranchStatus } from '../domain/checkpoint'
import { OUTCOME_META, branchStatusText, outcomeStatusOfBranch, type OutcomeTone } from '../domain/outcome-meta'

/** 分支 ID 的稳定短码；只用于展示，不参与任何数据引用。 */
export function shortBranchId(branchId: string | null | undefined): string {
  if (!branchId) return '—'
  const raw = branchId.replace(/^branch-/, '')
  return 'b-' + raw.slice(-6)
}

/** 分支状态短名；只在 tooltip / 图例里出现，不在每个节点重复「进行中」。 */
export const BRANCH_STATUS_LABEL: Record<BranchStatus, string> = {
  active: OUTCOME_META.playing.short,
  win: OUTCOME_META.win.short,
  lose: OUTCOME_META.lose.short,
  social_fail: OUTCOME_META.social_fail.short,
  abandoned: OUTCOME_META.abandoned.short,
}

/**
 * 分支状态文案。
 * 传入该分支最后一次 ending.outcome 时，失败局会显示更精确的原因
 * （裁决失败 · 指认错误 / 证据不足）；没有结束信息时退回短名。
 */
export function branchStatusLabel(status: string, outcome?: string | null): string {
  return branchStatusText(status, outcome)
}

const OUTCOME_DOT_CLASS: Record<OutcomeTone, string> = {
  success: 'bg-emerald-400',
  danger: 'bg-red-400',
  warning: 'bg-slate-400',
  info: 'bg-amber-300',
  muted: 'bg-slate-600',
}

/** 状态点颜色：和标签共用同一张 tone 表，不再各写一套 switch。 */
export function branchStatusDotClass(status: string, outcome?: string | null): string {
  return OUTCOME_DOT_CLASS[OUTCOME_META[outcomeStatusOfBranch(status, outcome)].tone]
}

/** 时间线渲染需要的最小分支字段；BranchSummary 与测试夹具都可直接传入。 */
export interface BranchDisplayItem {
  branchId: string
  parentBranchId: string | null
  title?: string
  status: string
}

export interface BranchTreeNode<T extends BranchDisplayItem = BranchDisplayItem> {
  branch: T
  /** 相对父分支的短名；根分支默认「根分支」，自定义标题则保留。 */
  label: string
  depth: number
  children: BranchTreeNode<T>[]
}

export interface FlatBranchNode<T extends BranchDisplayItem = BranchDisplayItem> {
  branch: T
  label: string
  depth: number
}

function stripCaseName(title: string | undefined, caseName: string): string {
  const raw = (title ?? '').trim()
  if (!raw) return ''
  if (caseName && raw === caseName) return ''
  const prefix = caseName ? caseName + ' · ' : ''
  return prefix && raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw
}

/**
 * 分支展示名：运行层标题是「案件名 · 父分支 · 本分支」，
 * 父级已经在上一行展示过，所以这里只保留相对父级的一段。
 */
export function branchDisplayLabel(
  title: string | undefined,
  parentTitle: string | undefined,
  caseName: string,
): string {
  // undefined 表示没有父分支（根）；空字符串表示父分支存在但没有标题。
  if (parentTitle === undefined) {
    // 根分支默认标题就是案件名；去掉后为空时用「根分支」，用户自定义过则保留自定义名。
    return stripCaseName(title, caseName) || '根分支'
  }
  const full = stripCaseName(title, caseName)
  const parentFull = stripCaseName(parentTitle, caseName)
  const separator = ' · '
  if (parentFull && full.startsWith(parentFull + separator)) {
    return full.slice(parentFull.length + separator.length).trim() || '分支'
  }
  return full || '分支'
}

/**
 * 把分支列表整理成父子树。数据损坏（父分支不存在 / 自引用 / 环）时不丢节点：
 * 无父或父不存在的分支作为根，环里的孤立分支在最后按原顺序补成根，保证 UI 仍可读。
 */
export function buildBranchTree<T extends BranchDisplayItem>(
  branches: readonly T[],
  caseName: string,
): BranchTreeNode<T>[] {
  const byId = new Map<string, T>(branches.map((branch) => [branch.branchId, branch]))
  const childrenOf = new Map<string, T[]>()
  const roots: T[] = []
  for (const branch of branches) {
    const parent = branch.parentBranchId ? byId.get(branch.parentBranchId) : null
    if (!parent || parent.branchId === branch.branchId) {
      roots.push(branch)
      continue
    }
    const siblings = childrenOf.get(parent.branchId) ?? []
    siblings.push(branch)
    childrenOf.set(parent.branchId, siblings)
  }
  const visited = new Set<string>()
  function build(branch: T, depth: number): BranchTreeNode<T> {
    visited.add(branch.branchId)
    const parent = branch.parentBranchId ? byId.get(branch.parentBranchId) : undefined
    // 自引用按根处理，避免拿自己的标题当父标题。
    const parentTitle = parent && parent.branchId !== branch.branchId ? parent.title : undefined
    const children = (childrenOf.get(branch.branchId) ?? [])
      .filter((child) => !visited.has(child.branchId))
      .map((child) => build(child, depth + 1))
    return {
      branch,
      label: branchDisplayLabel(branch.title, parentTitle, caseName),
      depth,
      children,
    }
  }
  const tree = roots.map((branch) => build(branch, 0))
  for (const branch of branches) {
    if (!visited.has(branch.branchId)) tree.push(build(branch, 0))
  }
  return tree
}

/** 深度优先展平：手机端 select 与测试都用同一份顺序。 */
export function flattenBranchTree<T extends BranchDisplayItem>(
  nodes: readonly BranchTreeNode<T>[],
): FlatBranchNode<T>[] {
  const out: FlatBranchNode<T>[] = []
  function walk(list: readonly BranchTreeNode<T>[]): void {
    for (const node of list) {
      out.push({ branch: node.branch, label: node.label, depth: node.depth })
      walk(node.children)
    }
  }
  walk(nodes)
  return out
}
