import type { ReactNode } from 'react'
import { cx } from '../../../ui/cx'
import { useShellStore } from '../shell-store'
import { SettingsHost } from './SettingsHost'

/**
 * 外壳骨架：左侧栏 + 主区。
 * 只负责几何与显隐；自己的状态在 shell-store，业务状态仍然只从 store 读。
 */
export function AppShell({ sidebar, children }: { sidebar: ReactNode; children: ReactNode }) {
  const collapsed = useShellStore((s) => s.sidebarCollapsed)
  return (
    <div className="flex h-[100dvh] min-h-0 w-full">
      <aside
        data-sidebar
        data-collapsed={collapsed ? '1' : undefined}
        className={cx(
          'shrink-0 overflow-hidden border-r border-[var(--line)] transition-[width] duration-150',
          collapsed ? 'w-0' : 'w-[264px]',
        )}
      >
        {sidebar}
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">{children}</main>
      <SettingsHost />
    </div>
  )
}
