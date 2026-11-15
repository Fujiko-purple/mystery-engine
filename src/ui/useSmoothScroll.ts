/**
 * 滚动 hook 兼容层。
 *
 * 用户确认:全局改为浏览器原生滚动,不再使用惯性/物理滑行(lenis),
 * 与 DSH 的滚动行为一致。保留同名 hook 是为了不破坏现有组件的调用;
 * 它现在只返回一个永远为 null 的 ref,组件里的 lenis 分支会走原生兜底。
 */
import { useRef, type RefObject } from 'react'
import type Lenis from 'lenis'

export function useSmoothScroll(
  _ref: RefObject<HTMLElement | null>,
  _options?: { allowNestedScroll?: boolean; active?: boolean },
): RefObject<Lenis | null> {
  return useRef<Lenis | null>(null)
}
