import { useMemo, useRef, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { branchStatusDotClass, branchStatusLabel } from '../branch-display'
import { branchRows, branchSubtreeIds } from '../case-meta'
import { downloadText } from '../download'
import { cx } from '../../../ui/cx'
import { Icon } from '../../../ui/Icon'
import { ConfirmDialog } from '../ConfirmDialog'
import { caseFolderOf, revealCaseFolder } from '../../runtime/case-store-file'

/** 侧栏：品牌 + 新案件 + 导航 + 案件/分支树 + 底部外观。 */
export function Sidebar() {
  const session = useGameStore((s) => s.session)
  const loadCase = useGameStore((s) => s.loadCase)
  const init = useGameStore((s) => s.init)
  const bumpCases = useGameStore((s) => s.bumpCases)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const busyBranchIds = useGameStore((s) => s.busyBranchIds)
  const theme = useShellStore((s) => s.theme)
  const setTheme = useShellStore((s) => s.setTheme)
  const toggleSidebar = useShellStore((s) => s.toggleSidebar)
  const openSettings = useShellStore((s) => s.openSettings)
  const setView = useShellStore((s) => s.setView)
  const renameCase = useGameStore((s) => s.renameCase)
  const deleteCase = useGameStore((s) => s.deleteCase)
  // 案件默认展开当前案；点文件夹可强制收起/展开（覆盖默认）。
  const [caseOverrides, setCaseOverrides] = useState<Record<string, boolean>>({})
  // 案件行的「…」菜单 / 重命名 / 删除确认
  const [caseMenu, setCaseMenu] = useState<string | null>(null)
  const [renamingCase, setRenamingCase] = useState<{ caseInstanceId: string; value: string } | null>(null)
  const [pendingDeleteCase, setPendingDeleteCase] = useState<{ caseInstanceId: string; caseName: string } | null>(null)
  const [branchMenu, setBranchMenu] = useState<string | null>(null)
  const [renamingBranch, setRenamingBranch] = useState<{ caseInstanceId: string; branchId: string; value: string } | null>(null)
  const [pendingDeleteBranch, setPendingDeleteBranch] = useState<{ caseInstanceId: string; caseName: string; branchId: string; title: string; subtreeSize: number; deletesCase: boolean } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const tree = useMemo(() => {
    void casesRevision
    try {
      return session.store.listCases().map((item) => {
        const branches = branchRows(session.store, item.caseInstanceId)
        return { ...item, branches }
      })
    } catch {
      return []
    }
  }, [session, casesRevision])

  const currentCaseId = session.caseInstanceId
  const currentBranchId = session.branchId


  function importCase(file: File): void {
    void (async () => {
      try {
        const parsed = JSON.parse(await file.text()) as unknown
        session.store.importCase(parsed)
        bumpCases()
      } catch (error) {
        alert('导入失败：' + (error instanceof Error ? error.message : String(error)))
      }
    })()
  }

  return (
    <div className="surface-side flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-2.5 pb-1.5 pt-2.5">
        <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-[var(--text)]">
          <img src="/brand.png" alt="" className="h-[18px] w-[18px] shrink-0 rounded-[4px] object-cover transition-transform duration-150 hover:scale-125" />
          <span className="truncate">mystery engine</span>
        </span>
        <span className="flex-1" />
        <button type="button" onClick={toggleSidebar} title="收起侧栏（沉浸阅读）" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name="panel" size={15} strokeWidth={1.7} />
        </button>
      </div>

      <div className="shrink-0 px-2 pb-1 pt-1.5">
        <button type="button" onClick={() => { init(); setView('newcase') }} className="flex h-[34px] w-full items-center gap-2 rounded-md bg-[var(--bg-hover)] px-2.5 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-active)]">
          <Icon name="plus" size={15} strokeWidth={1.8} />
          <span>新案件</span>
          <span className="ml-auto rounded border border-[var(--line)] px-1 text-[10px] text-[var(--text-3)]">Ctrl N</span>
        </button>
      </div>

      <nav className="flex shrink-0 flex-col gap-px px-2 pb-2">
        <SideRow icon={<Icon name="home" size={15} strokeWidth={1.7} />} label="大厅" onClick={() => { init(); setView('lobby') }} />
        <SideRow icon={<Icon name="upload" size={15} strokeWidth={1.7} />} label="导入案件" onClick={() => fileRef.current?.click()} />
        <SideRow icon={<Icon name="cog" size={15} strokeWidth={1.7} />} label="设置" onClick={() => openSettings('overview')} />
      </nav>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) importCase(file)
        }}
      />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        <div className="flex items-center gap-2 px-2 pb-1 pt-2 text-[11px] tracking-[0.04em] text-[var(--text-3)]">
          <span>案件</span>
        </div>
        {tree.length === 0 && <p className="px-2 py-3 text-[11px] leading-5 text-[var(--text-3)]">还没有案件。点左上角「新案件」开始。</p>}
        {tree.map((item) => {
          const open = caseOverrides[item.caseInstanceId] ?? item.caseInstanceId === currentCaseId
          return (
            <div key={item.caseInstanceId} className="relative">
              {renamingCase?.caseInstanceId === item.caseInstanceId ? (
                <div className="flex h-[30px] items-center gap-1.5 rounded-md px-2">
                  <Icon name="folder" size={15} className="shrink-0 text-[#7aaaff] opacity-90" />
                  <input
                    autoFocus
                    value={renamingCase.value}
                    onChange={(event) => setRenamingCase({ ...renamingCase, value: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') { void renameCase(item.caseInstanceId, renamingCase.value); setRenamingCase(null) }
                      if (event.key === 'Escape') setRenamingCase(null)
                    }}
                    onBlur={() => { void renameCase(item.caseInstanceId, renamingCase.value); setRenamingCase(null) }}
                    className="min-w-0 flex-1 rounded border border-[var(--line-strong)] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[12px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
              ) : (
                <div className="group flex h-[30px] items-center rounded-md transition hover:bg-[var(--bg-hover)]">
                  <button
                    type="button"
                    onClick={() => setCaseOverrides((current) => ({ ...current, [item.caseInstanceId]: !open }))}
                    className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[12.5px] text-[var(--text)]"
                  >
                    <Icon name="chevron" size={12} strokeWidth={2} className={cx('shrink-0 text-[var(--text-3)] transition-transform', open && 'rotate-90')} />
                    <Icon name="folder" size={15} className="shrink-0 text-[#7aaaff] opacity-90" />
                    <span className="min-w-0 flex-1 truncate">{item.caseName}</span>
                    {item.branches.some((branch) => busyBranchIds.includes(branch.branchId)) && <RowSpinner size={10} />}
                    <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--text-3)]">{item.branches.length}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="案件操作"
                    title="案件操作"
                    onClick={(event) => { event.stopPropagation(); setCaseMenu(caseMenu === item.caseInstanceId ? null : item.caseInstanceId) }}
                    className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-3)] opacity-0 transition hover:bg-[var(--bg-active)] hover:text-[var(--text)] group-hover:opacity-100"
                  >
                    <span className="text-[12px] leading-none">···</span>
                  </button>
                </div>
              )}
              {caseMenu === item.caseInstanceId && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCaseMenu(null)} />
                  <div className="absolute right-1 top-[28px] z-50 w-[168px] overflow-hidden rounded-lg border border-[var(--line-strong)] bg-[var(--bg-elevated,var(--bg-hover))] py-1 shadow-2xl backdrop-blur">
                    <button
                      type="button"
                      onClick={() => { setCaseMenu(null); setRenamingCase({ caseInstanceId: item.caseInstanceId, value: item.caseName }) }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <Icon name="pencil" size={12} />重命名
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCaseMenu(null)
                        void revealCaseFolder(caseFolderOf({ caseName: item.caseName, caseInstanceId: item.caseInstanceId }))
                          .then((result) => { if (!result.ok) useGameStore.getState().setNotice('打不开文件夹：' + (result.error ?? '未知原因')) })
                      }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
                    >
                      <Icon name="folder" size={12} />在文件夹显示
                    </button>
                    <div className="my-1 h-px bg-[var(--line)]" />
                    <button
                      type="button"
                      onClick={() => { setCaseMenu(null); setPendingDeleteCase({ caseInstanceId: item.caseInstanceId, caseName: item.caseName }) }}
                      className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-red-300 transition hover:bg-red-500/10"
                    >
                      <Icon name="trash" size={12} />删除案件
                    </button>
                  </div>
                </>
              )}
              {open && (
                <div className="pb-1 pl-3.5">
                  {item.branches.map((branch) => {
                    const current = item.caseInstanceId === currentCaseId && branch.branchId === currentBranchId
                    const generating = busyBranchIds.includes(branch.branchId)
                    const isRenaming = renamingBranch?.branchId === branch.branchId && renamingBranch.caseInstanceId === item.caseInstanceId
                    return (
                      <div key={branch.branchId} className="group/branch relative">
                        {isRenaming ? (
                          <div className="flex h-[30px] items-center gap-2 rounded-md px-2">
                            <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', branchStatusDotClass(branch.status, branch.outcome))} />
                            <input
                              autoFocus
                              value={renamingBranch.value}
                              onChange={(event) => setRenamingBranch({ ...renamingBranch, value: event.target.value })}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  try { session.store.renameBranch(item.caseInstanceId, branch.branchId, renamingBranch.value); bumpCases() } catch (error) { alert('重命名失败：' + (error instanceof Error ? error.message : String(error))) }
                                  setRenamingBranch(null)
                                }
                                if (event.key === 'Escape') setRenamingBranch(null)
                              }}
                              className="min-w-0 flex-1 rounded border border-[var(--line-strong)] bg-[var(--bg-hover)] px-1.5 py-0.5 text-[11.5px] text-[var(--text)] outline-none focus:border-[var(--accent)]"
                            />
                          </div>
                        ) : (
                          <div className={cx('flex h-[30px] items-center rounded-md transition', current ? 'bg-[var(--bg-active)]' : 'hover:bg-[var(--bg-hover)]')}>
                            <button
                              type="button"
                              onClick={() => { loadCase(item.caseInstanceId, branch.branchId); setView('game') }}
                              title={branchStatusLabel(branch.status, branch.outcome)}
                              className={cx('flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left text-[12px] transition', current ? 'text-[var(--text)]' : 'text-[var(--text-2)] hover:text-[var(--text)]')}
                            >
                              {generating
                                ? <RowSpinner />
                                : <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', branchStatusDotClass(branch.status, branch.outcome))} />}
                              <span className="min-w-0 flex-1 truncate">{branch.title}</span>
                              <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--text-3)]">
                                {generating ? '生成中' : branch.turn > 0 ? '第' + branch.turn + '回合' : '未开始'}
                              </span>
                            </button>
                            <button
                              type="button"
                              aria-label="分支操作"
                              title="分支操作"
                              onClick={(event) => { event.stopPropagation(); setBranchMenu(branchMenu === branch.branchId ? null : branch.branchId) }}
                              className="mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-3)] opacity-0 transition hover:bg-[var(--bg-active)] hover:text-[var(--text)] group-hover/branch:opacity-100"
                            >
                              <span className="text-[12px] leading-none">···</span>
                            </button>
                          </div>
                        )}
                        {branchMenu === branch.branchId && (
                          <>
                            <div className="fixed inset-0 z-40" onClick={() => setBranchMenu(null)} />
                            <div className="absolute right-1 top-[28px] z-50 w-[168px] overflow-hidden rounded-lg border border-[var(--line-strong)] bg-[var(--bg-hover)] py-1 shadow-2xl backdrop-blur">
                              <button
                                type="button"
                                onClick={() => { setBranchMenu(null); setRenamingBranch({ caseInstanceId: item.caseInstanceId, branchId: branch.branchId, value: branch.title }) }}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-active)] hover:text-[var(--text)]"
                              >
                                <Icon name="pencil" size={12} />重命名
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setBranchMenu(null)
                                  try {
                                    const json = session.store.exportBranchJson(item.caseInstanceId, branch.branchId)
                                    downloadText((branch.title || item.caseName) + '.json', json)
                                  } catch (error) { alert('导出失败：' + (error instanceof Error ? error.message : String(error))) }
                                }}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-active)] hover:text-[var(--text)]"
                              >
                                <Icon name="download" size={12} />导出这条分支
                              </button>
                              <div className="my-1 h-px bg-[var(--line)]" />
                              <button
                                type="button"
                                onClick={() => {
                                  setBranchMenu(null)
                                  {
                                    const subtreeSize = branchSubtreeIds(item.branches, branch.branchId).length
                                    setPendingDeleteBranch({
                                      caseInstanceId: item.caseInstanceId,
                                      caseName: item.caseName,
                                      branchId: branch.branchId,
                                      title: branch.title || item.caseName,
                                      subtreeSize,
                                      // 删到最后一个分支 = 删掉整个案件（含存档目录）
                                      deletesCase: subtreeSize === item.branches.length,
                                    })
                                  }
                                }}
                                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11.5px] text-red-300 transition hover:bg-red-500/10"
                              >
                                <Icon name="trash" size={12} />删除分支
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="flex shrink-0 items-center gap-1 border-t border-[var(--line)] px-2 py-1.5">
        <button type="button" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title="日夜模式" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={15} strokeWidth={1.7} />
        </button>
        <button type="button" onClick={() => openSettings('appearance')} title="壁纸与外观" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name="picture" size={15} strokeWidth={1.7} />
        </button>
        <span className="ml-1 min-w-0 flex-1 truncate text-[10.5px] text-[var(--text-3)]">本地档案 · {Math.max(1, Math.round(session.store.getStorageBytes() / 1024))} KB</span>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDeleteBranch)}
        title={pendingDeleteBranch?.deletesCase ? '删除整个案件？' : '删除分支？'}
        message={pendingDeleteBranch
          ? pendingDeleteBranch.deletesCase
            ? '「' + pendingDeleteBranch.title + '」是该案最后一个分支：删除会连同整个案件「' + pendingDeleteBranch.caseName + '」及其存档目录一起删除。此操作不可撤销。'
            : '「' + pendingDeleteBranch.title + '」'
              + (pendingDeleteBranch.subtreeSize > 1 ? '及其 ' + (pendingDeleteBranch.subtreeSize - 1) + ' 个子分支' : '')
              + '会从档案里移除，对应文件也会删掉；案件和其它分支保留。此操作不可撤销。'
          : ''}
        confirmLabel="删除分支"
        onConfirm={() => {
          const target = pendingDeleteBranch
          setPendingDeleteBranch(null)
          if (!target) return
          try {
            if (target.deletesCase) {
              void deleteCase(target.caseInstanceId)
              return
            }
            const deletingCurrent = target.branchId === session.branchId
            session.store.deleteBranch(target.caseInstanceId, target.branchId, { cascade: true })
            bumpCases()
            if (deletingCurrent) loadCase(target.caseInstanceId)
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPendingDeleteBranch(null)}
      />
      <ConfirmDialog
        open={Boolean(pendingDeleteCase)}
        title="删除案件？"
        message={pendingDeleteCase
          ? '「' + pendingDeleteCase.caseName + '」的所有分支、快照与存档目录都会被删除。此操作不可撤销。'
          : ''}
        confirmLabel="删除案件"
        onConfirm={() => {
          if (pendingDeleteCase) void deleteCase(pendingDeleteCase.caseInstanceId)
          setPendingDeleteCase(null)
        }}
        onCancel={() => setPendingDeleteCase(null)}
      />
    </div>
  )
}

/** 行内的生成中转圈：DSH 那种空心圆圈。 */
function RowSpinner({ size = 11 }: { size?: number }) {
  return (
    <span
      role="status"
      aria-label="生成中"
      title="生成中"
      className="shrink-0 animate-spin rounded-full border-[1.5px] border-[var(--accent)] border-t-transparent"
      style={{ width: size, height: size }}
    />
  )
}

function SideRow({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-[30px] items-center gap-2.5 rounded-md px-2 text-[12.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-80">{icon}</span>
      {label}
    </button>
  )
}
