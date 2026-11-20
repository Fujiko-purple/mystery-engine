import { lazy, Suspense, useEffect, useState } from 'react'
import { useShellStore } from '../shell-store'
import { loadSettingsModal } from '../lazy-ui'
import type { SettingsTab } from '../SettingsModal'

const SettingsModal = lazy(() => loadSettingsModal().then((module) => ({ default: module.SettingsModal })))

/** 设置弹窗的唯一宿主：侧栏、顶栏、大厅都通过 shell-store 的 openSettings 申请打开。 */
export function SettingsHost() {
  const request = useShellStore((s) => s.settingsRequest)
  const consume = useShellStore((s) => s.consumeSettingsRequest)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<SettingsTab>('overview')

  useEffect(() => {
    if (!request) return
    setTab(request.tab)
    setOpen(true)
    consume()
  }, [request, consume])

  return (
    <Suspense fallback={null}>
      <SettingsModal open={open} onClose={() => setOpen(false)} initialTab={tab} />
    </Suspense>
  )
}
