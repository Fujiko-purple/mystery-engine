/**
 * 惯性滚动 hook:给指定滚动容器挂 lenis(滚轮带物理滑行,消除滚动呆板感)
 * - 每个滚动容器一个独立实例,各听各的 wheel
 * - allowNestedScroll:滚轮目标是嵌套可滚容器时跳过劫持(让子容器自己的 lenis/原生滚动处理),
 *   避免「正文 lenis 抢走侧栏列表的滚动」
 * - active=false 时不初始化(用于容器随条件渲染延迟挂载的弹窗——selected/open 变化时
 *   effect 重跑,ref.current 已存在才挂 lenis)
 * - 返回 lenis 实例引用:自动滚底等程序化滚动应用 lenis.scrollTo(直接设 scrollTop 会被
 *   lenis 每帧 lerp 覆盖)
 * - 组件卸载时销毁实例与 rAF
 */
import { useEffect, useRef, type RefObject } from 'react'
import Lenis from 'lenis'

export function useSmoothScroll(
  ref: RefObject<HTMLElement | null>,
  options?: { allowNestedScroll?: boolean; active?: boolean },
): RefObject<Lenis | null> {
  const lenisRef = useRef<Lenis | null>(null)
  useEffect(() => {
    if ((options?.active ?? true) === false) return
    const el = ref.current
    if (!el) return
    const lenis = new Lenis({
      wrapper: el,
      duration: 1.1,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      allowNestedScroll: options?.allowNestedScroll ?? false,
    })
    lenisRef.current = lenis
    let rafId = 0
    const raf = (time: number) => {
      lenis.raf(time)
      rafId = requestAnimationFrame(raf)
    }
    rafId = requestAnimationFrame(raf)
    return () => {
      cancelAnimationFrame(rafId)
      lenis.destroy()
      lenisRef.current = null
    }
  }, [ref, options?.allowNestedScroll, options?.active])
  return lenisRef
}
