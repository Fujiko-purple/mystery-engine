/**
 * 设置 · 总档案（玩到结局的案件与已结束分支回顾）。从 SettingsPanels.tsx 原样拆出。
 */

import { useMemo, useState } from 'react'
import { Icon } from '../../../ui/Icon'
import { cx } from '../../../ui/cx'
import type { CaseInstance } from '../../domain/checkpoint'
import { listFinishedCases } from '../../runtime/history'
import { useGameStore } from '../../store'
import { CaseBlueprintPanel } from '../CaseBlueprintPanel'
import { ConfirmDialog } from '../ConfirmDialog'
import { StoryReviewModal } from '../StoryReviewModal'
import { useBranchDeletion } from '../branch-delete'
import { branchStatusLabel } from '../branch-display'
import { caseTruthViewable, caseTypeLabel, finishedBranchRows } from '../case-meta'
import { PanelHeader } from './shared'

/** 总档案：只记录玩到结局的案件；一个案件留一条，点开看已结束分支的完整回顾。 */
export function SettingsFinishedArchive() {
  const session = useGameStore((s) => s.session)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const [openId, setOpenId] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ caseId: string; branchId: string } | null>(null)
  const [mode, setMode] = useState<'review' | 'truth'>('review')
  const [pendingDelete, setPendingDelete] = useState<{ caseId: string; caseName: string; branches: number } | null>(null)
  /** 玩家在「破案或揭晓后可看」上明确点了「仍要查看」的案件（只在本次打开设置期间有效） */
  const [truthUnlocked, setTruthUnlocked] = useState<Record<string, boolean>>({})
  /** 等待确认「仍要查看预生成真相」的案件 */
  const [pendingTruth, setPendingTruth] = useState<{ caseId: string; caseName: string } | null>(null)
  const branchDelete = useBranchDeletion()
  const deleteCase = useGameStore((s) => s.deleteCase)

  const rows = useMemo(() => {
    void casesRevision
    try {
      const store = session.store
      const all = store.listCases()
        .map((item) => store.getCase(item.caseInstanceId))
        .filter((item): item is CaseInstance => !!item)
      return listFinishedCases(all).map((item) => ({
        case: item,
        branches: finishedBranchRows(store, item.caseInstanceId),
      }))
    } catch {
      return []
    }
  }, [session, casesRevision])

  // 「预生成真相」必须由玩家显式选中案件，不再默认展示列表第一个案件的底牌
  const truthCaseId = selected?.caseId || openId || null
  const truthRow = truthCaseId ? rows.find((row) => row.case.caseInstanceId === truthCaseId) ?? null : null
  // 揭晓状态没有写进存档：当前正在看的这一局刚点过「揭晓完整真相」也算
  const revealedInSession = !!truthCaseId
    && session.caseInstanceId === truthCaseId
    && session.state.ending?.truthRevealedToPlayer === true
  const truthViewable = !!truthRow && (
    truthUnlocked[truthRow.case.caseInstanceId] === true
    || revealedInSession
    || caseTruthViewable(truthRow.branches)
  )

  return (
    // 面板根节点本身就是「占满内容区」的 flex 列：h-full 要先有确定高度的父级才算数，
    // 原来是普通 block、height:auto，h-full 拿不到高度，整页（连吸顶目录条）就跟着外层滚走。
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="总档案" desc="只记录玩到结局的案件；点开案件文件夹，选一个分支直接看完整回顾。" icon="book" />
      <div className="flex min-h-0 flex-1">
        <div className="flex w-[268px] shrink-0 flex-col overflow-y-auto border-r border-[var(--line)] pr-2">
          {rows.length === 0 ? (
            <p className="px-2 py-4 text-[11.5px] leading-6 text-[var(--text-3)]">还没有玩到结局的案件。玩完一局后，这里会出现它的记录；未结束的对局在「档案」里看。</p>
          ) : rows.map(({ case: item, branches }) => {
            const open = openId === item.caseInstanceId
            return (
              <div key={item.caseInstanceId} className="group">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : item.caseInstanceId)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left transition hover:bg-[var(--bg-hover)]"
                  >
                    <Icon name="chevron" size={12} strokeWidth={2} className={cx('shrink-0 text-[var(--text-3)] transition-transform', open && 'rotate-90')} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{item.caseName}</span>
                      <span className="mt-0.5 block truncate text-[10.5px] text-[var(--text-3)]">{caseTypeLabel(item.caseType)} · {branches.length} 个结局 · {item.createdAt.slice(0, 10)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    title="删除这个案件文件"
                    aria-label="删除案件"
                    onClick={() => setPendingDelete({ caseId: item.caseInstanceId, caseName: item.caseName, branches: branches.length })}
                    className="shrink-0 rounded-md p-1 text-[var(--text-3)] opacity-40 transition hover:text-red-300 group-hover:opacity-100"
                  >
                    <Icon name="trash" size={14} strokeWidth={1.7} />
                  </button>
                </div>
                {open && branches.map((branch) => {
                  const active = selected?.caseId === item.caseInstanceId && selected?.branchId === branch.branchId
                  return (
                    <div key={branch.branchId} className="group/branch mb-0.5 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => { setSelected({ caseId: item.caseInstanceId, branchId: branch.branchId }); setMode('review') }}
                        className={cx(
                          'flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-7 pr-2 text-left text-[11.5px] transition',
                          active ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{branch.title}</span>
                        <span className="shrink-0 text-[10px] text-[var(--text-3)]">{branch.endingTitle || branchStatusLabel(branch.status)}</span>
                      </button>
                      <button
                        type="button"
                        title="删除这条分支（对应文件一并删除）"
                        aria-label="删除分支"
                        onClick={() => branchDelete.ask({
                          caseInstanceId: item.caseInstanceId,
                          branchId: branch.branchId,
                          title: branch.title,
                          onDeleted: () => setSelected((value) => (value?.branchId === branch.branchId ? null : value)),
                        })}
                        className="shrink-0 rounded-md p-1 text-[var(--text-3)] opacity-40 transition hover:text-red-300 group-hover/branch:opacity-100"
                      >
                        <Icon name="trash" size={12} strokeWidth={1.7} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
        {/* min-h-0 是让「文档区自己滚」的关键：缺了它，flex 子项撑到内容高度，
            整个设置页就开始滚（吸顶的目录条也就跟着滚走了）。 */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col pl-3">
          <div className="mb-2 flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setMode('review')}
              className={cx('h-[26px] rounded-md px-2 text-[11.5px] transition', mode === 'review' ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')}
            >
              案件回顾
            </button>
            <button
              type="button"
              onClick={() => setMode('truth')}
              className={cx('h-[26px] rounded-md px-2 text-[11.5px] transition', mode === 'truth' ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')}
            >
              预生成真相
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {mode === 'truth' ? (
              truthRow ? (
                truthViewable ? (
                  <CaseBlueprintPanel caseId={truthRow.case.caseInstanceId} />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[12px] leading-6 text-[var(--text-3)]">
                    <p>
                      《{truthRow.case.caseName}》还没有破案，也没有在结局卡上揭晓过真相。<br />
                      破案或揭晓后可看；你也可以先从关键回合分支再试一次。
                    </p>
                    <button
                      type="button"
                      onClick={() => setPendingTruth({ caseId: truthRow.case.caseInstanceId, caseName: truthRow.case.caseName })}
                      className="h-[28px] rounded-md border border-[var(--line)] px-3 text-[11.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      仍要查看（剧透）
                    </button>
                  </div>
                )
              ) : (
                <div className="flex h-full items-center justify-center px-6 text-center text-[12px] leading-6 text-[var(--text-3)]">左边选一个案件，这里会显示它的预生成真相。</div>
              )
            ) : selected ? (
              <StoryReviewModal
                embedded
                open
                caseId={selected.caseId}
                branchId={selected.branchId}
                onClose={() => setSelected(null)}
              />
            ) : (
              <div className="flex h-full items-center justify-center px-6 text-center text-[12px] leading-6 text-[var(--text-3)]">
                左边选一个已结束的分支，这里会显示它的完整回顾。
              </div>
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={!!pendingDelete}
        title="删除案件文件？"
        message={pendingDelete ? '《' + pendingDelete.caseName + '》的 ' + pendingDelete.branches + ' 条分支、全部正文与记录都会被删除，且不可撤销。' : ''}
        confirmLabel="删除案件"
        tone="danger"
        onConfirm={() => {
          if (!pendingDelete) return
          try {
            // 和侧栏、branch-delete 走同一个入口：连同存档目录（case.json + journals）与浏览器副本一起删。
            // 以前这里只删内存，磁盘上留着含真相的 case.json 和运行记录。
            void deleteCase(pendingDelete.caseId)
            setSelected((value) => (value?.caseId === pendingDelete.caseId ? null : value))
            setOpenId((value) => (value === pendingDelete.caseId ? null : value))
            setPendingDelete(null)
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
      <ConfirmDialog
        open={!!pendingTruth}
        title="查看完整真相？"
        message={pendingTruth ? '《' + pendingTruth.caseName + '》的凶手 / 真相、每个人物隐瞒的事和全部证据都会直接摊开。看过之后，再去这个案件的其他分支里推理就没有悬念了。' : ''}
        confirmLabel="仍要查看"
        tone="primary"
        onConfirm={() => {
          if (pendingTruth) setTruthUnlocked((value) => ({ ...value, [pendingTruth.caseId]: true }))
          setPendingTruth(null)
        }}
        onCancel={() => setPendingTruth(null)}
      />
      {branchDelete.dialog}
    </div>
  )
}
