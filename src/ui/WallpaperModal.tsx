/**
 * 壁纸设置弹窗
 * 上传图片(canvas 压缩到最长边 1920,JPEG 0.8)→ 明暗滑块实时预览
 * (0%=原图无损,100%=全黑)→ 应用持久化到 saves/wallpaper.jpg;
 * 支持移除恢复默认背景。
 */

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useGameStore } from '../store'
import { Icon } from './Icon'

/** canvas 压缩:最长边 1920px,JPEG 质量 0.8,返回 dataURL */
async function compressImage(file: File): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error('图片加载失败'))
    i.src = URL.createObjectURL(file)
  })
  const MAX = 1920
  const scale = Math.min(1, MAX / Math.max(img.width, img.height))
  const w = Math.round(img.width * scale)
  const h = Math.round(img.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.drawImage(img, 0, 0, w, h)
  URL.revokeObjectURL(img.src)
  return canvas.toDataURL('image/jpeg', 0.8)
}

export function WallpaperModal({ onClose }: { onClose: () => void }) {
  const wallpaper = useGameStore((s) => s.wallpaper)
  const applyWallpaper = useGameStore((s) => s.applyWallpaper)
  const setWallpaperDarkness = useGameStore((s) => s.setWallpaperDarkness)
  const removeWallpaper = useGameStore((s) => s.removeWallpaper)
  /** 未应用的新图(预览用;点「应用」才持久化) */
  const [pending, setPending] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  /** 选择并压缩图片(实时预览,不立即保存) */
  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setMsg('请选择图片文件(png/jpg/webp)')
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const data = await compressImage(file)
      setPending(data)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '图片处理失败')
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  /** 应用当前预览(或已有壁纸)+ 当前明暗度 */
  async function onApply() {
    const data = pending ?? wallpaper.url
    if (!data) return
    setBusy(true)
    setMsg(null)
    try {
      await applyWallpaper(data, wallpaper.darkness)
      setPending(null)
      setMsg('✓ 壁纸已应用')
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  /** 移除壁纸 */
  async function onRemove() {
    setBusy(true)
    try {
      await removeWallpaper()
      setPending(null)
      setMsg('已恢复默认背景')
    } finally {
      setBusy(false)
    }
  }

  const shown = pending ?? wallpaper.url
  const pct = Math.round(wallpaper.darkness * 100)

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-900 p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Icon name="picture" size={15} />
            壁纸设置
          </h3>
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} className="mr-1 inline-block" />
            关闭
          </button>
        </div>

        {/* 上传 */}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onPick} />
        <button
          onClick={() => fileRef.current?.click()}
          disabled={busy}
          className="w-full rounded-lg border border-slate-700 bg-slate-800/60 px-4 py-3 text-sm text-slate-300 transition hover:border-violet-500/60 disabled:opacity-50"
        >
          {busy ? '处理中...' : shown ? '🖼 更换图片' : '选择一张图片作为背景'}
        </button>

        {/* 预览 */}
        {shown && (
          <div className="mt-3 overflow-hidden rounded-lg border border-slate-700">
            <div
              className="h-32 w-full bg-cover bg-center"
              style={{ backgroundImage: `url(${shown})` }}
            />
          </div>
        )}

        {/* 明暗滑块:0=原图无损,100=全黑 */}
        <div className="mt-4">
          <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
            <span>背景明暗</span>
            <span className="tabular-nums">{pct}% {pct === 0 ? '(原图无损)' : ''}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={pct}
            onChange={(e) => setWallpaperDarkness(Number(e.target.value) / 100)}
            className="w-full accent-violet-500"
            title="0% = 原图无损,100% = 全黑"
          />
          <p className="mt-1 text-[10px] text-slate-600">0% 原图无损;背景太亮看不清文字时调高遮罩。</p>
        </div>

        {/* 操作 */}
        <div className="mt-4 flex gap-2">
          <button
            onClick={() => void onApply()}
            disabled={busy || !shown}
            className="flex-1 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50"
          >
            {pending ? '应用新壁纸' : '保存明暗度'}
          </button>
          {shown && (
            <button
              onClick={() => void onRemove()}
              disabled={busy}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-400 transition hover:border-red-500/60 hover:text-red-400"
            >
              移除壁纸
            </button>
          )}
        </div>

        {msg && <p className={`mt-3 text-xs ${msg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`}>{msg}</p>}
      </div>
    </div>,
    document.body,
  )
}
