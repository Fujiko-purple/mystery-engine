/**
 * 设置/治理面板（只依赖 store 与新 shell-store，不依赖旧版前端 store）。
 *
 * 拆成独立 panel，便于 SettingsModal 做按页签懒加载，也便于单独测试。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { getLlmConfig, loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../../config'
import { Icon, type IconName } from '../../ui/Icon'
import { useGameStore } from '../store'
import { PROMPT_DEFS } from '../prompts'
import { loadPromptOverrides } from '../prompts/overrides'
import { useShellStore } from './shell-store'
import { getContentPromptDefault, setContentPromptDefault } from '../runtime/prompt-content'
import { ConfirmDialog } from './ConfirmDialog'
import { deletePromptVersion, listPromptVersions, readPromptActive, readPromptVersion, writePromptActive, writePromptVersion } from '../runtime/content-client'
import { loadHistoryLimit, saveHistoryLimit } from '../runtime/history-settings'
import { STAGE_TOOL_WHITELIST, TOOL_DEFS } from '../engine/tool-defs'
import { FORMAT_CONTRACT_LIST } from '../engine/format-contracts'
import { stepLabel } from './step-display'

function PanelHeader({ title, desc, icon }: { title: string; desc?: string; icon: IconName }) {
  return (
    <div className="mb-4">
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200">
        <Icon name={icon} size={17} className="text-violet-300" />
        {title}
      </h2>
      {desc && <p className="mt-1 text-xs leading-relaxed text-slate-500">{desc}</p>}
    </div>
  )
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div className="text-[10px] font-semibold tracking-[0.12em] text-slate-500">{label}</div>
      <div className="mt-1 truncate text-lg font-semibold text-slate-200">{value}</div>
      {hint && <div className="mt-0.5 truncate text-[10px] text-slate-600">{hint}</div>}
    </div>
  )
}

/** 概览：当前案件/回合/证据/risk、模型、提示词与档案数量。 */
export function SettingsOverview() {
  const session = useGameStore((s) => s.session)
  const view = useGameStore((s) => s.view)
  const modelCfg = getLlmConfig('turn')
  const activeCase = session.caseInstanceId ? session.store.getCase(session.caseInstanceId) : null
  const caseName = view?.caseName || session.selectedCaseName || activeCase?.caseName || '未开局'
  const turnCount = view?.turnCount ?? session.state.turnCount
  const evidenceCount = view?.discoveredEvidence.length ?? Object.keys(session.state.discoveredEvidence).length
  const risk = view?.risk ?? session.state.risk
  const maxRisk = view?.maxRisk ?? session.state.maxRisk
  const promptCount = PROMPT_DEFS.length
  const overrideCount = Object.keys(loadPromptOverrides()).length
  const archiveCount = session.store.listCases().length
  const modelName = modelCfg.model || modelCfg.models?.[0]?.id || '未配置'
  const provider = modelCfg.name || '未配置'
  return (
    <div>
      <PanelHeader title="概览" desc="当前对局、模型与内容配置的只读快照。" icon="gamepad" />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="当前案件" value={caseName} hint={activeCase ? '已建立 CaseInstance' : '尚未建立案件快照'} />
        <StatCard label="回合 / 阶段" value={String(turnCount)} hint={session.state.phase} />
        <StatCard label="已发现证据" value={String(evidenceCount)} hint="discoveredEvidence" />
        <StatCard label="现场 Risk" value={risk + ' / ' + maxRisk} hint="达到上限触发社交失败" />
        <StatCard label="当前模型" value={modelName} hint={provider} />
        <StatCard label="提示词" value={String(promptCount)} hint={overrideCount ? overrideCount + ' 条浏览器覆盖' : '全部默认'} />
        <StatCard label="案件档案" value={String(archiveCount)} hint="本机 localStorage 案件" />
        <StatCard label="当前分支" value={session.branchId ? session.branchId.slice(0, 18) : '—'} hint={session.caseInstanceId ?? '无 CaseInstance'} />
      </div>
      <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-relaxed text-slate-500">
        说明：设置只展示当前对局数据；流程拓扑与输出 Schema 是只读契约展示，不提供旧版自由编辑，避免把两套状态混在一起。
      </div>
    </div>
  )
}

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

