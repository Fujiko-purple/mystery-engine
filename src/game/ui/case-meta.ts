import type { BranchStatus, CheckpointStepType } from '../domain/checkpoint'
import type { EndingOutcome } from '../domain/state'
import type { CaseStore } from '../runtime/checkpoints'

/** 分支在 UI 里的展示信息：标题、状态、快照数、这一局的结局标题。 */
export interface BranchRow {
  branchId: string
  parentBranchId: string | null
  title: string
  status: BranchStatus
  /** 最后一个快照的回合数；没有快照时为 0。 */
  turn: number
  outcome?: EndingOutcome
  endingTitle: string
  /** 该分支的快照数量。 */
  checkpointCount: number
  /** 最后一个快照的步骤类型；没有快照时 undefined。 */
  lastStepType?: CheckpointStepType
  /** true = 从历史节点分叉；false 且有父分支 = 从开场前分叉。 */
  forkedFromTurn: boolean
}

/** 统一从 store 读分支展示信息；侧栏、总档案、档案弹窗共用这一份。 */
export function branchRows(store: CaseStore, caseId: string): BranchRow[] {
  return store.listBranches(caseId).map((branch) => {
    const checkpoints = store.getCheckpoints(caseId, branch.branchId)
    const last = checkpoints[checkpoints.length - 1]
    return {
      branchId: branch.branchId,
      parentBranchId: branch.parentBranchId,
      title: branch.title,
      status: branch.status,
      turn: last?.turnNumber ?? 0,
      outcome: last?.gameState.ending?.outcome,
      endingTitle: last?.gameState.ending?.title ?? '',
      checkpointCount: checkpoints.length,
      lastStepType: last?.stepType,
      forkedFromTurn: !!branch.forkFromTurnId,
    }
  })
}

/** 自己 + 所有后代；删除分支时整棵子树一起删，避免必须先层层清子节点。 */
export function branchSubtreeIds(
  rows: ReadonlyArray<Pick<BranchRow, 'branchId' | 'parentBranchId'>>,
  branchId: string,
): string[] {
  const set = new Set<string>([branchId])
  let grew = true
  while (grew) {
    grew = false
    for (const item of rows) {
      if (item.parentBranchId && set.has(item.parentBranchId) && !set.has(item.branchId)) {
        set.add(item.branchId)
        grew = true
      }
    }
  }
  return [...set]
}

/** 案件类型的统一中文标签；UI 不再直接显示 murder / mystery / daily。 */
export function caseTypeLabel(type: string): string {
  if (type === 'murder') return '命案'
  if (type === 'mystery') return '悬疑'
  if (type === 'daily') return '日常'
  return type
}

/** 只保留已经结束的分支（总档案用）。 */
export function finishedBranchRows(store: CaseStore, caseId: string): BranchRow[] {
  return branchRows(store, caseId).filter((branch) => branch.status !== 'active')
}
