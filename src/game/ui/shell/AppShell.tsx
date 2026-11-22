import type { ReactNode } from 'react'
import { cx } from '../../../ui/cx'
import { Icon } from '../../../ui/Icon'
import { useShellStore } from '../shell-store'
import { SettingsHost } from './SettingsHost'

/**
 * 外壳骨架：左侧栏 + 主区。
 * 只负责几何与显隐；自己的状态在 shell-store，业务状态仍然只从 store 读。
 */
export function AppShell({ sidebar, children, floatingExpand = false }: { sidebar: ReactNode; children: ReactNode; floatingExpand?: boolean }) {
  const collapsed = useShellStore((s) => s.sidebarCollapsed)
  const collapseOverlaySidebar = useShellStore((s) => s.collapseOverlaySidebar)
  return (
    <div className="flex h-[100dvh] min-h-0 w-full">
      <aside
        data-sidebar
        data-collapsed={collapsed ? '1' : undefined}
        className={cx(
          'shrink-0 overflow-hidden border-r border-[var(--line)] transition-[width] duration-150',
          'max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-40 max-lg:bg-[var(--bg-side)] max-lg:shadow-2xl',
          collapsed ? 'w-0' : 'w-[264px]',
        )}
      >
        {sidebar}
      </aside>
      {/* 窄于 1024px 时侧栏是盖在正文上的浮层：加一层遮罩，点外部收起（宽窗口下遮罩不显示） */}
      {!collapsed && (
        <div
          data-sidebar-backdrop
          aria-hidden="true"
          onClick={collapseOverlaySidebar}
          className="fixed inset-0 z-30 bg-black/35 lg:hidden"
        />
      )}
      <main className="surface-base relative flex min-w-0 flex-1 flex-col">{children}</main>
      {collapsed && floatingExpand && (
        <button
          type="button"
          onClick={useShellStore.getState().toggleSidebar}
          title="展开侧栏"
          className="fixed left-2 top-2 z-50 flex h-7 items-center gap-1.5 rounded-md border border-[var(--line)] bg-[var(--bg-side)] px-2 text-[12px] text-[var(--text-2)] shadow-lg transition hover:text-[var(--text)]"
        >
          <Icon name="panel" size={14} strokeWidth={1.7} />
          展开
        </button>
      )}
      <SettingsHost />
    </div>
  )
}