/** 档案：案件快照列表 / 继续 / 导出 / 导入。 */
export function SettingsArchive({ onClose }: { onClose?: () => void }) {
  const session = useGameStore((s) => s.session)
  const loadCase = useGameStore((s) => s.loadCase)
  const recordArchive = useGameStore((s) => s.recordArchive)
  const fileRef = useRef<HTMLInputElement>(null)
  const [refresh, setRefresh] = useState(0)
  const [message, setMessage] = useState('')
  const [historyLimit, setHistoryLimit] = useState(() => loadHistoryLimit())
  const [historyLimitDraft, setHistoryLimitDraft] = useState(() => { const value = loadHistoryLimit(); return value === 0 ? '' : String(value) })
  const cases = useMemo(() => session.store.listCases(), [session, refresh])

  function commitHistoryLimit(): void {
    const raw = historyLimitDraft.trim()
    const next = saveHistoryLimit(raw === '' ? 0 : Number(raw))
    setHistoryLimit(next)
    setHistoryLimitDraft(next === 0 ? '' : String(next))
    setMessage('✓ 已保存历史避重范围')
  }

  function downloadJson(filename: string, content: string) {
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
  }

  function exportCase(caseInstanceId: string, caseName: string) {
    try {
      recordArchive('导出案件', { caseInstanceId })
      const json = session.store.exportCaseJson(caseInstanceId)
      downloadJson((caseName || 'case') + '-' + caseInstanceId + '.json', json)
      setMessage('✓ 已导出')
    } catch (error) {
      setMessage('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  async function importFile(file: File) {
    try {
      const payload = JSON.parse(await file.text()) as unknown
      const imported = session.store.importCase(payload)
      recordArchive('导入案件', { caseInstanceId: imported.caseInstanceId })
      setRefresh((n) => n + 1)
      setMessage('✓ 已导入：' + imported.caseName)
    } catch (error) {
      setMessage('✗ 导入失败：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <div>
      <PanelHeader title="案件档案" desc="本机保存的案件快照；可继续、导出 JSON 或从文件导入。" icon="archive" />
      <div className="mb-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold text-slate-300">历史避重范围</div>
            <p className="mt-0.5 text-[10px] leading-5 text-slate-500">只影响新开局时场景生成、真相生成读取的档案摘要，不会删除档案。</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={0}
              value={historyLimitDraft}
              onChange={(event) => setHistoryLimitDraft(event.target.value)}
              onBlur={commitHistoryLimit}
              onKeyDown={(event) => { if (event.key === 'Enter') commitHistoryLimit() }}
              placeholder="全部"
              className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-right text-xs tabular-nums text-slate-200 outline-none"
            />
            <span className="text-[10px] text-slate-500">不填 = 全部</span>
          </div>
        </div>
        <div className="mt-1 text-[10px] text-slate-600">当前档案 {cases.length} 个案件 · {historyLimit === 0 ? '会读取全部' : '最多读取最近 ' + historyLimit + ' 个'}</div>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">共 {cases.length} 个案件</span>
        <label className="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 transition hover:text-slate-200">
          导入案件 JSON
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importFile(file)
            }}
          />
        </label>
      </div>
      {message && <p className={'mb-2 text-[11px] ' + (message.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{message}</p>}
      {cases.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-800 px-3 py-10 text-center text-xs text-slate-500">还没有案件。开局并生成蓝图的案件会自动出现在这里。</p>
      ) : (
        <ul className="space-y-2">
          {cases.map((item) => {
            const instance = session.store.getCase(item.caseInstanceId)
            const branches = instance ? Object.keys(instance.branches).length : 0
            const active = item.caseInstanceId === session.caseInstanceId
            return (
              <li key={item.caseInstanceId} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm text-slate-200">
                    <span className="truncate">{item.caseName || '未命名案件'}</span>
                    {active && <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[9px] text-violet-200">当前</span>}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    {item.caseType} · {new Date(item.createdAt).toLocaleString('zh-CN')} · {branches} 分支 · {item.caseInstanceId.slice(0, 18)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => { loadCase(item.caseInstanceId); onClose?.() }}
                    className="rounded-md bg-violet-600 px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-violet-500"
                  >
                    继续
                  </button>
                  <button
                    type="button"
                    onClick={() => exportCase(item.caseInstanceId, item.caseName)}
                    className="rounded-md border border-slate-700 px-2 py-1 text-[10px] text-slate-400 transition hover:text-slate-200"
                  >
                    导出
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** 案件版本：当前案件的分支与 checkpoint 列表，可从快照分支。 */
export function SettingsVersions() {
  const session = useGameStore((s) => s.session)
  const branch = useGameStore((s) => s.branch)
  const switchBranch = useGameStore((s) => s.switchBranch)
  const caseId = session.caseInstanceId
  const instance = caseId ? session.store.getCase(caseId) : null
  const branches = caseId ? session.store.listBranches(caseId) : []
  const currentBranch = instance && session.branchId ? instance.branches[session.branchId] : null
  const checkpoints = currentBranch?.checkpoints ?? session.checkpoints
  const [pendingBranch, setPendingBranch] = useState<{ turnId: string; title: string } | null>(null)
  return (
    <div>
      <PanelHeader title="案件版本" desc="当前案件的分支与快照；任意快照都能开新分支，原分支保留。" icon="network" />
      {!instance ? (
        <p className="rounded-xl border border-dashed border-slate-800 px-3 py-10 text-center text-xs text-slate-500">本局还没有案件快照。生成蓝图并进入调查后会自动出现。</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {branches.map((item, index) => (
              <button
                key={item.branchId}
                type="button"
                onClick={() => switchBranch(item.branchId)}
                className={
                  'rounded-full border px-2.5 py-1 text-[10px] transition ' +
                  (item.branchId === session.branchId ? 'border-amber-400/50 bg-amber-400/10 text-amber-200' : 'border-slate-700 text-slate-400 hover:text-slate-200')
                }
              >
                {item.title || (index === 0 ? '原始分支' : '分支 ' + (index + 1))} · {item.status}
              </button>
            ))}
          </div>
          <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40">
            <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-slate-500">当前分支 · {checkpoints.length} 个快照</div>
            {checkpoints.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-slate-500">当前分支还没有快照。</p>
            ) : (
              <ul className="space-y-1.5 p-3">
                {checkpoints.map((item) => (
                  <li key={item.turnId} className="flex items-stretch gap-2 rounded-lg border border-slate-800/70 bg-slate-900/30">
                    <div className="min-w-0 flex-1 px-3 py-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
                        <span>{stepLabel(item.stepType)}</span>
                        <span className="text-slate-600">·</span>
                        <span className="tabular-nums text-slate-500">第 {item.turnNumber} 回合</span>
                        <span className="truncate text-[10px] text-slate-600">{item.turnId}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-slate-500">{item.actionSummary || '无摘要'}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingBranch({ turnId: item.turnId, title: '从 ' + (item.actionSummary.slice(0, 14) || '历史节点') + ' 分支' })}
                      className="shrink-0 self-center rounded-md border border-violet-500/30 px-2 py-1 text-[10px] text-violet-300 transition hover:bg-violet-500/10"
                    >
                      从这里分支
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
      <ConfirmDialog
        open={Boolean(pendingBranch)}
        title="新建分支"
        message={pendingBranch ? '从「' + (pendingBranch.title.replace(/^从 /, '').replace(/ 分支$/, '') || '该节点') + '」新建分支？原分支会完整保留。' : ''}
        confirmLabel="新建分支"
        tone="primary"
        onConfirm={() => { if (!pendingBranch) return; branch(pendingBranch.turnId, pendingBranch.title); setPendingBranch(null) }}
        onCancel={() => setPendingBranch(null)}
      />
    </div>
  )
}

const PROMPT_STAGE_LABELS: Record<string, string> = {
  system: '系统提示',
  scene_generate: '场景生成',
  truth_generate: '真相生成',
  truth_review: '真相审查',
  truth_revise: '真相修正',
  opening: '原子开局',
  turn: '行动回合',
  state_sync: '状态补全',
  reasoning: '推理复盘',
  accuse: '终局裁决',
  epilogue: '结局后日谈',
  format_repair: '共享修复',
}

/** 提示词：每个阶段一个文件夹，文件夹内是版本文件；active.txt 指向当前版本。 */
export function SettingsPrompts() {
  const [selected, setSelected] = useState(PROMPT_DEFS[0]?.id ?? '')
  const [versions, setVersions] = useState<Array<{ id: string }>>([])
  const [activeVersion, setActiveVersion] = useState('default')
  const [draft, setDraft] = useState('')
  const [savedDraft, setSavedDraft] = useState('')
  const [versionName, setVersionName] = useState('')
  const [msg, setMsg] = useState('')
  const [activeMap, setActiveMap] = useState<Record<string, string>>({})
  const [pendingDelete, setPendingDelete] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const def = PROMPT_DEFS.find((item) => item.id === selected) ?? PROMPT_DEFS[0]
  const builtinDefault = def ? getContentPromptDefault(def.id) ?? def.defaultText : ''

  async function refreshActiveMap(): Promise<void> {
    const entries = await Promise.all(PROMPT_DEFS.map(async (prompt) => {
      const active = await readPromptActive(prompt.id)
      return [prompt.id, active || 'default'] as const
    }))
    setActiveMap(Object.fromEntries(entries))
  }

  async function loadPrompt(promptId: string): Promise<void> {
    const prompt = PROMPT_DEFS.find((item) => item.id === promptId)
    if (!prompt) return
    const files = await listPromptVersions(promptId)
    setVersions(files)
    const active = (await readPromptActive(promptId)) || 'default'
    setActiveVersion(active)
    const text = await readPromptVersion(promptId, active)
    const fallback = getContentPromptDefault(promptId) ?? prompt.defaultText
    setDraft(text ?? fallback)
    setSavedDraft(text ?? fallback)
    setVersionName('')
    setMsg('')
    setPendingDelete('')
    setRenaming(false)
    setRenameDraft('')
  }

  useEffect(() => {
    if (!def) return
    void loadPrompt(def.id).catch((error) => setMsg('✗ ' + (error instanceof Error ? error.message : String(error))))
  }, [def?.id])

  useEffect(() => {
    void refreshActiveMap().catch(() => {})
  }, [])

  if (!def) return null

  async function activateVersion(version: string): Promise<void> {
    if (!def) return
    const text = await readPromptVersion(def.id, version)
    if (text === null) { setMsg('✗ 版本文件不存在'); return }
    const ok = await writePromptActive(def.id, version)
    if (!ok) { setMsg('✗ 写入 active.txt 失败'); return }
    setContentPromptDefault(def.id, text)
    setActiveVersion(version)
    setDraft(text)
    setSavedDraft(text)
    setActiveMap((previous) => ({ ...previous, [def.id]: version }))
    setMsg('✓ 已切换到文件版本「' + version + '」')
  }

  async function createVersion(): Promise<void> {
    if (!def) return
    const name = versionName.trim()
    if (!name) { setMsg('✗ 请先输入版本文件名'); return }
    const ok = await writePromptVersion(def.id, name, draft)
    if (!ok) { setMsg('✗ 新建版本文件失败'); return }
    await activateVersion(name)
    await loadPrompt(def.id)
    setVersionName('')
    setMsg('✓ 已新建并切换到「' + name + '」')
  }

  async function renameCurrentVersion(): Promise<void> {
    if (!def || activeVersion === 'default') return
    const target = renameDraft.trim()
    if (!target) { setMsg('✗ 请输入新的版本文件名'); return }
    if (target === activeVersion) { setRenaming(false); return }
    if (versions.some((version) => version.id === target)) { setMsg('✗ 版本文件名已存在'); return }
    const text = await readPromptVersion(def.id, activeVersion)
    if (text === null) { setMsg('✗ 当前版本文件不存在'); return }
    const ok = await writePromptVersion(def.id, target, text)
    if (!ok) { setMsg('✗ 重命名版本失败'); return }
    await writePromptActive(def.id, target)
    await deletePromptVersion(def.id, activeVersion)
    await loadPrompt(def.id)
    setMsg('✓ 已重命名为「' + target + '」')
  }

  async function saveVersion(): Promise<void> {
    if (!def) return
    const ok = await writePromptVersion(def.id, activeVersion, draft)
    if (!ok) { setMsg('✗ 保存版本文件失败'); return }
    setContentPromptDefault(def.id, draft)
    setSavedDraft(draft)
    setMsg('✓ 已保存到 content/prompts/' + def.id + '/' + activeVersion + '.md')
  }

  async function importVersion(file: File): Promise<void> {
    if (!def) return
    const name = file.name.replace(/\.md$/i, '') || '导入版本'
    const text = await file.text()
    const ok = await writePromptVersion(def.id, name, text)
    if (!ok) { setMsg('✗ 导入文件失败'); return }
    await activateVersion(name)
    setMsg('✓ 已导入并切换到「' + name + '」')
  }

  async function deleteVersion(version: string): Promise<void> {
    if (!def) return
    const ok = await deletePromptVersion(def.id, version)
    setPendingDelete('')
    if (!ok) { setMsg('✗ 删除版本失败'); return }
    if (version === activeVersion) await writePromptActive(def.id, 'default')
    await loadPrompt(def.id)
    setMsg('✓ 已删除版本「' + version + '」')
  }

  function resetDraft(): void {
    setDraft(savedDraft)
    setMsg('✓ 已重置到上次加载/保存的内容')
  }

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto pr-1">
        {[
          { label: '全局 System', items: PROMPT_DEFS.filter((prompt) => prompt.stage === 'system') },
          { label: '阶段协议 · 按运行顺序', items: PROMPT_DEFS.filter((prompt) => prompt.stage !== 'system' && prompt.stage !== 'format_repair') },
          { label: '共享修复', items: PROMPT_DEFS.filter((prompt) => prompt.stage === 'format_repair') },
        ].map((group) => (
          <div key={group.label} className="pb-1">
            <div className="px-2 pb-1 pt-2 text-[9px] font-semibold tracking-[0.14em] text-slate-600">{group.label}</div>
            {group.items.map((prompt) => (
              <button
                key={prompt.id}
                type="button"
                onClick={() => setSelected(prompt.id)}
                className={'w-full rounded-lg px-2 py-1.5 text-left text-xs transition ' + (selected === prompt.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60')}
              >
                <div className="flex items-center gap-2">
                  <Icon name="note" size={13} className="shrink-0 text-violet-300/80" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{prompt.title}</div>
                    <div className="truncate text-[10px] text-slate-600">{PROMPT_STAGE_LABELS[prompt.stage] ?? prompt.stage} · {prompt.id}</div>
                  </div>
                  <span className="max-w-[72px] shrink-0 truncate rounded bg-slate-800 px-1 py-0.5 text-[9px] text-slate-400" title={activeMap[prompt.id] || 'default'}>{activeMap[prompt.id] || 'default'}</span>
                </div>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="note" size={14} className="text-violet-300" />{def.title}</div>
            <div className="mt-0.5 text-xs text-slate-500">{def.description}</div>
            {def.id === 'state-sync' && (
              <div className="mt-1.5 rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-1.5 text-[10px] leading-4 text-amber-200/80">
                State-Sync 是「语义字段补全」，不是格式修复：它要读玩家原文与正文，判断证据门控、NPC 态度与 Risk。它的补丁 JSON 不合法时才会调用共享的 format-repair 做结构修复；修复失败仍 fail-open。
              </div>
            )}
            {def.id === 'format-repair' && (
              <div className="mt-1.5 rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-1.5 text-[10px] leading-4 text-violet-200/80">
                所有阶段的「格式修复」调用共用这一份 system。正常叙事、真相生成与 State-Sync 语义补全都不会加载它；它只在格式校验失败后的修复调用里出现。
              </div>
            )}
          </div>
          <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">当前：{activeVersion}</span>
        </div>
        <section className="mb-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-slate-300">当前版本</span>
            <code className="text-[9px] text-slate-600">content/prompts/{def.id}/{activeVersion}.md</code>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={activeVersion}
              onChange={(event) => { void activateVersion(event.target.value) }}
              className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
            >
              <option value="default">default（内置）</option>
              {versions.filter((version) => version.id !== 'default').map((version) => <option key={version.id} value={version.id}>{version.id}</option>)}
            </select>
            <button type="button" disabled={activeVersion === 'default'} onClick={() => { setRenaming(true); setRenameDraft(activeVersion) }} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-slate-200 disabled:cursor-not-allowed disabled:opacity-40">重命名</button>
            <button type="button" disabled={activeVersion === 'default'} onClick={() => setPendingDelete(activeVersion)} className="rounded-lg border border-red-500/20 px-2.5 py-1.5 text-[11px] text-red-300 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-40">删除当前版本</button>
          </div>
          {renaming && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                autoFocus
                value={renameDraft}
                onChange={(event) => setRenameDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void renameCurrentVersion(); if (event.key === 'Escape') setRenaming(false) }}
                className="min-w-[180px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-200 outline-none"
                placeholder="新的版本文件名"
              />
              <button type="button" onClick={() => { void renameCurrentVersion() }} className="rounded bg-violet-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-500">保存新文件名</button>
              <button type="button" onClick={() => setRenaming(false)} className="rounded border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400">取消</button>
            </div>
          )}
        </section>
        <ConfirmDialog
          open={Boolean(pendingDelete)}
          title="删除提示词版本"
          message={'确认删除「' + (pendingDelete || '') + '」？文件会从 content/prompts 中移除。'}
          onConfirm={() => { void deleteVersion(pendingDelete) }}
          onCancel={() => setPendingDelete('')}
        />
        <section className="mb-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-slate-300">新建 / 导入</span>
            <input
              value={versionName}
              onChange={(event) => setVersionName(event.target.value)}
              placeholder="新版本文件名（必填，不含 .md）"
              className="min-w-[180px] flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] text-slate-200 outline-none"
            />
            <button type="button" onClick={() => { void createVersion() }} className="rounded-lg border border-violet-500/30 px-2.5 py-1.5 text-[11px] text-violet-200 hover:bg-violet-500/10">新建并启用</button>
            <button type="button" onClick={() => fileRef.current?.click()} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">导入 .md</button>
            <input ref={fileRef} type="file" accept=".md,text/markdown" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importVersion(file) }} />
          </div>
        </section>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          className="min-h-[280px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300 outline-none focus:border-violet-500"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { void saveVersion() }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-violet-500">保存当前版本</button>
          <button type="button" onClick={resetDraft} className="rounded-lg border border-slate-700 px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">重置未保存修改</button>
          <span className="ml-auto text-[10px] text-slate-600">当前正文 {draft.length} 字符 · 内置默认 {builtinDefault.length} 字符</span>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <span className={'text-xs ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>
        </div>
      </div>
    </div>
  )
}

const ROUTING_STAGES: Array<{ id: string; label: string }> = [
  { id: 'scene_generate', label: '场景生成' },
  { id: 'truth_generate', label: '真相生成' },
  { id: 'truth_review', label: '真相审查' },
  { id: 'truth_revise', label: '真相修正' },
  { id: 'opening', label: '原子开局' },
  { id: 'turn', label: '行动回合' },
  { id: 'state_sync', label: '状态补全' },
  { id: 'reasoning', label: '推理复盘' },
  { id: 'accuse', label: '终局裁决' },
  { id: 'epilogue', label: '结局后日谈' },
]

/** 按阶段覆盖模型；未设置的阶段仍走 role / 顶部选择。 */
export function SettingsRouting() {
  const [profiles] = useState(() => loadLlmProfiles().profiles)
  const [routing, setRouting] = useState(() => loadLlmRouting())
  const [msg, setMsg] = useState('')

  function setStageChoice(stageId: string, profileId: string, model: string): void {
    setRouting((previous) => {
      const stages = { ...previous.stages }
      if (!profileId || !model) delete stages[stageId]
      else stages[stageId] = { profileId, model }
      return { ...previous, stages }
    })
    setMsg('')
  }

  function save(): void {
    try {
      saveLlmRouting(routing)
      setMsg('✓ 已保存；下一次 LLM 调用生效')
    } catch (error) {
      setMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <div>
      <PanelHeader title="模型路由" desc="按阶段指定模型；阶段路由优先于角色与顶部选择。未设置的阶段继续跟随顶部模型。" icon="network" />
      {profiles.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-800 px-3 py-8 text-center text-xs text-slate-500">还没有模型提供商，请先在「提供商与模型」里添加。</p>
      ) : (
        <div className="space-y-2">
          {ROUTING_STAGES.map((stage) => {
            const choice = routing.stages[stage.id]
            const profile = profiles.find((item) => item.id === choice?.profileId)
            return (
              <div key={stage.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2">
                <div className="w-28 shrink-0 text-xs text-slate-300">{stage.label}</div>
                <select
                  value={choice?.profileId ?? ''}
                  onChange={(event) => {
                    const nextProfile = profiles.find((item) => item.id === event.target.value)
                    setStageChoice(stage.id, nextProfile?.id ?? '', nextProfile?.models[0]?.id ?? '')
                  }}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
                >
                  <option value="">跟随顶部</option>
                  {profiles.map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={choice?.model ?? ''}
                  disabled={!profile}
                  onChange={(event) => setStageChoice(stage.id, profile?.id ?? '', event.target.value)}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {(profile?.models ?? []).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
                </select>
                <span className="w-16 shrink-0 text-right text-[10px] text-slate-600">{choice ? '已覆盖' : '跟随'}</span>
              </div>
            )
          })}
          <div className="mt-3 flex items-center gap-3">
            <button type="button" onClick={save} className="rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500">保存路由</button>
            <span className={'text-xs ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>
          </div>
        </div>
      )}
    </div>
  )
}

type FlowTone = 'setup' | 'truth' | 'play' | 'side' | 'end'

interface FlowNodeDef {
  id: string
  label: string
  desc: string
  phase: string
  tone: FlowTone
  x: number
  y: number
  w: number
  h: number
}

interface FlowEdgeDef {
  from: string
  to: string
  label?: string
  labelX?: number
  labelY?: number
  dashed?: boolean
  tone?: FlowTone | 'amber' | 'violet' | 'emerald'
  /** 显式路径：用于回环与绕开节点的长边。 */
  d?: string
  /** 折线拐点：自动生成圆角正交路径，优先于 d。 */
  points?: Array<[number, number]>
}

const FLOW_NODES: FlowNodeDef[] = [
  { id: 'scene_generate', label: '场景生成', desc: '生成 3 份卷宗候选', phase: 'lobby', tone: 'setup', x: 320, y: 20, w: 260, h: 80 },
  { id: 'scene_select', label: '选择卷宗', desc: '玩家选择案件与场景', phase: 'scene-select', tone: 'setup', x: 320, y: 122, w: 260, h: 80 },
  { id: 'difficulty_select', label: '选择难度', desc: '决定风险带与生成取向', phase: 'difficulty-select', tone: 'setup', x: 320, y: 224, w: 260, h: 80 },
  { id: 'truth_generate', label: '真相生成', desc: '生成完整 CaseBlueprint', phase: 'difficulty-select', tone: 'truth', x: 320, y: 326, w: 260, h: 80 },
  { id: 'truth_review', label: '真相审查', desc: '独立审查八条契约', phase: 'difficulty-select', tone: 'truth', x: 320, y: 428, w: 260, h: 80 },
  { id: 'opening', label: '原子开局', desc: '开场正文 + 首批状态', phase: 'playing', tone: 'play', x: 320, y: 610, w: 260, h: 80 },
  { id: 'turn', label: '行动回合', desc: '调查、询问、移动、对峙', phase: 'playing', tone: 'play', x: 320, y: 712, w: 260, h: 80 },
  { id: 'accuse', label: '终局裁决', desc: '主张理解 + 语义裁决 + 确认', phase: 'playing', tone: 'end', x: 320, y: 814, w: 260, h: 80 },
  { id: 'epilogue', label: '结局后日谈', desc: '按结局写余韵', phase: 'ended', tone: 'end', x: 320, y: 916, w: 260, h: 80 },
  { id: 'truth_revise', label: '真相修正', desc: '按意见定向修正', phase: 'difficulty-select', tone: 'truth', x: 720, y: 428, w: 260, h: 80 },
  { id: 'state_sync', label: '状态补全', desc: '漏填字段补 JSON；格式错也走修复', phase: 'playing', tone: 'side', x: 720, y: 712, w: 260, h: 80 },
  { id: 'reasoning', label: '推理复盘', desc: '思维殿堂，不推进回合', phase: 'playing', tone: 'side', x: 720, y: 814, w: 260, h: 80 },
]

const FLOW_EDGES: FlowEdgeDef[] = [
  { from: 'scene_generate', to: 'scene_select', tone: 'setup' },
  { from: 'scene_select', to: 'difficulty_select', tone: 'setup' },
  { from: 'difficulty_select', to: 'truth_generate', tone: 'setup' },
  { from: 'truth_generate', to: 'truth_review', tone: 'truth' },
  { from: 'truth_review', to: 'opening', label: 'PASS', labelX: 450, labelY: 559, tone: 'emerald' },
  { from: 'truth_review', to: 'truth_revise', label: 'FAIL', labelX: 650, labelY: 456, tone: 'amber' },
  { from: 'truth_revise', to: 'truth_review', points: [[850, 428], [850, 414], [540, 414], [540, 428]], label: '修正后重审', labelX: 690, labelY: 414, dashed: true, tone: 'violet' },
  { from: 'opening', to: 'turn', tone: 'play' },
  { from: 'turn', to: 'state_sync', label: '漏字段时', labelX: 650, labelY: 740, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'reasoning', points: [[580, 772], [660, 772], [660, 854], [720, 854]], label: '随时复盘', labelX: 660, labelY: 803, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'accuse', tone: 'play' },
  { from: 'accuse', to: 'epilogue', tone: 'end' },
  { from: 'turn', to: 'epilogue', points: [[320, 772], [280, 772], [280, 956], [320, 956]], label: 'risk 触顶', labelX: 280, labelY: 864, dashed: true, tone: 'amber' },
]

const FLOW_WIDTH = 1020
const FLOW_HEIGHT = 1000

const FLOW_EDGE_COLOR: Record<string, string> = {
  setup: 'rgba(148,163,184,0.55)',
  truth: 'rgba(167,139,250,0.65)',
  play: 'rgba(52,211,153,0.65)',
  side: 'rgba(251,191,36,0.6)',
  end: 'rgba(251,191,36,0.7)',
  amber: 'rgba(251,191,36,0.75)',
  violet: 'rgba(167,139,250,0.75)',
  emerald: 'rgba(52,211,153,0.75)',
}

const FLOW_NODE_STYLE: Record<FlowTone, string> = {
  setup: 'border-slate-700/80 bg-slate-950/90 hover:border-slate-500',
  truth: 'border-violet-500/35 bg-violet-500/5 hover:border-violet-400/60',
  play: 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400/60',
  side: 'border-dashed border-slate-700 bg-slate-950/75 hover:border-slate-500',
  end: 'border-amber-500/40 bg-amber-500/5 hover:border-amber-400/60',
}

function nodeById(id: string): FlowNodeDef | null {
  return FLOW_NODES.find((node) => node.id === id) ?? null
}

/** 圆角正交折线：用于回环和侧向分支，避免贝塞尔曲线互相穿插。 */
function roundedPolyline(points: Array<[number, number]>, radius = 10): string {
  if (points.length < 2) return ''
  const parts: string[] = ['M ' + points[0][0] + ' ' + points[0][1]]
  for (let i = 1; i < points.length - 1; i++) {
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const [x2, y2] = points[i + 1]
    const d1 = Math.hypot(x1 - x0, y1 - y0)
    const d2 = Math.hypot(x2 - x1, y2 - y1)
    if (d1 === 0 || d2 === 0) continue
    const r = Math.min(radius, d1 / 2, d2 / 2)
    const u1x = (x1 - x0) / d1
    const u1y = (y1 - y0) / d1
    const u2x = (x2 - x1) / d2
    const u2y = (y2 - y1) / d2
    const p1x = x1 - u1x * r
    const p1y = y1 - u1y * r
    const p2x = x1 + u2x * r
    const p2y = y1 + u2y * r
    parts.push('L ' + p1x + ' ' + p1y)
    parts.push('Q ' + x1 + ' ' + y1 + ' ' + p2x + ' ' + p2y)
  }
  const last = points[points.length - 1]
  parts.push('L ' + last[0] + ' ' + last[1])
  return parts.join(' ')
}

function edgePath(from: FlowNodeDef, to: FlowNodeDef): string {
  const x1 = from.x + from.w
  const y1 = from.y + from.h / 2
  const x2 = to.x
  const y2 = to.y + to.h / 2
  if (to.y > from.y + from.h && to.x < from.x + from.w) {
    const cx = from.x + from.w / 2
    return 'M ' + (from.x + from.w / 2) + ' ' + (from.y + from.h) + ' C ' + cx + ' ' + (from.y + from.h + 30) + ', ' + cx + ' ' + (to.y - 30) + ', ' + (to.x + to.w / 2) + ' ' + to.y
  }
  const mid = (x1 + x2) / 2
  return 'M ' + x1 + ' ' + y1 + ' C ' + mid + ' ' + y1 + ', ' + mid + ' ' + y2 + ', ' + x2 + ' ' + y2
}

const FLOW_MODE_LABEL: Record<'main' | 'repair', string> = { main: '主流程', repair: '校验与修复' }

function FlowModeToggle({ value, onChange }: { value: 'main' | 'repair'; onChange: (next: 'main' | 'repair') => void }) {
  return (
    <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/50 p-1">
      {(['main', 'repair'] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          data-flow-mode={mode}
          onClick={() => onChange(mode)}
          className={'rounded px-2.5 py-1 text-[11px] transition ' + (value === mode ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:bg-slate-800')}
        >
          {FLOW_MODE_LABEL[mode]}
        </button>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* 校验与修复拓扑（静态架构图，可平移/缩放）                            */
/* ------------------------------------------------------------------ */

type RepairNodeKind = 'stage' | 'validator' | 'ai' | 'revalidate' | 'pass' | 'choice' | 'outcome'

interface RepairNodeDef {
  id: string
  label: string
  desc: string
  kind: RepairNodeKind
  stage?: string
  x: number
  y: number
  w: number
  h: number
}

type RepairEdgeTone = 'slate' | 'cyan' | 'violet' | 'amber' | 'emerald'

interface RepairEdgeDef {
  from: string
  to: string
  label?: string
  labelX?: number
  labelY?: number
  dashed?: boolean
  tone?: RepairEdgeTone
  /** 显式路径：用于回环、上下分流等否则会重叠的边。 */
  d?: string
}

const REPAIR_CANVAS_WIDTH = 1360
const REPAIR_CANVAS_HEIGHT = 750
const REPAIR_STAGE_X = 16
const REPAIR_STAGE_Y = 56
const REPAIR_STAGE_W = 244
const REPAIR_STAGE_H = 60
const REPAIR_STAGE_GAP = 8
const REPAIR_BUS_X = 280

const REPAIR_STAGE_NODES: RepairNodeDef[] = FORMAT_CONTRACT_LIST.map((contract, index) => ({
  id: 'stage-' + contract.stage,
  label: contract.title,
  desc: (contract.tool ?? '纯文本') + ' · ' + contract.validator,
  kind: 'stage',
  stage: contract.stage,
  x: REPAIR_STAGE_X,
  y: REPAIR_STAGE_Y + index * (REPAIR_STAGE_H + REPAIR_STAGE_GAP),
  w: REPAIR_STAGE_W,
  h: REPAIR_STAGE_H,
}))

const REPAIR_NODES: RepairNodeDef[] = [
  ...REPAIR_STAGE_NODES,
  { id: 'validator', label: '程序格式校验', desc: '当前阶段 validator：字段 / 枚举 / 工具调用 / ID / 正文。', kind: 'validator', x: 320, y: 350, w: 200, h: 96 },
  { id: 'pass', label: '通过 → 继续', desc: '进入原阶段后续：审查 / reducer / 锁定 / 下一阶段。', kind: 'pass', x: 590, y: 80, w: 260, h: 84 },
  { id: 'repair-ai', label: '格式修复 AI', desc: '独立调用 · promptId=format-repair · 仍用原阶段工具 · 只改结构。', kind: 'ai', x: 590, y: 345, w: 220, h: 100 },
  { id: 'revalidate', label: '再校验', desc: '同一套 validator 再跑一次；仍失败才交给玩家。', kind: 'revalidate', x: 860, y: 350, w: 190, h: 92 },
  { id: 'choice', label: '玩家选择', desc: '再修复一次\n重新生成这一阶段\n取消 / 返回', kind: 'choice', x: 1100, y: 360, w: 210, h: 150 },
  { id: 'outcome', label: '重新生成 / 取消', desc: '换一批 / 重跑本回合（新分支）/ 返回上一阶段。', kind: 'outcome', x: 1100, y: 600, w: 210, h: 64 },
]

const REPAIR_EDGES: RepairEdgeDef[] = [
  { from: 'validator', to: 'repair-ai', label: '失败', labelX: 555, labelY: 384, tone: 'violet' },
  { from: 'repair-ai', to: 'revalidate', label: '结果', labelX: 835, labelY: 384, tone: 'violet' },
  { from: 'revalidate', to: 'choice', label: '仍失败', labelX: 1075, labelY: 384, tone: 'amber' },
  { from: 'validator', to: 'pass', d: 'M 420 350 C 420 260, 590 260, 650 164', label: '通过', labelX: 505, labelY: 270, tone: 'emerald' },
  { from: 'revalidate', to: 'pass', d: 'M 955 350 C 955 260, 850 260, 810 164', label: '通过', labelX: 900, labelY: 270, tone: 'emerald' },
  { from: 'choice', to: 'repair-ai', d: 'M 1100 430 L 1060 430 L 1060 585 L 700 585 L 700 445', label: '再修复一次（不限次数）', labelX: 880, labelY: 573, dashed: true, tone: 'violet' },
  { from: 'choice', to: 'outcome', d: 'M 1205 510 L 1205 600', label: '重新生成 / 取消', labelX: 1213, labelY: 555, tone: 'amber' },
]

const REPAIR_NODE_STYLE: Record<RepairNodeKind, string> = {
  stage: 'border-slate-700/80 bg-slate-950/90 hover:border-slate-500',
  validator: 'border-cyan-500/40 bg-cyan-500/10',
  ai: 'border-violet-500/50 bg-violet-500/10',
  revalidate: 'border-cyan-500/40 bg-cyan-500/10',
  pass: 'border-emerald-500/30 bg-emerald-500/5',
  choice: 'border-amber-500/50 bg-amber-500/10',
  outcome: 'border-slate-700 bg-slate-950/80',
}

const REPAIR_TONE_COLOR: Record<RepairEdgeTone, string> = {
  slate: 'rgba(148,163,184,0.55)',
  cyan: 'rgba(34,211,238,0.72)',
  violet: 'rgba(167,139,250,0.78)',
  amber: 'rgba(251,191,36,0.78)',
  emerald: 'rgba(52,211,153,0.72)',
}

function repairNodeById(id: string | null): RepairNodeDef | null {
  if (!id) return null
  return REPAIR_NODES.find((node) => node.id === id) ?? null
}

function repairEdgePath(edge: RepairEdgeDef): string {
  if (edge.d) return edge.d
  const from = repairNodeById(edge.from)
  const to = repairNodeById(edge.to)
  if (!from || !to) return ''
  if (to.x >= from.x + from.w) {
    const x1 = from.x + from.w
    const y1 = from.y + from.h / 2
    const x2 = to.x
    const y2 = to.y + to.h / 2
    const mid = (x1 + x2) / 2
    return 'M ' + x1 + ' ' + y1 + ' C ' + mid + ' ' + y1 + ', ' + mid + ' ' + y2 + ', ' + x2 + ' ' + y2
  }
  if (to.y >= from.y + from.h) {
    const x1 = from.x + from.w / 2
    const y1 = from.y + from.h
    const x2 = to.x + to.w / 2
    const y2 = to.y
    const mid = (y1 + y2) / 2
    return 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + mid + ', ' + x2 + ' ' + mid + ', ' + x2 + ' ' + y2
  }
  const x1 = from.x + from.w / 2
  const y1 = from.y + from.h / 2
  const x2 = to.x + to.w / 2
  const y2 = to.y + to.h / 2
  return 'M ' + x1 + ' ' + y1 + ' L ' + x2 + ' ' + y2
}

function RepairDetailCard({ node, onClose }: { node: RepairNodeDef; onClose: () => void }) {
  const contract = node.stage ? FORMAT_CONTRACT_LIST.find((item) => item.stage === node.stage) ?? null : null
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-950/95 p-3 shadow-xl">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-slate-100">{node.label}</div>
          <div className="mt-0.5 text-[9px] text-slate-500"><code>{node.stage ?? node.id}</code></div>
        </div>
        <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:text-slate-200"><Icon name="x" size={12} /></button>
      </div>
      {contract ? (
        <dl className="mt-2 grid grid-cols-[62px_1fr] gap-x-2 gap-y-1.5 text-[11px] leading-4">
          <dt className="text-slate-600">工具</dt><dd className="text-slate-300">{contract.tool ?? '无（纯文本 / JSON）'}</dd>
          <dt className="text-slate-600">校验器</dt><dd className="text-cyan-200">{contract.validator}</dd>
          <dt className="text-slate-600">自动修复</dt><dd className="text-slate-300">{contract.autoRepairLimit} 次，之后交给玩家</dd>
          <dt className="text-slate-600">必须保留</dt><dd className="text-slate-300">{contract.preserveFields.join('、')}</dd>
          <dt className="text-slate-600">失败后</dt><dd className="text-slate-300">{contract.failOpen ? 'fail-open：保留正文与中性选项' : '再修复 / ' + contract.regenerateLabel + ' / ' + contract.cancelLabel}</dd>
          <dt className="text-slate-600">修复提示词</dt><dd className="text-violet-200">format-repair（共享）</dd>
        </dl>
      ) : (
        <div className="mt-2 space-y-2 text-[10px] leading-5 text-slate-400">
          <p>{node.desc}</p>
          {node.kind === 'ai' && <p className="rounded border border-violet-500/20 bg-violet-500/5 px-2 py-1.5 text-violet-200/80">只修结构；不改正文 / 玩家输入 / 真相；不新增 NPC、地点、证据；不调用第七个工具。</p>}
          {node.kind === 'choice' && <p className="rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-amber-200/80">自动修复只 1 次；再修复不限次数；同一时间只允许一个修复请求，可随时取消。</p>}
          {node.kind === 'validator' && <p className="rounded border border-cyan-500/20 bg-cyan-500/5 px-2 py-1.5 text-cyan-200/80">错误会变成结构化错误码，同时进入修复 user 消息与过程面板。</p>}
          {node.kind === 'revalidate' && <p className="rounded border border-cyan-500/20 bg-cyan-500/5 px-2 py-1.5 text-cyan-200/80">不得用「看起来差不多」的旧对象继续；修复失败不写 checkpoint。</p>}
          {node.kind === 'pass' && <p className="rounded border border-emerald-500/20 bg-emerald-500/5 px-2 py-1.5 text-emerald-200/80">修复后也必须重新走原阶段的硬校验：审查 / State-Sync / reducer。</p>}
          {node.kind === 'outcome' && <p className="rounded border border-slate-700 bg-slate-900/50 px-2 py-1.5 text-slate-400">重新生成按阶段语义执行；取消 / 返回不回滚已经提交的状态。</p>}
        </div>
      )}
    </div>
  )
}

/** 校验与修复视图：同一批阶段 + 统一的校验/修复/玩家选择数据流。 */
function FormatRepairView() {
  const prompt = PROMPT_DEFS.find((item) => item.id === 'format-repair')
  const [versions, setVersions] = useState<Array<{ id: string }>>([])
  const [versionId, setVersionId] = useState('default')
  const [draft, setDraft] = useState('')
  const [message, setMessage] = useState('')
  const [zoom, setZoom] = useState(0.7)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const scale = Math.min(1.5, Math.max(0.4, zoom))
  const zoomRef = useRef(scale)
  const panRef = useRef(pan)
  zoomRef.current = scale
  panRef.current = pan

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      // 在节点详情卡里滚动时不能缩放画布，否则卡片内容滚不动。
      if ((event.target as HTMLElement | null)?.closest('[data-flow-card]')) return
      event.preventDefault()
      event.stopPropagation()
      const rect = element.getBoundingClientRect()
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const currentScale = zoomRef.current
      const currentPan = panRef.current
      const next = Math.min(1.5, Math.max(0.4, currentScale + (event.deltaY < 0 ? 0.08 : -0.08)))
      setPan({
        x: mx - ((mx - currentPan.x) * next) / currentScale,
        y: my - ((my - currentPan.y) * next) / currentScale,
      })
      setZoom(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (!prompt) return
      const files = await listPromptVersions(prompt.id)
      const active = (await readPromptActive(prompt.id)) || 'default'
      const text = await readPromptVersion(prompt.id, active)
      if (cancelled) return
      setVersions(files)
      setVersionId(active)
      setDraft(text ?? getContentPromptDefault(prompt.id) ?? prompt.defaultText)
    })()
    return () => { cancelled = true }
  }, [prompt])

  const selected = repairNodeById(selectedId)
  const viewportWidth = viewportRef.current?.clientWidth ?? 960
  const cardWidth = Math.min(320, Math.max(220, viewportWidth - 16))
  const cardLeft = selected
    ? Math.max(8, Math.min(
        selected.x > 700
          ? selected.x * scale + pan.x - cardWidth - 12
          : selected.x * scale + pan.x + selected.w * scale + 12,
        viewportWidth - cardWidth - 8,
      ))
    : 0
  const cardTop = selected ? Math.max(8, selected.y * scale + pan.y) : 0

  async function switchVersion(value: string): Promise<void> {
    if (!prompt) return
    const text = await readPromptVersion(prompt.id, value)
    if (text === null) { setMessage('✗ 版本文件不存在'); return }
    const ok = await writePromptActive(prompt.id, value)
    if (!ok) { setMessage('✗ 写入 active.txt 失败'); return }
    setContentPromptDefault(prompt.id, text)
    setVersionId(value)
    setDraft(text)
    setMessage('✓ 已启用版本「' + value + '」')
  }

  async function save(): Promise<void> {
    if (!prompt) return
    const version = versionId || 'default'
    const ok = await writePromptVersion(prompt.id, version, draft)
    if (!ok) { setMessage('✗ 保存提示词文件失败'); return }
    await writePromptActive(prompt.id, version)
    setContentPromptDefault(prompt.id, draft)
    const files = await listPromptVersions(prompt.id)
    setVersions(files)
    setMessage('✓ 已写入 content/prompts/' + prompt.id + '/' + version + '.md')
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
          所有阶段共用同一条数据流：<span className="text-cyan-200">程序校验</span> → 失败才进 <span className="text-violet-200">格式修复 AI</span> → <span className="text-cyan-200">再校验</span> → 仍失败才交给 <span className="text-amber-200">玩家选择</span>。拖动空白处平移，滚轮缩放，点节点看阶段契约。
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/50 p-1">
          <button type="button" onClick={() => setZoom(Math.max(0.4, scale - 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">−</button>
          <span className="w-10 text-center text-[10px] tabular-nums text-slate-500">{Math.round(scale * 100)}%</span>
          <button type="button" onClick={() => setZoom(Math.min(1.5, scale + 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">＋</button>
          <button type="button" onClick={() => { setZoom(0.7); setPan({ x: 0, y: 0 }); setSelectedId(null) }} className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-800">重置</button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className="relative h-[540px] select-none overflow-hidden overscroll-contain rounded-xl border border-slate-800 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.14)_1px,transparent_0)] [background-size:24px_24px] active:cursor-grabbing"
        style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
          event.currentTarget.setPointerCapture?.(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag) return
          setPan({ x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y })
        }}
        onPointerUp={() => { dragRef.current = null }}
        onPointerLeave={() => { dragRef.current = null }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: REPAIR_CANVAS_WIDTH,
            height: REPAIR_CANVAS_HEIGHT,
            transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + scale + ')',
            transformOrigin: '0 0',
          }}
        >
          <svg width={REPAIR_CANVAS_WIDTH} height={REPAIR_CANVAS_HEIGHT} className="pointer-events-none absolute inset-0">
            <defs>
              {(Object.keys(REPAIR_TONE_COLOR) as RepairEdgeTone[]).map((tone) => (
                <marker key={tone} id={'repair-arrow-' + tone} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill={REPAIR_TONE_COLOR[tone]} />
                </marker>
              ))}
            </defs>
            {/* 阶段 -> 总线 */}
            <path d={'M ' + REPAIR_BUS_X + ' ' + (REPAIR_STAGE_Y + REPAIR_STAGE_H / 2) + ' L ' + REPAIR_BUS_X + ' ' + (REPAIR_STAGE_Y + 9 * (REPAIR_STAGE_H + REPAIR_STAGE_GAP) + REPAIR_STAGE_H / 2)} fill="none" stroke={REPAIR_TONE_COLOR.slate} strokeWidth="1.2" />
            {REPAIR_STAGE_NODES.map((node) => (
              <path key={node.id} d={'M ' + (node.x + node.w) + ' ' + (node.y + node.h / 2) + ' L ' + REPAIR_BUS_X + ' ' + (node.y + node.h / 2)} fill="none" stroke={REPAIR_TONE_COLOR.slate} strokeWidth="1.2" />
            ))}
            <path d={'M ' + REPAIR_BUS_X + ' 396 L 320 396'} fill="none" stroke={REPAIR_TONE_COLOR.cyan} strokeWidth="1.4" markerEnd="url(#repair-arrow-cyan)" />
            {REPAIR_EDGES.map((edge, index) => {
              const tone = edge.tone ?? 'slate'
              const color = REPAIR_TONE_COLOR[tone]
              const labelWidth = (edge.label?.length ?? 0) * 11 + 26
              return (
                <g key={edge.from + '-' + edge.to + '-' + index}>
                  <path
                    d={repairEdgePath(edge)}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    strokeDasharray={edge.dashed ? '6 5' : undefined}
                    markerEnd={'url(#repair-arrow-' + tone + ')'}
                  />
                  {edge.label && edge.labelX !== undefined && edge.labelY !== undefined && (
                    <g>
                      <rect x={edge.labelX - labelWidth / 2} y={edge.labelY - 10} width={labelWidth} height={20} rx="10" fill="rgba(2,6,23,0.97)" stroke={color} strokeOpacity="0.3" strokeWidth="0.8" />
                      <circle cx={edge.labelX - labelWidth / 2 + 10} cy={edge.labelY} r="2.5" fill={color} />
                      <text x={edge.labelX - labelWidth / 2 + 18} y={edge.labelY + 3.5} fill="rgba(226,232,240,0.92)" fontSize="10.5" textAnchor="start">{edge.label}</text>
                    </g>
                  )}
                </g>
              )
            })}
          </svg>
          {REPAIR_NODES.map((node) => {
            const selectedNode = node.id === selected?.id
            return (
              <button
                key={node.id}
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setSelectedId(node.id)}
                style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
                className={'absolute cursor-pointer rounded-xl border px-3 py-2 text-left shadow-lg transition ' + REPAIR_NODE_STYLE[node.kind] + (selectedNode ? ' ring-2 ring-violet-400/40' : '')}
              >
                {node.kind === 'stage' ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[15px] font-semibold text-slate-100">{node.label}</span>
                      <span className="rounded bg-slate-800/70 px-1 py-0.5 text-[8px] text-slate-400">{node.stage}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">{node.desc}</div>
                  </>
                ) : (
                  <>
                    <div className="text-[8px] uppercase tracking-[0.14em] text-slate-500">
                      {node.kind === 'validator' || node.kind === 'revalidate' ? '程序校验' : node.kind === 'ai' ? 'AI 调用' : node.kind === 'choice' ? '玩家决定' : '路径'}
                    </div>
                    <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                    <div className={'mt-1 text-[11px] leading-4 ' + (node.kind === 'choice' ? 'whitespace-pre-line text-amber-100/90' : 'line-clamp-2 text-slate-400')}>{node.desc}</div>
                  </>
                )}
              </button>
            )
          })}
        </div>
        {selected && (
          <div
            data-flow-card
            className="absolute z-20 overflow-auto"
            style={{ left: cardLeft, top: cardTop, width: cardWidth, maxHeight: Math.max(180, 540 - cardTop - 12) }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <RepairDetailCard node={selected} onClose={() => setSelectedId(null)} />
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] text-slate-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-cyan-400/70" />程序校验</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-violet-400/70" />AI 修复调用</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-amber-400/70" />玩家选择</span>
        <span><span className="mr-1 inline-block h-2 w-2 rounded-sm bg-emerald-400/70" />通过</span>
        <span className="text-slate-600">实线 = 自动路径 · 虚线 = 玩家触发</span>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] leading-5 text-slate-500">
        特例：State-Sync 补丁仍不合法时 fail-open，保留正文与中性选项，不弹失败卡；已锁定真相不再修复蓝图；后日谈只用结局摘要允许披露的事实。
      </div>

      <details className="rounded-xl border border-slate-800 bg-slate-950/40">
        <summary className="cursor-pointer px-3 py-2 text-[11px] text-slate-300">共享修复提示词 · format-repair（可版本化）</summary>
        <div className="border-t border-slate-800 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] leading-4 text-slate-500">所有阶段共用这一份 system；阶段差异由工具 Schema、校验错误与保留字段注入。</p>
            <div className="flex items-center gap-1">
              <select
                value={versionId}
                onChange={(event) => { void switchVersion(event.target.value) }}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[10px] text-slate-300"
              >
                {versions.length === 0 ? <option value="default">default</option> : versions.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
              </select>
              <button type="button" onClick={() => { void save() }} className="rounded border border-violet-400/40 px-2 py-1 text-[10px] text-violet-200 hover:bg-violet-500/15">保存并启用</button>
            </div>
          </div>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            rows={10}
            className="mt-2 w-full resize-y rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 font-mono text-[10px] leading-5 text-slate-300 outline-none focus:border-violet-400/50"
          />
          {message && <div className="mt-1 text-[10px] text-slate-400">{message}</div>}
        </div>
      </details>
    </div>
  )
}

/** 只读流程拓扑：可平移/缩放；点击节点在节点旁打开详情卡片。 */
export function SettingsFlow() {
  const phase = useGameStore((s) => s.session.state.phase)
  const [flowView, setFlowView] = useState<'main' | 'repair'>('main')
  const [zoom, setZoom] = useState(0.6)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [promptDraft, setPromptDraft] = useState('')
  const [promptVersionId, setPromptVersionId] = useState('default')
  const [promptVersions, setPromptVersions] = useState<Array<{ id: string }>>([])
  const [profileId, setProfileId] = useState('')
  const [modelId, setModelId] = useState('')
  const [promptMsg, setPromptMsg] = useState('')
  const [modelMsg, setModelMsg] = useState('')
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const scale = Math.min(1.5, Math.max(0.45, zoom))
  const zoomRef = useRef(scale)
  const panRef = useRef(pan)
  zoomRef.current = scale
  panRef.current = pan

  useEffect(() => {
    const element = viewportRef.current
    if (!element) return
    const onWheel = (event: WheelEvent): void => {
      // 在节点详情卡里滚动时不能缩放画布，否则卡片内容滚不动。
      if ((event.target as HTMLElement | null)?.closest('[data-flow-card]')) return
      event.preventDefault()
      event.stopPropagation()
      const rect = element.getBoundingClientRect()
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const currentScale = zoomRef.current
      const currentPan = panRef.current
      const next = clampZoom(currentScale + (event.deltaY < 0 ? 0.08 : -0.08))
      setPan({
        x: mx - ((mx - currentPan.x) * next) / currentScale,
        y: my - ((my - currentPan.y) * next) / currentScale,
      })
      setZoom(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [flowView])
  const profiles = loadLlmProfiles().profiles
  const selectedNode = selectedId ? nodeById(selectedId) : null
  const selectedPrompt = selectedNode ? PROMPT_DEFS.find((item) => item.stage === selectedNode.id) ?? null : null
  const selectedTools = selectedNode ? STAGE_TOOL_WHITELIST[selectedNode.id] ?? [] : []
  const selectedToolDefs = TOOL_DEFS.filter((tool) => selectedTools.includes(tool.function.name))
  const outgoing = selectedNode ? FLOW_EDGES.filter((edge) => edge.from === selectedNode.id) : []
  const selectedProfile = profiles.find((item) => item.id === profileId) ?? null

  function clampZoom(next: number): number {
    return Math.min(1.5, Math.max(0.45, next))
  }

  function resetView(): void {
    setZoom(0.6)
    setPan({ x: 0, y: 0 })
  }

  async function selectNode(node: FlowNodeDef): Promise<void> {
    setSelectedId(node.id)
    setPromptMsg('')
    setModelMsg('')
    const prompt = PROMPT_DEFS.find((item) => item.stage === node.id) ?? null
    if (prompt) {
      const files = await listPromptVersions(prompt.id)
      const active = (await readPromptActive(prompt.id)) || 'default'
      const text = await readPromptVersion(prompt.id, active)
      setPromptVersions(files)
      setPromptVersionId(active)
      setPromptDraft(text ?? getContentPromptDefault(prompt.id) ?? prompt.defaultText)
    } else {
      setPromptVersions([])
      setPromptVersionId('default')
      setPromptDraft('')
    }
    const route = loadLlmRouting().stages[node.id]
    setProfileId(route?.profileId ?? '')
    setModelId(route?.model ?? '')
  }

  async function changePromptVersion(value: string): Promise<void> {
    if (!selectedPrompt) return
    const text = await readPromptVersion(selectedPrompt.id, value)
    if (text === null) { setPromptMsg('✗ 版本文件不存在'); return }
    const ok = await writePromptActive(selectedPrompt.id, value)
    if (!ok) { setPromptMsg('✗ 写入 active.txt 失败'); return }
    setContentPromptDefault(selectedPrompt.id, text)
    setPromptVersionId(value)
    setPromptDraft(text)
    setPromptMsg('✓ 已切换并启用文件版本「' + value + '」')
  }

  async function savePrompt(): Promise<void> {
    if (!selectedPrompt) return
    const version = promptVersionId || '节点编辑版本'
    const ok = await writePromptVersion(selectedPrompt.id, version, promptDraft)
    if (!ok) { setPromptMsg('✗ 保存提示词文件失败'); return }
    await writePromptActive(selectedPrompt.id, version)
    setContentPromptDefault(selectedPrompt.id, promptDraft)
    setPromptVersionId(version)
    const files = await listPromptVersions(selectedPrompt.id)
    setPromptVersions(files)
    setPromptMsg('✓ 已写入 content/prompts/' + selectedPrompt.id + '/' + version + '.md')
  }

  function saveModel(): void {
    if (!selectedNode) return
    try {
      const routing = loadLlmRouting()
      const stages = { ...routing.stages }
      if (profileId && modelId) stages[selectedNode.id] = { profileId, model: modelId }
      else delete stages[selectedNode.id]
      saveLlmRouting({ ...routing, stages })
      setModelMsg(profileId && modelId ? '✓ 模型路由已保存；下一次调用生效' : '✓ 已恢复跟随顶部模型')
    } catch (error) {
      setModelMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  const flowViewportWidth = viewportRef.current?.clientWidth ?? 960
  const cardWidth = Math.min(380, Math.max(280, flowViewportWidth - 16))
  const cardLeft = selectedNode
    ? Math.max(8, Math.min(
        selectedNode.x > 700
          ? selectedNode.x * scale + pan.x - cardWidth - 16
          : selectedNode.x * scale + pan.x + selectedNode.w * scale + 12,
        flowViewportWidth - cardWidth - 8,
      ))
    : 0
  const cardTop = selectedNode ? Math.max(8, selectedNode.y * scale + pan.y) : 0

  if (flowView === 'repair') {
    return (
      <div>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="network" size={17} className="text-violet-300" />流程拓扑</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">同一批阶段的校验与修复路径；只读静态架构，具体运行记录在过程面板与运行记录里。</p>
          </div>
          <FlowModeToggle value={flowView} onChange={setFlowView} />
        </div>
        <FormatRepairView />
      </div>
    )
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="network" size={17} className="text-violet-300" />流程拓扑</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">拖动空白处平移，滚轮缩放，点击节点在节点旁打开详情卡片。只读拓扑；提示词和模型改动会同步到提示词版本 / 模型路由。</p>
        </div>
        <FlowModeToggle value={flowView} onChange={setFlowView} />
      </div>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
          当前阶段：<span className="text-amber-200">{phase}</span> · 拖动空白处上下平移；点击节点打开旁边的详情卡片。
        </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/50 p-1">
            <button type="button" onClick={() => setZoom(clampZoom(scale - 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">−</button>
            <span className="w-10 text-center text-[10px] tabular-nums text-slate-500">{Math.round(scale * 100)}%</span>
            <button type="button" onClick={() => setZoom(clampZoom(scale + 0.1))} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800">＋</button>
            <button type="button" onClick={resetView} className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-800">重置</button>
            <button
              type="button"
              onClick={() => {
                const width = viewportRef.current?.clientWidth ?? 960
                const next = Math.max(0.4, Math.min((width - 24) / FLOW_WIDTH, (620 - 24) / FLOW_HEIGHT, 1))
                setZoom(next)
                setPan({ x: Math.max(0, Math.round(width / 2 - 650 * next)), y: 0 })
              }}
              className="rounded px-2 py-1 text-[10px] text-slate-500 hover:bg-slate-800"
            >适应</button>
          </div>
      </div>
      <div
        ref={viewportRef}
        className="relative h-[620px] select-none overflow-hidden overscroll-contain rounded-xl border border-slate-800 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.14)_1px,transparent_0)] [background-size:24px_24px] active:cursor-grabbing"
        style={{ touchAction: 'none' }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          dragRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y }
          event.currentTarget.setPointerCapture?.(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          if (!drag) return
          setPan({ x: drag.panX + event.clientX - drag.x, y: drag.panY + event.clientY - drag.y })
        }}
        onPointerUp={() => { dragRef.current = null }}
        onPointerLeave={() => { dragRef.current = null }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: FLOW_WIDTH,
            height: FLOW_HEIGHT,
            transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + scale + ')',
            transformOrigin: '0 0',
          }}
        >
          <svg width={FLOW_WIDTH} height={FLOW_HEIGHT} className="pointer-events-none absolute inset-0">
            <defs>
              {Object.keys(FLOW_EDGE_COLOR).map((tone) => (
                <marker key={tone} id={'flow-arrow-' + tone} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill={FLOW_EDGE_COLOR[tone]} />
                </marker>
              ))}
            </defs>
            {FLOW_EDGES.map((edge, index) => {
              const from = nodeById(edge.from)
              const to = nodeById(edge.to)
              if (!from || !to) return null
              const tone = edge.tone ?? 'setup'
              const color = FLOW_EDGE_COLOR[tone] ?? FLOW_EDGE_COLOR.setup
              const lx = edge.labelX ?? (from.x + from.w + to.x) / 2
              const ly = edge.labelY ?? (from.y + from.h / 2 + to.y + to.h / 2) / 2 - 6
              const labelWidth = (edge.label?.length ?? 0) * 11 + 26
              return (
                <g key={edge.from + '-' + edge.to + '-' + index}>
                  <path
                    d={edge.points ? roundedPolyline(edge.points) : edge.d ?? edgePath(from, to)}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    strokeDasharray={edge.dashed ? '6 5' : undefined}
                    markerEnd={'url(#flow-arrow-' + tone + ')'}
                  />
                  {edge.label && (
                    <g>
                      <rect x={lx - labelWidth / 2} y={ly - 10} width={labelWidth} height={20} rx="10" fill="rgba(2,6,23,0.97)" stroke={color} strokeOpacity="0.3" strokeWidth="0.8" />
                      <circle cx={lx - labelWidth / 2 + 10} cy={ly} r="2.5" fill={color} />
                      <text x={lx - labelWidth / 2 + 18} y={ly + 3.5} fill="rgba(226,232,240,0.92)" fontSize="10.5" textAnchor="start">{edge.label}</text>
                    </g>
                  )}
                </g>
              )
            })}
          </svg>
          {FLOW_NODES.map((node) => {
            const tools = STAGE_TOOL_WHITELIST[node.id] ?? []
            const active = node.phase === phase
            const selected = node.id === selectedNode?.id
            return (
              <button
                key={node.id}
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => selectNode(node)}
                style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
                className={'absolute cursor-pointer rounded-xl border px-3 py-2.5 text-left shadow-lg transition ' + (selected ? 'border-violet-400/70 bg-slate-900/95 ring-2 ring-violet-400/30' : active ? 'border-amber-400/60 bg-slate-900/95 ring-1 ring-amber-400/30' : FLOW_NODE_STYLE[node.tone])}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9px] tabular-nums text-slate-600">{node.id}</span>
                  {active && <span className="rounded bg-amber-400/15 px-1 py-0.5 text-[9px] text-amber-200">当前</span>}
                </div>
                <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500">{node.desc}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {tools.length > 0
                    ? tools.map((tool) => <code key={tool} className="rounded bg-violet-500/10 px-1 py-0.5 text-[10px] text-violet-200">{tool}</code>)
                    : <span className="text-[10px] text-slate-600">玩家操作 / 无工具</span>}
                </div>
              </button>
            )
          })}
        </div>
        {selectedNode && (
          <div
            data-flow-card
            className="absolute z-30 select-text overflow-y-auto rounded-xl border border-violet-400/40 bg-slate-950/98 p-3 shadow-2xl"
            style={{ left: cardLeft, top: cardTop, width: cardWidth, maxHeight: Math.max(180, 620 - cardTop - 12) }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-100">{selectedNode.label}</div>
                <div className="mt-0.5 flex flex-wrap gap-1 text-[9px] text-slate-500"><code>{selectedNode.id}</code><span>·</span><span>{selectedNode.phase}</span></div>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} className="rounded p-1 text-slate-500 hover:text-slate-200"><Icon name="x" size={12} /></button>
            </div>
            <p className="mt-1 text-[10px] leading-4 text-slate-500">{selectedNode.desc}</p>
            <div className="mt-2 rounded border border-slate-800 bg-slate-900/50 p-2">
              <div className="text-[10px] text-slate-500">模型路由（同步到「模型路由」页）</div>
              <div className="mt-1 flex gap-1">
                <select
                  value={profileId}
                  onChange={(event) => {
                    const nextProfile = profiles.find((item) => item.id === event.target.value)
                    setProfileId(nextProfile?.id ?? '')
                    setModelId(nextProfile?.models[0]?.id ?? '')
                  }}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none"
                >
                  <option value="">跟随顶部</option>
                  {profiles.map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={modelId}
                  disabled={!selectedProfile}
                  onChange={(event) => setModelId(event.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {(selectedProfile?.models ?? []).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
                </select>
                <button type="button" onClick={saveModel} className="rounded border border-emerald-500/30 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-500/10">保存</button>
              </div>
              {modelMsg && <div className={'mt-1 text-[9px] ' + (modelMsg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{modelMsg}</div>}
            </div>
            {selectedPrompt ? (
              <div className="mt-3 border-t border-slate-800 pt-2">
                <div className="text-[10px] text-slate-500">提示词：<span className="text-slate-200">{selectedPrompt.title}</span> <code className="text-[9px] text-slate-500">{selectedPrompt.id}</code><span className="text-emerald-300"> · {promptVersionId}</span></div>
                <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
                  切换版本
                  <select
                    value={promptVersionId}
                    onChange={(event) => { void changePromptVersion(event.target.value) }}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none"
                  >
                    <option value="default">default（内置）</option>
                    {promptVersions.filter((version) => version.id !== 'default').map((version) => <option key={version.id} value={version.id}>{version.id}</option>)}
                  </select>
                </div>
                {promptVersions.length === 0 && (
                  <div className="mt-1 text-[9px] leading-4 text-slate-600">还没有文件版本；编辑后保存会创建「节点编辑版本」。</div>
                )}
                <textarea
                  value={promptDraft}
                  onChange={(event) => setPromptDraft(event.target.value)}
                  spellCheck={false}
                  className="mt-1 h-[150px] w-full resize-y rounded border border-slate-700 bg-slate-900 p-2 font-mono text-[10px] leading-4 text-slate-300 outline-none focus:border-violet-500"
                />
                <div className="mt-1 text-[9px] text-slate-600">正文 {promptDraft.length} 字符</div>
                <button type="button" onClick={() => { void savePrompt() }} className="mt-1 rounded bg-violet-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-violet-500">保存提示词</button>
                {promptMsg && <div className={'mt-1 text-[9px] ' + (promptMsg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{promptMsg}</div>}
              </div>
            ) : (
              <div className="mt-3 border-t border-slate-800 pt-2 text-[10px] text-slate-600">玩家操作 / 程序阶段，无 LLM 提示词。</div>
            )}
            <div className="mt-3 border-t border-slate-800 pt-2">
              <div className="text-[10px] text-slate-500">工具契约</div>
              {selectedToolDefs.length > 0 ? selectedToolDefs.map((toolDef) => {
                const schema = toolDef.function.parameters as Record<string, unknown>
                const required = Array.isArray(schema.required) ? schema.required.map(String) : []
                return (
                  <details key={toolDef.function.name} open className="mt-1 rounded border border-slate-800 bg-slate-900/50">
                    <summary className="cursor-pointer px-2 py-1.5">
                      <code className="text-[10px] text-violet-200">{toolDef.function.name}</code>
                      {required.length > 0 && <span className="ml-1 text-[9px] text-amber-200">必填：{required.join(', ')}</span>}
                    </summary>
                    <div className="border-t border-slate-800 px-2 py-1.5">
                      <p className="text-[10px] leading-4 text-slate-500">{toolDef.function.description}</p>
                      <pre className="mt-1 max-h-48 overflow-auto rounded bg-slate-950 p-2 font-mono text-[9px] leading-4 text-slate-400">{JSON.stringify(schema, null, 2)}</pre>
                    </div>
                  </details>
                )
              }) : <div className="mt-1 text-[10px] text-slate-600">该阶段不调用工具。</div>}
            </div>
            <div className="mt-2 text-[9px] leading-4 text-slate-600">出边：{outgoing.length > 0 ? outgoing.map((edge) => (nodeById(edge.to)?.label ?? edge.to) + (edge.label ? '（' + edge.label + '）' : '')).join('；') : '结束节点'}</div>
          </div>
        )}
      </div>
      <div className="mt-2 text-[10px] leading-5 text-slate-600">条件：<span className="text-slate-400">PASS</span> → 开局；<span className="text-slate-400">FAIL</span> → 修正；<span className="text-slate-400">risk 触顶</span> → 后日谈；行动中可随时发起推理 / 终局。</div>
      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-6 text-slate-500">
        <span className="font-semibold text-slate-300">阶段工具白名单是什么？</span>
        它不是剧情流程，而是程序硬边界：每个 stage 只允许指定工具，防止模型在错误阶段调用工具。例如 turn 只能 submit_turn，truth_review 不允许调用工具，epilogue 也不允许。完整表在「输出 Schema」页底部。
      </div>
    </div>
  )
}

/** 只读输出 Schema：主从表格，左侧选工具，右侧看字段与 JSON。 */
export function SettingsSchema() {
  const [selectedName, setSelectedName] = useState(TOOL_DEFS[0]?.function.name ?? '')
  const tool = TOOL_DEFS.find((item) => item.function.name === selectedName) ?? TOOL_DEFS[0]
  if (!tool) return null
  const schema = tool.function.parameters as Record<string, unknown>
  const required = Array.isArray(schema.required) ? schema.required.map(String) : []
  const stages = Object.entries(STAGE_TOOL_WHITELIST)
    .filter(([, tools]) => tools.includes(tool.function.name))
    .map(([stage]) => stage)
  const selectedChars = JSON.stringify(tool.function).length
  const totalChars = TOOL_DEFS.reduce((sum, item) => sum + JSON.stringify(item.function).length, 0)
  return (
    <div>
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="note" size={17} className="text-violet-300" />输出 Schema</h2>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">六个工具的只读契约；字段来自 tool-defs.ts，与 state-reducer / executor 强耦合。需要调整时直接改代码并跑测试，不在这里编辑。</p>
      <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] leading-5 text-slate-500">
        当前工具 <span className="text-slate-200">{selectedChars} 字符</span> · 六工具合计 <span className="text-slate-200">{totalChars} 字符</span>（名称 + 说明 + 参数 Schema）
      </div>
      <div className="mt-3 flex min-h-[480px] gap-3">
        <div className="w-56 shrink-0 space-y-1">
          {TOOL_DEFS.map((item) => {
            const itemStages = Object.entries(STAGE_TOOL_WHITELIST).filter(([, tools]) => tools.includes(item.function.name)).map(([stage]) => stage)
            return (
              <button
                key={item.function.name}
                type="button"
                onClick={() => setSelectedName(item.function.name)}
                className={'w-full rounded-lg border px-2.5 py-2 text-left transition ' + (item.function.name === tool.function.name ? 'border-violet-400/40 bg-violet-500/10' : 'border-transparent hover:bg-slate-800/60')}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-mono text-[11px] text-violet-200">{item.function.name}</div>
                  <span className="shrink-0 text-[9px] tabular-nums text-slate-600">{JSON.stringify(item.function).length} 字</span>
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">{itemStages.join(' / ') || '无阶段'}</div>
              </button>
            )
          })}
        </div>
        <div className="min-w-0 flex-1 rounded-xl border border-slate-800 bg-slate-950/40">
          <div className="border-b border-slate-800 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-violet-500/10 px-1.5 py-0.5 text-[11px] text-violet-200">{tool.function.name}</code>
              <span className="text-[10px] text-slate-500">{stages.join(' / ') || '无阶段'}</span>
            </div>
            <p className="mt-1 text-[11px] leading-5 text-slate-500">{tool.function.description}</p>
            <div className="mt-2 flex flex-wrap gap-1">
              {required.length > 0
                ? required.map((field) => <span key={field} className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[9px] text-amber-200">{field}</span>)
                : <span className="text-[10px] text-slate-600">无必填字段</span>}
            </div>
          </div>
          <pre className="max-h-[430px] overflow-auto p-4 font-mono text-[10px] leading-5 text-slate-400">{JSON.stringify(schema, null, 2)}</pre>
        </div>
      </div>
      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="text-[11px] font-semibold text-slate-300">阶段白名单</div>
        <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
          {Object.entries(STAGE_TOOL_WHITELIST).map(([stage, tools]) => (
            <div key={stage} className="flex flex-wrap items-center gap-1.5 text-[10px]">
              <span className="w-28 shrink-0 text-slate-500">{stage}</span>
              {tools.length > 0 ? tools.map((name) => <code key={name} className="rounded bg-slate-800 px-1 py-0.5 text-slate-400">{name}</code>) : <span className="text-slate-600">（无工具）</span>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
