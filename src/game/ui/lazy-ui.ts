/**
 * 懒加载 UI 模块的共享 Promise。
 * React.lazy 和常驻挂载共享同一个 import Promise，避免首次打开弹层重新走动态 import。
 */
let modalsPromise: Promise<typeof import('./Modals')> | null = null
let archiveModalPromise: Promise<typeof import('./ArchiveModal')> | null = null
let processPanelPromise: Promise<typeof import('./ProcessPanel')> | null = null
let storyReviewPromise: Promise<typeof import('./StoryReviewModal')> | null = null
let settingsModalPromise: Promise<typeof import('./SettingsModal')> | null = null

export function loadModals() {
  return (modalsPromise ??= import('./Modals'))
}

export function loadArchiveModal() {
  return (archiveModalPromise ??= import('./ArchiveModal'))
}

export function loadProcessPanel() {
  return (processPanelPromise ??= import('./ProcessPanel'))
}

export function loadStoryReview() {
  return (storyReviewPromise ??= import('./StoryReviewModal'))
}

export function loadSettingsModal() {
  return (settingsModalPromise ??= import('./SettingsModal'))
}

export function preloadUiChunks(): void {
  void loadModals().catch(() => undefined)
  void loadArchiveModal().catch(() => undefined)
  void loadProcessPanel().catch(() => undefined)
  void loadStoryReview().catch(() => undefined)
  void loadSettingsModal().catch(() => undefined)
}