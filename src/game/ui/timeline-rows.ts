/**
 * 时间线行：把「当前分支自有快照」和「祖先分支继承来的快照」拼成一条完整时间线。
 *
 * 背景：
 * - 分叉时只把分叉点那一个 checkpoint 复制进新分支（forkBranch），更早的快照留在父分支；
 * - transcript（正文）是继承的，所以故事流完整，只有快照轴会看起来被截断；
 * - 存储层不允许跨分支复用 turnId，因此不能在分叉时把祖先快照整段复制过来，只能在读取时拼接。
 *
 * 约束：纯函数、零 React / 零存储依赖，便于单测。
 */
import type { BranchRef, TurnCheckpoint } from '../domain/checkpoint'

/** 时间线需要的分支信息：BranchRef + 展示名。 */
export interface TimelineBranch extends BranchRef {
  title?: string
}

/** 时间线上的一行。 */
export interface TimelineRow {
  checkpoint: TurnCheckpoint
  /** 这条快照属于哪个分支 */
  branchId: string
  /** 所属分支展示名（继承行用来提示「来自父分支 X」） */
  branchTitle: string
  /** true = 继承自祖先分支，只读展示，不能在本分支上直接分叉 */
  inherited: boolean
}

export interface BuildTimelineRowsInput {
  branches: readonly TimelineBranch[]
  currentBranchId: string | null
  /** 按分支取快照；调用方通常传 store.getCheckpoints(caseId, branchId) */
  getCheckpoints: (branchId: string) => readonly TurnCheckpoint[]
}

export interface TimelineRows {
  rows: TimelineRow[]
  /** 继承自祖先分支的行数（rows 前缀部分） */
  inheritedCount: number
  /** 本分支第一条自有快照的回合号；没有自有快照时为 null */
  ownStartTurnNumber: number | null
}

/** 祖先链最多走这么多层，防御脏数据造成的环。 */
const MAX_DEPTH = 64

export function buildTimelineRows(input: BuildTimelineRowsInput): TimelineRows {
  const byId = new Map<string, TimelineBranch>()
  for (const branch of input.branches) byId.set(branch.branchId, branch)

  const current = input.currentBranchId ? byId.get(input.currentBranchId) : undefined
  const ownRows: TimelineRow[] = current
    ? input.getCheckpoints(current.branchId).map((checkpoint) => ({
      checkpoint,
      branchId: current.branchId,
      branchTitle: current.title ?? '',
      inherited: false,
    }))
    : []

  const seen = new Set<string>(ownRows.map((row) => row.checkpoint.turnId))
  const visited = new Set<string>(current ? [current.branchId] : [])
  const blocks: TimelineRow[][] = []
  let node: TimelineBranch | undefined = current
  let depth = 0

  while (node && node.parentBranchId && depth < MAX_DEPTH) {
    depth += 1
    const child = node
    const parent = byId.get(child.parentBranchId!)
    if (!parent || visited.has(parent.branchId)) break
    visited.add(parent.branchId)

    const parentCheckpoints = input.getCheckpoints(parent.branchId)
    // 分叉点本身已经在子分支里，祖先侧只取它之前的部分。
    const forkIndex = child.forkFromTurnId
      ? parentCheckpoints.findIndex((checkpoint) => checkpoint.turnId === child.forkFromTurnId)
      : -1
    const source = forkIndex >= 0 ? parentCheckpoints.slice(0, forkIndex) : parentCheckpoints
    const inheritedRows: TimelineRow[] = []
    for (const checkpoint of source) {
      if (seen.has(checkpoint.turnId)) continue
      seen.add(checkpoint.turnId)
      inheritedRows.push({
        checkpoint,
        branchId: parent.branchId,
        branchTitle: parent.title ?? '',
        inherited: true,
      })
    }
    if (inheritedRows.length > 0) blocks.unshift(inheritedRows)
    node = parent
  }

  const inherited = blocks.flat()
  return {
    rows: [...inherited, ...ownRows],
    inheritedCount: inherited.length,
    ownStartTurnNumber: ownRows[0]?.checkpoint.turnNumber ?? null,
  }
}