import type { BranchStatus } from '../domain/checkpoint'
import type { EndingOutcome } from '../domain/state'
import type { CaseStore } from '../runtime/checkpoints'

/** 分支在 UI 里的展示信息：标题、状态、回合数、这一局的结局标题。 */
export interface BranchRow {
  branchId: string
  title: string
  status: BranchStatus
  turn: number
  outcome?: EndingOutcome
  endingTitle: string
}

/** 统一从 store 读分支展示信息；侧栏、总档案、档案弹窗共用这一份。 */
export function branchRows(store: CaseStore, caseId: string): BranchRow[] {
  return store.listBranches(caseId).map((branch) => {
    const checkpoints = store.getCheckpoints(caseId, branch.branchId)
    const last = checkpoints[checkpoints.length - 1]
    return {
      branchId: branch.branchId,
      title: branch.title,
      status: branch.status,
      turn: last?.turnNumber ?? 0,
      outcome: last?.gameState.ending?.outcome,
      endingTitle: last?.gameState.ending?.title ?? '',
    }
  })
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
