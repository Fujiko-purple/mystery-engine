/**
 * 全局背景：壁纸 + 明暗遮罩 + 默认氛围层。
 * 从旧 src/ui/layout.tsx 的 GameBackground 移植，改用 shell-store。
 */

import type { CSSProperties, ReactNode } from 'react'
import { useShellStore } from './shell-store'

export function Background({ children, wide = false, shell = false }: { children: ReactNode; wide?: boolean; shell?: boolean }) {
  const wallpaperUrl = useShellStore((state) => state.wallpaper.activeUrl)
  const wallpaperDarkness = useShellStore((state) => state.wallpaper.darkness)
  const cardAlpha = useShellStore((state) => state.wallpaper.cardAlpha)
  const bgAlpha = useShellStore((state) => state.wallpaper.bgAlpha)
  const fontScale = useShellStore((state) => state.fontScale)

  return (
    <div
      className="relative min-h-screen bg-slate-950 text-slate-100"
      style={
        {
          '--bg-alpha': String(Math.min(1, Math.max(0.6, 1 - bgAlpha))),
          '--font-scale': String(fontScale),
          '--card-alpha': String(cardAlpha),
          '--card-alpha-strong': String(Math.min(1, cardAlpha + 0.2)),
        } as CSSProperties
      }
    >
      {wallpaperUrl ? (
        <>
          <div
            className="pointer-events-none fixed inset-0 bg-cover bg-center"
            style={{ backgroundImage: 'url(' + wallpaperUrl + ')' }}
          />
          <div
            className="pointer-events-none fixed inset-0 transition-colors duration-300"
            style={{ backgroundColor: 'rgba(2, 6, 23, ' + wallpaperDarkness + ')' }}
          />
        </>
      ) : (
        <>
          <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.12),transparent_55%),radial-gradient(ellipse_at_bottom_right,rgba(245,158,11,0.06),transparent_50%)]" />
          <div className="atmo-drift-a pointer-events-none fixed -left-32 -top-32 h-96 w-96 animate-[drift-a_26s_ease-in-out_infinite] rounded-full bg-stone-400/4 blur-3xl" />
          <div className="atmo-drift-b pointer-events-none fixed -bottom-40 -right-32 h-[28rem] w-[28rem] animate-[drift-b_32s_ease-in-out_infinite] rounded-full bg-amber-900/6 blur-3xl" />
          <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(2,6,23,0.75))]" />
        </>
      )}
      {shell
        ? <div className="relative z-10 h-[100dvh]">{children}</div>
        : <div className={wide ? 'relative z-10 mx-auto max-w-[92rem] px-4 py-5' : 'relative z-10 mx-auto max-w-6xl px-4 py-6'}>{children}</div>}
    </div>
  )
}
