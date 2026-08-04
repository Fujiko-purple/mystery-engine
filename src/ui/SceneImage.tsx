/**
 * 场景配图组件:正文区顶部的场景插图(三态渲染)
 * - done:16:9 图卡 + ◈AI绘 角标 + 场景名,点击放大(lightbox 走 portal,规避 sticky 裁剪)
 * - loading:墨滴晕开动画占位卡(生图 5-20 秒,先占位不挡正文)
 * - error:失败卡,点击重试(不阻断游戏)
 * - idle:不渲染(开关默认关时场景图区域完全消失)
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'

/** 与 store.sceneImage 同构(避免反向依赖 store 类型) */
export interface SceneImageState {
  enabled: boolean
  status: 'idle' | 'loading' | 'done' | 'error'
  url: string | null
  scene: string
  prompt: string
  message: string | null
}

export function SceneImage({ img, onRetry }: { img: SceneImageState; onRetry: () => void }) {
  const [zoom, setZoom] = useState(false)

  if (img.status === 'idle') return null

  if (img.status === 'loading') {
    return (
      <div className="mb-3 overflow-hidden rounded-xl border border-slate-700/60 surface">
        <div className="flex h-40 flex-col items-center justify-center gap-2">
          <span className="ink-ripple" />
          <span className="text-sm font-semibold text-slate-300">{img.scene}</span>
          <span className="text-[11px] text-slate-500">场景插画生成中…</span>
        </div>
      </div>
    )
  }

  if (img.status === 'error') {
    return (
      <button
        onClick={onRetry}
        className="mb-3 w-full rounded-xl border border-slate-700/60 surface py-3 text-center transition hover:border-slate-500"
        title="点击重试"
      >
        <span className="text-xs font-semibold text-slate-300">◆ {img.scene}</span>
        <span className="mt-1 block text-[11px] text-red-400">插画生成失败 · 点击重试</span>
        {img.message && <span className="mt-0.5 block px-4 text-[10px] text-slate-600">{img.message}</span>}
      </button>
    )
  }

  // done:图卡(rise-in 弹入 + 悬停放大/金边/阴影)
  return (
    <>
      <button
        onClick={() => setZoom(true)}
        className="rise-in group relative mb-3 block w-full overflow-hidden rounded-xl border border-slate-700/60 surface transition-all duration-300 hover:border-amber-400/40 hover:shadow-[0_8px_30px_rgba(0,0,0,0.45)]"
        title="点击放大"
      >
        <img
          src={img.url ?? ''}
          alt={img.scene}
          className="aspect-video w-full object-cover transition-transform duration-700 group-hover:scale-[1.05]"
        />
        <span className="absolute bottom-1.5 left-2 rounded bg-black/40 px-1.5 py-0.5 text-[11px] text-slate-200">{img.scene}</span>
        <span className="absolute bottom-1.5 right-2 rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-slate-300">◈ AI 绘</span>
      </button>
      {zoom &&
        createPortal(
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4" onClick={() => setZoom(false)}>
            <img src={img.url ?? ''} alt={img.scene} className="max-h-[85vh] max-w-full rounded-lg shadow-2xl" />
            <button
              className="absolute right-4 top-4 rounded-full border border-slate-600 bg-black/40 px-3 py-1 text-sm text-slate-300 transition hover:text-white"
              onClick={() => setZoom(false)}
            >
              ✕ 关闭
            </button>
          </div>,
          document.body,
        )}
    </>
  )
}
