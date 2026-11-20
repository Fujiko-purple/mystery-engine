import { useMemo, useRef, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { branchStatusDotClass, branchStatusLabel } from '../branch-display'
import { cx } from '../../../ui/cx'

/** 侧栏：品牌 + 新案件 + 导航 + 案件/分支树 + 底部外观。 */
export function Sidebar() {
  const session = useGameStore((s) => s.session)
  const loadCase = useGameStore((s) => s.loadCase)
  const init = useGameStore((s) => s.init)
  const bumpCases = useGameStore((s) => s.bumpCases)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const theme = useShellStore((s) => s.theme)
  const setTheme = useShellStore((s) => s.setTheme)
  const toggleSidebar = useShellStore((s) => s.toggleSidebar)
  const openSettings = useShellStore((s) => s.openSettings)
  const setView = useShellStore((s) => s.setView)
  // 案件默认展开当前案；点文件夹可强制收起/展开（覆盖默认）。
  const [caseOverrides, setCaseOverrides] = useState<Record<string, boolean>>({})
  const fileRef = useRef<HTMLInputElement>(null)

  const tree = useMemo(() => {
    void casesRevision
    try {
      return session.store.listCases().map((item) => {
        const branches = session.store.listBranches(item.caseInstanceId).map((branch) => {
          const checkpoints = session.store.getCheckpoints(item.caseInstanceId, branch.branchId)
          const last = checkpoints[checkpoints.length - 1]
          return {
            branchId: branch.branchId,
            title: branch.title,
            status: branch.status,
            outcome: last?.gameState.ending?.outcome,
            turn: last?.turnNumber ?? 0,
          }
        })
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
    <div className="flex h-full min-h-0 flex-col bg-[color-mix(in_srgb,var(--bg-side)_calc(var(--bg-alpha,1)*100%),transparent)]">
      <div className="flex shrink-0 items-center gap-2 px-2.5 pb-1.5 pt-2.5">
        <span className="flex min-w-0 items-center gap-2 text-[12.5px] font-semibold text-[var(--text)]">
          <span className="h-4 w-4 shrink-0 rounded-[4px] bg-[linear-gradient(135deg,var(--accent),#8f7bff)] opacity-90" />
          <span className="truncate">mystery engine</span>
        </span>
        <span className="flex-1" />
        <button type="button" onClick={toggleSidebar} title="收起侧栏（沉浸阅读）" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <PanelIcon />
        </button>
      </div>

      <div className="shrink-0 px-2 pb-1 pt-1.5">
        <button type="button" onClick={() => { init(); setView('newcase') }} className="flex h-[34px] w-full items-center gap-2 rounded-md bg-[var(--bg-hover)] px-2.5 text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-active)]">
          <PlusIcon />
          <span>新案件</span>
          <span className="ml-auto rounded border border-[var(--line)] px-1 text-[10px] text-[var(--text-3)]">Ctrl N</span>
        </button>
      </div>

      <nav className="flex shrink-0 flex-col gap-px px-2 pb-2">
        <SideRow icon={<HomeIcon />} label="大厅" onClick={() => { init(); setView('lobby') }} />
        <SideRow icon={<UploadIcon />} label="导入案件" onClick={() => fileRef.current?.click()} />
        <SideRow icon={<CogIcon />} label="设置" onClick={() => openSettings('overview')} />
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
            <div key={item.caseInstanceId}>
              <button
                type="button"
                onClick={() => setCaseOverrides((current) => ({ ...current, [item.caseInstanceId]: !open }))}
                className="group flex h-[30px] w-full items-center gap-1.5 rounded-md px-2 text-left text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={cx('h-3 w-3 shrink-0 text-[var(--text-3)] transition-transform', open && 'rotate-90')}><path d="m9 6 6 6-6 6" /></svg>
                <svg viewBox="0 0 24 24" fill="currentColor" className="h-[15px] w-[15px] shrink-0 text-[#7aaaff] opacity-90"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
                <span className="min-w-0 flex-1 truncate">{item.caseName}</span>
                <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--text-3)]">{item.branches.length}</span>
              </button>
              {open && (
                <div className="pb-1 pl-3.5">
                  {item.branches.map((branch) => {
                    const current = item.caseInstanceId === currentCaseId && branch.branchId === currentBranchId
                    const generating = branch.branchId === busyBranchId
                    return (
                      <button
                        key={branch.branchId}
                        type="button"
                        onClick={() => { loadCase(item.caseInstanceId, branch.branchId); setView('game') }}
                        title={branchStatusLabel(branch.status, branch.outcome)}
                        className={cx(
                          'flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition',
                          current ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
                        )}
                      >
                        <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', generating ? 'bg-[var(--accent)]' : branchStatusDotClass(branch.status, branch.outcome))} />
                        <span className="min-w-0 flex-1 truncate">{branch.title}</span>
                        <span className="shrink-0 text-[10.5px] tabular-nums text-[var(--text-3)]">
                          {generating ? '生成中' : branch.turn > 0 ? '第' + branch.turn + '回合' : '未开始'}
                        </span>
                      </button>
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
          {theme === 'dark' ? <MoonIcon /> : <SunIcon />}
        </button>
        <button type="button" onClick={() => openSettings('appearance')} title="壁纸与外观" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m4 18 5-4 4 3 3-2 4 3" /></svg>
        </button>
        <span className="ml-1 min-w-0 flex-1 truncate text-[10.5px] text-[var(--text-3)]">本地档案 · {Math.max(1, Math.round(session.store.getStorageBytes() / 1024))} KB</span>
      </div>
    </div>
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

function PanelIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
}
function PlusIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-[15px] w-[15px]"><path d="M12 5v14M5 12h14" /></svg>
}
function HomeIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><path d="M3 10.5 12 3l9 7.5V21H3z" /></svg>
}
function UploadIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3" /></svg>
}
function CogIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15H4.5a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 6.1 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10.4 4.6h.1a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.1a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
}
function MoonIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
}
function SunIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[15px] w-[15px]"><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M4 12H2m20 0h-2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19" /></svg>
}
