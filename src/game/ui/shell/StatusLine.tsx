import { useMemo } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { cx } from '../../../ui/cx'

/**
 * 对局顶栏：一行信息 + 右侧面板入口。
 * 设计稿 §5.6：能点的入口必须带文字，不用纯图标。
 */
export function StatusLine({ onArchive }: { onArchive: () => void }) {
  const view = useGameStore((s) => s.view)
  const session = useGameStore((s) => s.session)
  const busy = useGameStore((s) => s.busy)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const busyBranchTitle = useGameStore((s) => s.busyBranchTitle)
  const stageLabel = useGameStore((s) => s.stageLabel)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const branchTitle = useMemo(() => {
    try {
      if (!session.caseInstanceId || !session.branchId) return ''
      const list = session.store.listBranches(session.caseInstanceId)
      return list.find((item) => item.branchId === session.branchId)?.title ?? ''
    } catch {
      return ''
    }
  }, [session, casesRevision])
  const openSettings = useShellStore((s) => s.openSettings)
  const collapsed = useShellStore((s) => s.sidebarCollapsed)
  const toggleSidebar = useShellStore((s) => s.toggleSidebar)
  const dock = useShellStore((s) => s.dock)
  const setDock = useShellStore((s) => s.setDock)

  const caseName = view?.caseName || session.selectedCaseName || ''
  const busyHere = busy && (!busyBranchId || busyBranchId === session.branchId)
  const risk = view?.risk ?? session.state.risk
  const maxRisk = view?.maxRisk ?? session.state.maxRisk

  return (
    <header className="flex h-[42px] shrink-0 items-center gap-2 border-b border-[var(--line)] px-3 text-[12px]">
      {collapsed && (
        <button type="button" onClick={toggleSidebar} title="展开侧栏" className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></svg>
          展开
        </button>
      )}
      <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--text)]">{caseName || '未命名案件'}</span>
      {branchTitle && branchTitle !== caseName && <><span className="text-[var(--text-3)]">·</span><span className="min-w-0 truncate text-[var(--text-2)]">{branchTitle}</span></>}
      {busyHere ? (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-[11.5px] text-[var(--accent)]">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
          {stageLabel || '生成中'}
        </span>
      ) : busy ? (
        <span className="shrink-0 truncate text-[11.5px] text-[var(--text-3)]">「{busyBranchTitle || '其他分支'}」正在生成</span>
      ) : (
        <span className="shrink-0 text-[11.5px] text-[var(--text-3)]">等待行动</span>
      )}
      <span className="flex-1" />
      <span className="hidden shrink-0 items-center gap-1.5 text-[11.5px] text-[var(--text-3)] sm:inline-flex">
        警戒 <b className="font-medium tabular-nums text-[var(--text-2)]">{risk}/{maxRisk}</b>
        <span className="flex gap-[2px]">
          {Array.from({ length: Math.max(0, maxRisk) }, (_, index) => (
            <i key={index} className={cx('h-[3px] w-2 rounded-full', index < risk ? 'bg-[var(--warm,#d9a55a)]' : 'bg-[var(--line-strong)]')} />
          ))}
        </span>
      </span>
      <TopButton onClick={() => setDock('case')} icon={<BookIcon />} label="卷宗" active={dock === 'case'} />
      <TopButton onClick={() => setDock('scene')} icon={<PinIcon />} label="现场" active={dock === 'scene'} />
      <TopButton onClick={() => setDock('proc')} icon={<ListIcon />} label="过程" active={dock === 'proc'} />
      <TopButton onClick={onArchive} icon={<ArchiveIcon />} label="档案" />
      <TopButton onClick={() => openSettings('overview')} icon={<CogIcon />} label="设置" />
    </header>
  )
}

function TopButton({ onClick, icon, label, active }: { onClick: () => void; icon: React.ReactNode; label: string; active?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={cx('flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition', active ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')}>
      <span className="flex h-3.5 w-3.5 items-center justify-center opacity-85">{icon}</span>
      {label}
    </button>
  )
}

function BookIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></svg>
}
function PinIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><path d="M12 21s7-5.4 7-11a7 7 0 1 0-14 0c0 5.6 7 11 7 11z" /><circle cx="12" cy="10" r="2.4" /></svg>
}
function ListIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><path d="M4 6h16M4 12h16M4 18h10" /></svg>
}
function ArchiveIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><path d="M4 5h16v14H4z" /><path d="M8 9h8M8 13h5" /></svg>
}
function CogIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-[14px] w-[14px]"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15H4.5a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 6.1 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 10.4 4.6h.1a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.1a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
}
