/**
 * 外观设置弹窗(壁纸库 + 界面外观统一管理)
 * - 壁纸库:多张壁纸缩略图网格,点击切换,可删除;上传自动压缩(原图 1920 + 缩略图 480)
 * - 背景明暗滑块:0%=原图无损,100%=全黑(实时预览)
 * - 界面卡片透明度滑块:0%-100%,所有主界面卡片(card-alpha 变量)实时变化
 */

import { useRef, useState } from 'react'
import { useGameStore, type ImageGenConfig } from '../store'
import { Icon } from './Icon'
import { ModalFrame } from './ModalFrame'

/** canvas 压缩:最长边 MAX,JPEG 质量 0.8,返回 dataURL */
async function compressImage(file: File, maxSide: number): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => {
      // 解码失败也要释放 blob URL,否则每次选坏文件泄漏一个
      URL.revokeObjectURL(i.src)
      reject(new Error('图片加载失败'))
    }
    i.src = URL.createObjectURL(file)
  })
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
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

export function AppearancePanel({ onClose }: { onClose?: () => void }) {
  const wallpaper = useGameStore((s) => s.wallpaper)
  const uploadWallpaper = useGameStore((s) => s.uploadWallpaper)
  const setActiveWallpaper = useGameStore((s) => s.setActiveWallpaper)
  const deleteWallpaper = useGameStore((s) => s.deleteWallpaper)
  const setWallpaperDarkness = useGameStore((s) => s.setWallpaperDarkness)
  const setCardAlpha = useGameStore((s) => s.setCardAlpha)
  const sceneImage = useGameStore((s) => s.sceneImage)
  const setSceneImageEnabled = useGameStore((s) => s.setSceneImageEnabled)
  const setSceneImageStyle = useGameStore((s) => s.setSceneImageStyle)
  const setImageGen = useGameStore((s) => s.setImageGen)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [testState, setTestState] = useState<{ busy: boolean; ok?: boolean; msg: string }>({ busy: false, msg: '' })

  /** 测试生图连接:不实际生图,调 /api/image?test 验证 provider/key/端点 */
  async function testGen() {
    setTestState({ busy: true, msg: '测试中…' })
    try {
      const res = await fetch('/api/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ test: true, gen: sceneImage.gen }),
      })
      const j = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      setTestState(
        j?.ok
          ? { busy: false, ok: true, msg: '✓ 连接成功' }
          : { busy: false, ok: false, msg: `✗ ${j?.error ?? '测试失败'}` },
      )
    } catch (e) {
      setTestState({ busy: false, ok: false, msg: `✗ ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  /** 选择并压缩图片(原图 + 缩略图),上传后自动设为当前 */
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
      const data = await compressImage(file, 1920)
      const thumb = await compressImage(file, 480)
      await uploadWallpaper(data, thumb)
      setMsg('✓ 壁纸已添加并应用')
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '图片处理失败')
    } finally {
      setBusy(false)
      e.target.value = ''
    }
  }

  /** 切换壁纸 */
  async function onSwitch(id: string) {
    setBusy(true)
    setMsg(null)
    try {
      await setActiveWallpaper(id)
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '切换失败')
    } finally {
      setBusy(false)
    }
  }

  /** 删除壁纸(若为当前壁纸则恢复默认);失败提示而非静默吞掉 */
  async function onDelete() {
    if (!wallpaper.active) return
    setBusy(true)
    setMsg(null)
    try {
      await deleteWallpaper(wallpaper.active)
      setMsg('壁纸已删除')
    } catch (err) {
      setMsg(err instanceof Error ? err.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  const pct = Math.round(wallpaper.darkness * 100)
  const alphaPct = Math.round(wallpaper.cardAlpha * 100)

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Icon name="picture" size={15} />
            外观设置
          </h3>
          {onClose && (
            <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
              <Icon name="x" size={14} className="mr-1 inline-block" />
              关闭
            </button>
          )}
        </div>

        {/* 壁纸库 */}
        <div className="mb-1 text-xs font-semibold text-slate-300">壁纸库</div>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onPick} />
        <div className="flex flex-wrap gap-2">
          {wallpaper.list.map((w) => (
            <button
              key={w.id}
              onClick={() => void onSwitch(w.id)}
              title="点击切换"
              className={`h-14 w-20 overflow-hidden rounded-md border bg-cover bg-center transition ${
                wallpaper.active === w.id ? 'border-violet-500 ring-1 ring-violet-500/60' : 'border-slate-700 hover:border-slate-500'
              }`}
              style={{ backgroundImage: `url(${w.thumb})` }}
            />
          ))}
          {/* 添加按钮 */}
          <button
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            className="flex h-14 w-20 flex-col items-center justify-center gap-0.5 rounded-md border border-dashed border-slate-600 text-slate-500 transition hover:border-violet-500/60 hover:text-slate-300 disabled:opacity-50"
            title="添加壁纸"
          >
            <Icon name="picture" size={16} />
            <span className="text-[10px]">添加</span>
          </button>
        </div>
        {wallpaper.list.length > 0 && wallpaper.active && (
          <button
            onClick={() => void onDelete()}
            disabled={busy}
            className="mt-2 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:border-red-500/60 hover:text-red-400 disabled:opacity-50"
          >
            <Icon name="trash" size={11} className="mr-1 inline-block" />
            删除当前壁纸
          </button>
        )}

        {/* 背景明暗滑块 */}
        <div className="mt-5">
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
          <p className="mt-1 text-xs text-slate-300">0% 原图无损;背景太亮看不清文字时调高遮罩。</p>
        </div>

        {/* 界面卡片透明度滑块 */}
        <div className="mt-4">
          <div className="mb-1 flex items-center justify-between text-xs text-slate-500">
            <span>界面卡片透明度</span>
            <span className="tabular-nums">{alphaPct}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={alphaPct}
            onChange={(e) => setCardAlpha(Number(e.target.value) / 100)}
            className="w-full accent-violet-500"
            title="0% = 全透明(仅壁纸),100% = 实心"
          />
          <p className="mt-1 text-xs text-slate-300">作用于描述区/侧栏/选项/输入栏等主界面卡片;弹窗与固定栏保持较高不透明度。</p>
        </div>

        {/* 场景配图(生图)开关:默认关,防止悄悄烧生图额度 */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-slate-700 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-300">场景配图(生图)</div>
            <p className="mt-0.5 text-xs leading-relaxed text-slate-300">
              切换场景时生成一张场景插画插在正文上方。默认关闭,打开需在 .env 配置 DASHSCOPE_API_KEY。
            </p>
          </div>
          <button
            onClick={() => setSceneImageEnabled(!sceneImage.enabled)}
            className={`relative h-6 w-11 shrink-0 rounded-full transition ${sceneImage.enabled ? 'bg-violet-500' : 'bg-slate-700'}`}
            title={sceneImage.enabled ? '点击关闭' : '点击开启'}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                sceneImage.enabled ? 'left-[22px]' : 'left-0.5'
              }`}
            />
          </button>
        </div>
        {/* 生图风格前缀:拼在每个场景描述前,影响整局画风(玩家可自定义,像改剧情偏好一样) */}
        <div className="mt-2">
          <div className="mb-1 text-xs text-slate-300">生图风格(拼在每张图描述前,AI 只写画面内容)</div>
          <input
            value={sceneImage.style}
            onChange={(e) => setSceneImageStyle(e.target.value)}
            placeholder="例:日系二次元插画,电影级光影,悬疑推理氛围…"
            className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-300 transition focus:border-violet-500 focus:outline-none"
          />
        </div>
        {/* 生图服务接入配置:provider/模型/Key/端点(换 AI 生图无需改代码,类似 LLM API 面板) */}
        <div className="mt-3 rounded-lg border border-slate-700 px-3 py-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-300">生图服务</span>
            <span className="text-xs text-slate-300">换 AI 生图在此配置</span>
          </div>
          <div className="space-y-2">
            <select
              value={sceneImage.gen.provider}
              onChange={(e) => setImageGen({ ...sceneImage.gen, provider: e.target.value as ImageGenConfig['provider'] })}
              className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-300 focus:border-violet-500 focus:outline-none"
            >
              <option value="dashscope">通义万相(阿里云百炼)</option>
              <option value="openai">OpenAI 兼容端点</option>
              <option value="pollinations">免费兜底(pollinations)</option>
            </select>
            {sceneImage.gen.provider !== 'pollinations' && (
              <>
                <input
                  value={sceneImage.gen.model}
                  onChange={(e) => setImageGen({ ...sceneImage.gen, model: e.target.value })}
                  placeholder={sceneImage.gen.provider === 'dashscope' ? '模型(默认 qwen-image-3.0-pro)' : '模型名'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-300 focus:border-violet-500 focus:outline-none"
                />
                <input
                  value={sceneImage.gen.apiKey}
                  onChange={(e) => setImageGen({ ...sceneImage.gen, apiKey: e.target.value })}
                  type="password"
                  placeholder="API Key(留空用 .env 的 DASHSCOPE key)"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-300 focus:border-violet-500 focus:outline-none"
                />
                {sceneImage.gen.provider === 'openai' && (
                  <input
                    value={sceneImage.gen.baseUrl}
                    onChange={(e) => setImageGen({ ...sceneImage.gen, baseUrl: e.target.value })}
                    placeholder="端点,如 https://api.example.com/v1"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1.5 text-xs text-slate-300 focus:border-violet-500 focus:outline-none"
                  />
                )}
              </>
            )}
            {/* 测试连接:验证 key/端点,不实际生图 */}
            <button
              onClick={() => void testGen()}
              disabled={testState.busy}
              className="mt-2 w-full rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-300 transition hover:bg-violet-500/20 disabled:opacity-50"
            >
              {testState.busy ? '测试中…' : '测试连接'}
            </button>
            {testState.msg && (
              <p className={`mt-1 text-[10px] ${testState.ok ? 'text-green-400' : 'text-red-400'}`}>{testState.msg}</p>
            )}
          </div>
        </div>

        {msg && <p className={`mt-3 text-xs ${msg.startsWith('✓') ? 'text-green-400' : 'text-red-400'}`}>{msg}</p>}
    </>
  )
}

export function AppearanceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <ModalFrame open={open} onClose={onClose} cardClass="w-full max-w-2xl rounded-xl border border-slate-700 bg-slate-900/60 p-5 backdrop-blur-md">
      <AppearancePanel onClose={onClose} />
    </ModalFrame>
  )
}
