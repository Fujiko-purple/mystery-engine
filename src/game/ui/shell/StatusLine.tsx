import { useMemo } from 'react'
import { ModelSwitcher } from '../ModelSwitcher'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { cx } from '../../../ui/cx'
import { Icon } from '../../../ui/Icon'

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

  // 顶栏优先用可重命名的案件名（蓝图里的原名不可变，仅作为兜底）
  const caseName = session.selectedCaseName || view?.caseName || ''
  const busyHere = busy && (!busyBranchId || busyBranchId === session.branchId)

  return (
    <header className="flex h-[42px] shrink-0 items-center gap-2 border-b border-[var(--line)] px-3 text-[12px]">
      {collapsed && (
        <button type="button" onClick={toggleSidebar} title="展开侧栏" className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[var(--text-2)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
          <Icon name="panel" size={14} strokeWidth={1.7} />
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
      <ModelSwitcher busy={busy} />
      <TopButton onClick={() => setDock('case')} icon={<Icon name="file" size={14} strokeWidth={1.7} />} label="卷宗" active={dock === 'case'} />
      <TopButton onClick={() => setDock('scene')} icon={<Icon name="pin" size={14} strokeWidth={1.7} />} label="现场" active={dock === 'scene'} />
      <TopButton onClick={() => setDock('proc')} icon={<Icon name="list" size={14} strokeWidth={1.7} />} label="过程" active={dock === 'proc'} />
      <TopButton onClick={onArchive} icon={<Icon name="archive" size={14} strokeWidth={1.7} />} label="档案" />
      <TopButton onClick={() => openSettings('overview')} icon={<Icon name="cog" size={14} strokeWidth={1.7} />} label="设置" />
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

