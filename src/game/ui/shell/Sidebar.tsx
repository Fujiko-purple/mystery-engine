import { useMemo, useRef, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { branchStatusDotClass, branchStatusLabel } from '../branch-display'
import { branchRows } from '../case-meta'
import { cx } from '../../../ui/cx'
import { Icon } from '../../../ui/Icon'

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
            <div key={item.caseInstanceId}>
              <button
                type="button"
                onClick={() => setCaseOverrides((current) => ({ ...current, [item.caseInstanceId]: !open }))}
                className="group flex h-[30px] w-full items-center gap-1.5 rounded-md px-2 text-left text-[12.5px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]"
              >
                <Icon name="chevron" size={12} strokeWidth={2} className={cx('shrink-0 text-[var(--text-3)] transition-transform', open && 'rotate-90')} />
                <Icon name="folder" size={15} className="shrink-0 text-[#7aaaff] opacity-90" />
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
          <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={15} strokeWidth={1.7} />
        </button>
        <button type="button" onClick={() => openSettings('appearance')} title="壁纸与外观" className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name="picture" size={15} strokeWidth={1.7} />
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
