/**
 * 懒加载 UI 模块的共享 Promise。
 * React.lazy 和常驻挂载共享同一个 import Promise，避免首次打开弹层重新走动态 import。
 *
 * 加载失败（dev 依赖重新预构建返回 504、分包请求断网）时**不缓存失败的 Promise**：
 * 以前 `??=` 会把 reject 掉的 Promise 一直复用，不刷新就再也打不开弹层。
 * 失败界面与「重试」按钮见 lazy-boundary.tsx。
 */

/** 缓存加载结果；失败时清掉缓存，下一次调用重新 import。 */
export function cachedImport<T>(loader: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () => {
    if (!pending) {
      pending = loader().catch((error: unknown) => {
        pending = null
        throw error
      })
    }
    return pending
  }
}

export const loadModals = cachedImport(() => import('./Modals'))
export const loadArchiveModal = cachedImport(() => import('./ArchiveModal'))
export const loadProcessPanel = cachedImport(() => import('./ProcessPanel'))
export const loadStoryReview = cachedImport(() => import('./StoryReviewModal'))
export const loadSettingsModal = cachedImport(() => import('./SettingsModal'))

export function preloadUiChunks(): void {
  void loadModals().catch(() => undefined)
  void loadArchiveModal().catch(() => undefined)
  void loadProcessPanel().catch(() => undefined)
  void loadStoryReview().catch(() => undefined)
  void loadSettingsModal().catch(() => undefined)
}
