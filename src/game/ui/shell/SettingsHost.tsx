import { Suspense, useEffect, useState } from 'react'
import { useShellStore } from '../shell-store'
import { loadSettingsModal } from '../lazy-ui'
import { lazyWithRetry } from '../lazy-boundary'
import type { SettingsTab } from '../SettingsModal'

const SettingsModal = lazyWithRetry(() => loadSettingsModal().then((module) => ({ default: module.SettingsModal })), '设置')

/** 设置弹窗的唯一宿主：侧栏、顶栏、大厅都通过 shell-store 的 openSettings 申请打开。 */
export function SettingsHost() {
  const request = useShellStore((s) => s.settingsRequest)
  const consume = useShellStore((s) => s.consumeSettingsRequest)
  const reviewRequest = useShellStore((s) => s.reviewRequest)
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<SettingsTab>('overview')

  // 从总档案点进案件回顾时收起设置，让阅读器可见。
  useEffect(() => {
    if (reviewRequest) setOpen(false)
  }, [reviewRequest])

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
