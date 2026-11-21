/**
 * 删除分支/案件的唯一入口：侧栏、档案弹窗、总档案都走这里。
 *
 * 之前三处 UI 各写了一份确认框 + 删除逻辑，文案和行为容易漂移；现在统一：
 * - 该案只剩一条分支时，删除 = 删整个案件（含存档目录与浏览器副本）；
 * - 否则只删这一条分支——分支互相独立，子分支不受影响（存储层 deleteBranch 负责）。
 */

import { useState, type ReactNode } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { branchRows } from './case-meta'
import { useGameStore } from '../store'

export interface BranchDeleteRequest {
  caseInstanceId: string
  branchId: string
  /** 分支标题，用于确认框文案 */
  title: string
  /** 删除成功后调用方自己的清理（清选中态、刷新列表等） */
  onDeleted?: () => void
}

export function useBranchDeletion(): {
  ask: (request: BranchDeleteRequest) => void
  dialog: ReactNode
} {
  const [pending, setPending] = useState<BranchDeleteRequest | null>(null)
  const session = useGameStore((s) => s.session)
  const deleteCase = useGameStore((s) => s.deleteCase)
  const loadCase = useGameStore((s) => s.loadCase)

  const isLastBranch = (() => {
    if (!pending) return false
    try { return branchRows(session.store, pending.caseInstanceId).length <= 1 } catch { return false }
  })()

  return {
    ask: (request) => setPending(request),
    dialog: (
      <ConfirmDialog
        open={Boolean(pending)}
        title={isLastBranch ? '删除整个案件？' : '删除分支？'}
        message={pending
          ? '「' + pending.title + '」会从档案中移除，对应文件也会删掉。'
            + (isLastBranch ? '这是该案最后一个分支，案件本身也会一并删除。' : '')
            + '此操作不可撤销。'
          : ''}
        confirmLabel={isLastBranch ? '删除案件' : '删除分支'}
        onConfirm={() => {
          const target = pending
          setPending(null)
          if (!target) return
          try {
            const current = useGameStore.getState().session
            const last = branchRows(current.store, target.caseInstanceId).length <= 1
            if (last) {
              void deleteCase(target.caseInstanceId)
            } else {
              const deletingCurrent = target.branchId === current.branchId
              current.store.deleteBranch(target.caseInstanceId, target.branchId)
              useGameStore.getState().bumpCases()
              if (deletingCurrent) loadCase(target.caseInstanceId)
            }
            target.onDeleted?.()
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPending(null)}
      />
    ),
  }
}
