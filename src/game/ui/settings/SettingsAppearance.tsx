/**
 * 设置 · 外观（主题、壁纸上传与压缩、背景透明度）。从 SettingsPanels.tsx 原样拆出。
 */

import { useEffect, useRef, useState } from 'react'
import { Icon } from '../../../ui/Icon'
import { ConfirmDialog } from '../ConfirmDialog'
import { useShellStore } from '../shell-store'
import { PanelHeader } from './shared'

/** canvas 压缩：上传壁纸时生成原图与缩略图。 */
async function compressImage(file: File, maxSide: number): Promise<string> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => {
      URL.revokeObjectURL(img.src)
      reject(new Error('图片加载失败'))
    }
    img.src = URL.createObjectURL(file)
  })
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('画布不可用')
  ctx.drawImage(image, 0, 0, width, height)
  URL.revokeObjectURL(image.src)
  return canvas.toDataURL('image/jpeg', 0.82)
}

/** 外观：壁纸库 / 明暗 / 卡片透明度 / 主题，全部走 shell-store。 */
export function SettingsAppearance() {
  const wallpaper = useShellStore((s) => s.wallpaper)
  const theme = useShellStore((s) => s.theme)
  const loadWallpapers = useShellStore((s) => s.loadWallpapers)
  const uploadWallpaper = useShellStore((s) => s.uploadWallpaper)
  const setActiveWallpaper = useShellStore((s) => s.setActiveWallpaper)
  const deleteWallpaper = useShellStore((s) => s.deleteWallpaper)
  const setWallpaperDarkness = useShellStore((s) => s.setWallpaperDarkness)
  const setCardAlpha = useShellStore((s) => s.setCardAlpha)
  const setBgAlpha = useShellStore((s) => s.setBgAlpha)
  const setTheme = useShellStore((s) => s.setTheme)
  const fontScale = useShellStore((s) => s.fontScale)
  const setFontScale = useShellStore((s) => s.setFontScale)
  const [fontScaleDraft, setFontScaleDraft] = useState(fontScale)
  useEffect(() => { setFontScaleDraft(fontScale) }, [fontScale])
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [pendingWallpaper, setPendingWallpaper] = useState<string | null>(null)

  useEffect(() => {
    void loadWallpapers()
  }, [loadWallpapers])

  async function onFile(file: File) {
    setBusy(true)
    setMessage('')
    try {
      const data = await compressImage(file, 1920)
      const thumb = await compressImage(file, 480)
      await uploadWallpaper(data, thumb)
      setMessage('✓ 壁纸已上传并设为当前')
    } catch (error) {
      setMessage('✗ ' + (error instanceof Error ? error.message : String(error)))
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function activate(id: string) {
    try {
      await setActiveWallpaper(id)
      setMessage('✓ 已切换壁纸')
    } catch (error) {
      setMessage('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  async function remove(): Promise<void> {
    const id = pendingWallpaper
    if (!id) return
    setPendingWallpaper(null)
    try {
      await deleteWallpaper(id)
      setMessage('✓ 已删除')
    } catch (error) {
      setMessage('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <div>
      <PanelHeader title="外观" desc="壁纸与界面视觉；偏好保存在本机。" icon="picture" />
      <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-200">壁纸库</h3>
            <p className="mt-0.5 text-[10px] text-slate-500">上传后自动压缩；点击缩略图切换，右上角可删除。</p>
          </div>
          <label className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 transition hover:text-slate-200">
            {busy ? '处理中…' : '上传壁纸'}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void onFile(file)
              }}
            />
          </label>
        </div>
        {wallpaper.list.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-800 px-3 py-8 text-center text-xs text-slate-500">还没有壁纸，上传一张开始。</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {wallpaper.list.map((item) => (
              <div
                key={item.id}
                className={
                  'group relative aspect-[16/10] overflow-hidden rounded-lg border bg-slate-900 ' +
                  (wallpaper.active === item.id ? 'border-amber-400/70 ring-1 ring-amber-400/30' : 'border-slate-800')
                }
              >
                <button type="button" onClick={() => void activate(item.id)} className="h-full w-full text-left">
                  <img src={item.thumb} alt={item.name} className="h-full w-full object-cover" />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/80 to-transparent px-2 py-1 text-[10px] text-slate-200">{item.name}</span>
                  {wallpaper.active === item.id && <span className="absolute left-1.5 top-1.5 rounded bg-amber-400/90 px-1 py-0.5 text-[9px] font-semibold on-amber">当前</span>}
                </button>
                <button
                  type="button"
                  title="删除壁纸"
                  onClick={() => setPendingWallpaper(item.id)}
                  className="absolute right-1.5 top-1.5 hidden h-6 w-6 items-center justify-center rounded bg-black/60 text-red-300 group-hover:flex"
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
        {message && <p className={'mt-2 text-[11px] ' + (message.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{message}</p>}
      </section>

      <section className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex items-center justify-between text-xs text-slate-300"><span>背景明暗</span><span className="tabular-nums text-slate-500">{Math.round(wallpaper.darkness * 100)}%</span></div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={wallpaper.darkness}
            onChange={(event) => setWallpaperDarkness(Number(event.target.value))}
            className="mt-2 w-full accent-violet-500"
          />
          <p className="mt-1 text-[10px] text-slate-600">0% = 原图，100% = 全黑。</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex items-center justify-between text-xs text-slate-300"><span>背景透明度</span><span className="tabular-nums text-slate-500">{Math.round(wallpaper.bgAlpha * 100)}%</span></div>
          <input
            type="range"
            min={0}
            max={0.4}
            step={0.02}
            value={wallpaper.bgAlpha}
            onChange={(event) => setBgAlpha(Number(event.target.value))}
            className="mt-2 w-full accent-violet-500"
          />
          <p className="mt-1 text-[10px] text-slate-600">数值越大，壁纸在侧栏 / 正文 / 大厅透得越明显；0% = 完全看不见壁纸。</p>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex items-center justify-between text-xs text-slate-300"><span>卡片透明度</span><span className="tabular-nums text-slate-500">{Math.round(wallpaper.cardAlpha * 100)}%</span></div>
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.01}
            value={wallpaper.cardAlpha}
            onChange={(event) => setCardAlpha(Number(event.target.value))}
            className="mt-2 w-full accent-violet-500"
          />
          <p className="mt-1 text-[10px] text-slate-600">50% = 更透，100% = 实心卡片。</p>
        </div>
      </section>

      <section className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex items-center justify-between text-xs text-slate-300"><span>界面字号</span><span className="tabular-nums text-slate-500">{Math.round(fontScaleDraft * 100)}%</span></div>
        <input
          type="range"
          min={0.85}
          max={1.3}
          step={0.001}
          value={fontScaleDraft}
          onChange={(event) => setFontScaleDraft(Number(event.target.value))}
          onPointerUp={() => setFontScale(fontScaleDraft)}
          onKeyUp={() => setFontScale(fontScaleDraft)}
          onBlur={() => setFontScale(fontScaleDraft)}
          className="mt-2 w-full accent-violet-500"
        />
        <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600">
          <span>拖动时只预览百分比，松开后应用，避免整页反复重排。</span>
          <button type="button" onClick={() => { setFontScaleDraft(1); setFontScale(1) }} className="text-slate-500 underline hover:text-slate-300">恢复 100%</button>
        </div>
      </section>
      <section className="mt-3 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div>
          <div className="text-xs text-slate-300">主题</div>
          <div className="mt-0.5 text-[10px] text-slate-500">暗色电影感 / 日间阅读模式。</div>
        </div>
        <button
          type="button"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 transition hover:border-violet-500/50 hover:text-violet-200"
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={13} />
          {theme === 'dark' ? '切换到日间' : '切换到夜间'}
        </button>
      </section>
      <ConfirmDialog
        open={Boolean(pendingWallpaper)}
        title="删除壁纸"
        message="确认删除这张壁纸？当前壁纸不会被自动替换，但会从壁纸库移除。"
        onConfirm={() => { void remove() }}
        onCancel={() => setPendingWallpaper(null)}
      />
    </div>
  )
}
