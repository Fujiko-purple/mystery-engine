import { useEffect, useMemo, useRef, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { branchStatusDotClass, branchStatusLabel } from '../branch-display'
import { branchRows } from '../case-meta'
import { branchDisplayLabel } from '../branch-display'
import { downloadText } from '../download'
import { cx } from '../../../ui/cx'
import { Icon } from '../../../ui/Icon'
import { BrandMark } from './BrandMark'
import { SpinRing } from '../LoadingSpinner'
import { ConfirmDialog } from '../ConfirmDialog'
import { useBranchDeletion } from '../branch-delete'
import { revealCaseFolder } from '../../runtime/case-store-file'
import { resolveCaseFolder } from '../../runtime/case-store-idb'
import { confirmImportAsCopy, importCaseFromText } from '../import-case'
import { hasOpenModalLayer, isComposingKey } from '../../../ui/interaction'

/** 侧栏：品牌 + 新案件 + 导航 + 案件/分支树 + 底部外观。 */
export function Sidebar() {
  const session = useGameStore((s) => s.session)
  const loadCase = useGameStore((s) => s.loadCase)
  const init = useGameStore((s) => s.init)
  const bumpCases = useGameStore((s) => s.bumpCases)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const lobbyBusy = useGameStore((s) => s.lobbyBusy)
  const resumePrepPage = useGameStore((s) => s.resumePrepPage)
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
  const branchDelete = useBranchDeletion()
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
  const collapseOverlaySidebar = useShellStore((s) => s.collapseOverlaySidebar)

  // 新案件快捷键 Ctrl+Alt+N：侧栏以前标着「Ctrl N」却没有任何处理，而 Ctrl+N 在浏览器里是「新窗口」，
  // 网页拦不住，所以换成不冲突的组合。输入法组字中、或有弹窗开着时不触发。
  useEffect(() => {
    function onKey(event: KeyboardEvent): void {
      if (!event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return
      if (event.key.toLowerCase() !== 'n') return
      if (isComposingKey(event) || hasOpenModalLayer()) return
      event.preventDefault()
      const game = useGameStore.getState()
      if (!game.resumePrepPage() && !game.lobbyBusy) game.init()
      useShellStore.getState().setView('newcase')
      useShellStore.getState().collapseOverlaySidebar()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function importCase(file: File): void {
    void (async () => {
      try {
        const result = importCaseFromText(session.store, await file.text(), confirmImportAsCopy)
        if (result.ok) bumpCases()
        else if (result.message) alert('导入失败：' + result.message)
      } catch (error) {
        alert('导入失败：' + (error instanceof Error ? error.message : String(error)))
      }
    })()
  }

  return (
    <div className="surface-side flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 px-2.5 pb-1.5 pt-2.5">
        <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-[var(--text)]">
          <BrandMark size={18} rounded={4} />
          <span className="truncate">mystery engine</span>
        </span>
        <span className="flex-1" />
        <button type="button" onClick={toggleSidebar} title="收起侧栏（沉浸阅读）" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name="panel" size={15} strokeWidth={1.7} />
        </button>
      </div>

      <nav className="flex shrink-0 flex-col gap-px px-2 pb-2 pt-1">
        {/* 大厅阶段正在生成时不要重开会话：保留它，切回来还能看到进度 */}
        <SideRow
          icon={<Icon name="home" size={15} strokeWidth={1.7} />}
          label="大厅"
          onClick={() => { if (!resumePrepPage() && !lobbyBusy) init(); setView('lobby'); collapseOverlaySidebar() }}
        />
        <SideRow
          icon={<Icon name="plus" size={15} strokeWidth={1.8} />}
          label="新案件"
          hint="Ctrl Alt N"
          onClick={() => { if (!resumePrepPage() && !lobbyBusy) init(); setView('newcase'); collapseOverlaySidebar() }}
        />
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
                      if (isComposingKey(event)) return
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
                        void revealCaseFolder(resolveCaseFolder({ caseName: item.caseName, caseInstanceId: item.caseInstanceId }))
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
                                if (isComposingKey(event)) return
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
                              onClick={() => { loadCase(item.caseInstanceId, branch.branchId); setView('game'); collapseOverlaySidebar() }}
                              title={branchStatusLabel(branch.status, branch.outcome)}
                              className={cx('flex h-full min-w-0 flex-1 items-center gap-2 px-2 text-left text-[12px] transition', current ? 'text-[var(--text)]' : 'text-[var(--text-2)] hover:text-[var(--text)]')}
                            >
                              {generating
                                ? <RowSpinner />
                                : <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', branchStatusDotClass(branch.status, branch.outcome))} />}
                              <span className="min-w-0 flex-1 truncate">{branchDisplayLabel(
                                branch.title,
                                branch.parentBranchId ? item.branches.find((row) => row.branchId === branch.parentBranchId)?.title : undefined,
                                item.caseName,
                              )}</span>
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
                                  branchDelete.ask({
                                    caseInstanceId: item.caseInstanceId,
                                    branchId: branch.branchId,
                                    title: branch.title || item.caseName,
                                  })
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

      {branchDelete.dialog}
      <ConfirmDialog
        open={Boolean(pendingDeleteCase)}
        title="删除案件？"
        message={pendingDeleteCase
          ? '「' + pendingDeleteCase.caseName + '」的所有分支、快照与存档目录都会被删除。'
            + (tree.find((item) => item.caseInstanceId === pendingDeleteCase.caseInstanceId)?.branches.some((branch) => busyBranchIds.includes(branch.branchId))
              ? '其中有分支正在生成，删除会先中断生成，结果不会保存。'
              : '')
            + '此操作不可撤销。'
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

/** 行内的生成中转圈：与过程面板、生成进度卡共用同一个 SpinRing。 */
function RowSpinner({ size = 11 }: { size?: number }) {
  return (
    <span role="status" aria-label="生成中" title="生成中" className="shrink-0">
      <SpinRing size={size} thickness={1.5} color="var(--accent)" />
    </span>
  )
}

function SideRow({ icon, label, hint, onClick }: { icon: React.ReactNode; label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex h-[30px] items-center gap-2.5 rounded-md px-2 text-left text-[12.5px] text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
      <span className="flex h-4 w-4 shrink-0 items-center justify-center opacity-80">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 rounded border border-[var(--line)] px-1 text-[9.5px] text-[var(--text-3)]">{hint}</span>}
    </button>
  )
}