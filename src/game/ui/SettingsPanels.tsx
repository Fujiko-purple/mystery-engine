/**
 * 设置/治理面板（只依赖 store 与新 shell-store，不依赖旧版前端 store）。
 *
 * 拆成独立 panel，便于 SettingsModal 做按页签懒加载，也便于单独测试。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { getLlmConfig, loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../../config'
import { Icon, type IconName } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { useGameStore } from '../store'
import { PROMPT_DEFS } from '../prompts'
import { loadPromptOverrides } from '../prompts/overrides'
import { useShellStore } from './shell-store'
import { getContentPromptDefault, notePromptActiveVersion, setContentPromptDefault } from '../runtime/prompt-content'
import { ConfirmDialog } from './ConfirmDialog'
import { deletePromptVersion, listPromptVersions, readPromptActive, readPromptVersion, writePromptActive, writePromptVersion } from '../runtime/content-client'
import { loadHistoryLimit, saveHistoryLimit } from '../runtime/history-settings'
import { getStageToolDefs, getStageTools, STAGE_TOOL_WHITELIST, TOOL_DEFS } from '../engine/tool-defs'
import { FORMAT_CONTRACT_LIST } from '../engine/format-contracts'
import { stepLabel } from './step-display'
import { branchStatusLabel } from './branch-display'
import { STAGE_META, isStageId, stageShortName } from '../domain/stage-meta'
import { downloadText } from './download'
import { CaseSummary } from './CaseSummary'
import { buildTimelineRows } from './timeline-rows'
import { StoryReviewModal } from './StoryReviewModal'
import { CaseBlueprintPanel } from './CaseBlueprintPanel'
import { listFinishedCases } from '../runtime/history'
import type { CaseInstance } from '../domain/checkpoint'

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

  function exportCase(caseInstanceId: string, caseName: string) {
    try {
      recordArchive('导出案件', { caseInstanceId })
      const json = session.store.exportCaseJson(caseInstanceId)
      downloadText((caseName || 'case') + '-' + caseInstanceId + '.json', json)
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
                <CaseSummary
                  caseName={item.caseName}
                  caseType={item.caseType}
                  createdAt={item.createdAt}
                  branchCount={branches}
                  active={active}
                  caseId={item.caseInstanceId}
                  showCaseId
                />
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
  const inheritedCount = caseId && session.branchId
    ? buildTimelineRows({
        branches,
        currentBranchId: session.branchId,
        getCheckpoints: (branchId) => session.store.getCheckpoints(caseId, branchId),
      }).inheritedCount
    : 0
  const checkpoints = currentBranch?.checkpoints ?? session.checkpoints
  /** 分支行显示精确失败原因：取该分支最后一个快照的 ending.outcome。 */
  function endingOutcomeOf(branchId: string): string | undefined {
    if (!caseId) return undefined
    const list = session.store.getCheckpoints(caseId, branchId)
    return list[list.length - 1]?.gameState.ending?.outcome
  }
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
                {item.title || (index === 0 ? '原始分支' : '分支 ' + (index + 1))} · {branchStatusLabel(item.status, endingOutcomeOf(item.branchId))}
              </button>
            ))}
          </div>
          <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950/40">
            <div className="border-b border-slate-800 px-3 py-2 text-[10px] text-slate-500">当前分支 · {checkpoints.length} 个快照{inheritedCount > 0 ? ' · 另有 ' + inheritedCount + ' 条继承自父分支（需切到父分支才能从那里分叉）' : ''}</div>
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
  ...Object.fromEntries(Object.entries(STAGE_META).map(([stage, meta]) => [stage, meta.short])),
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
    // 侧栏徽标与当前版本必须同步：改名 / 删除当前版本后不能等刷新才更新。
    setActiveMap((previous) => ({ ...previous, [promptId]: active }))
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
    notePromptActiveVersion(def.id, version)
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
    notePromptActiveVersion(def.id, target)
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
    if (version === activeVersion) {
      await writePromptActive(def.id, 'default')
      notePromptActiveVersion(def.id, 'default')
    }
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

const ROUTING_STAGE_IDS = [
  'scene_generate',
  'truth_generate',
  'truth_review',
  'truth_revise',
  'opening',
  'turn',
  'state_sync',
  'reasoning',
  'accuse',
  'accusation_rebound',
  'epilogue',
  'format_repair',
] as const

/** 模型路由的候选阶段：标题同样来自注册表，只有共享修复需要更具体的说法。 */
const ROUTING_STAGES: Array<{ id: string; label: string }> = ROUTING_STAGE_IDS.map((id) => ({
  id,
  label: id === 'format_repair' ? '格式修复（共享）' : stageShortName(id),
}))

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
                  {profiles.filter((item) => item.enabled !== false).map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={choice?.model ?? ''}
                  disabled={!profile}
                  onChange={(event) => setStageChoice(stage.id, profile?.id ?? '', event.target.value)}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {(profile?.models ?? []).filter((model) => model.enabled !== false).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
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

type FlowTone = 'setup' | 'truth' | 'play' | 'side' | 'end' | 'player'
type FlowNodeKind = 'stage' | 'validator' | 'ai' | 'revalidate' | 'pass' | 'choice' | 'outcome' | 'note'

interface FlowNodeDef {
  id: string
  /** 非阶段节点的手写标题；阶段节点留空，由 STAGE_META 的短名填充。 */
  label?: string
  /** 图里需要更具体说法的阶段节点（例如「格式修复 AI」）。 */
  labelOverride?: string
  desc: string
  phase: string
  tone: FlowTone
  kind?: FlowNodeKind
  /** 该节点对应的模型 / 提示词阶段；格式修复节点为 format_repair。 */
  stage?: string
  x: number
  y: number
  w: number
  h: number
}

/** 解析后的节点：label 一定存在，渲染层不用再判空。 */
interface FlowNode extends FlowNodeDef {
  label: string
}

interface FlowEdgeDef {
  from: string
  to: string
  label?: string
  labelX?: number
  labelY?: number
  dashed?: boolean
  tone?: FlowTone | 'validator' | 'ai' | 'revalidate' | 'pass' | 'choice' | 'amber' | 'violet' | 'emerald'
  /** 显式路径：用于回环与绕开节点的长边。 */
  d?: string
  /** 折线拐点：自动生成圆角正交路径，优先于 d。 */
  points?: Array<[number, number]>
}

const FLOW_NODE_DEFS: FlowNodeDef[] = [
  // 主流程（左侧主脊，从上到下）：节点间距按 120/140 递增，给连线和标签留出通道。
  { id: 'scene_generate', desc: '生成 3 份卷宗候选', phase: 'lobby', tone: 'setup', x: 60, y: 20, w: 220, h: 84 },
  { id: 'scene_select', label: '选择卷宗', desc: '玩家选择案件与场景', phase: 'scene-select', tone: 'player', x: 60, y: 140, w: 220, h: 84 },
  { id: 'difficulty_select', label: '选择难度', desc: '决定风险带与生成取向', phase: 'difficulty-select', tone: 'player', x: 60, y: 260, w: 220, h: 84 },
  { id: 'truth_generate', desc: '生成完整 CaseBlueprint', phase: 'difficulty-select', tone: 'truth', x: 60, y: 380, w: 220, h: 84 },
  { id: 'truth_review', desc: '独立审查八条契约', phase: 'difficulty-select', tone: 'truth', x: 60, y: 500, w: 220, h: 84 },
  { id: 'opening', desc: '开场正文 + 首批状态', phase: 'playing', tone: 'play', x: 60, y: 700, w: 220, h: 84 },
  { id: 'turn', desc: '调查、询问、移动、对峙', phase: 'playing', tone: 'play', x: 60, y: 840, w: 220, h: 84 },
  { id: 'accuse', desc: '主张理解 + 语义裁决 + 确认', phase: 'playing', tone: 'end', x: 60, y: 980, w: 220, h: 84 },
  { id: 'accusation_rebound', desc: '驳回后的现场反应 + Risk + 后果', phase: 'playing', tone: 'end', x: 60, y: 1120, w: 220, h: 84 },
  { id: 'epilogue', desc: '按结局写余韵', phase: 'ended', tone: 'end', x: 60, y: 1320, w: 220, h: 84 },
  // 侧分支（右列）：修正 / 补全 / 复盘，与主脊保持 100px 横向间隔。
  { id: 'truth_revise', desc: '按意见定向修正', phase: 'difficulty-select', tone: 'truth', x: 380, y: 500, w: 220, h: 84 },
  { id: 'state_sync', desc: '漏填字段补 JSON；格式错也走修复', phase: 'playing', tone: 'side', x: 380, y: 840, w: 220, h: 84 },
  { id: 'reasoning', desc: '思维殿堂，不推进回合', phase: 'playing', tone: 'side', x: 380, y: 980, w: 220, h: 84 },
  // 公共校验 / 修复路径（从左侧大框延伸出去）
  { id: 'validator', label: '程序格式校验', desc: '当前阶段 validator：字段 / 枚举 / 工具调用 / ID / 正文。', phase: '', tone: 'side', kind: 'validator', x: 700, y: 360, w: 200, h: 90 },
  { id: 'format_repair', labelOverride: '格式修复 AI', desc: '独立调用 · promptId=format-repair · 沿用原阶段工具 · 只改结构。', phase: '', tone: 'truth', kind: 'ai', stage: 'format_repair', x: 960, y: 355, w: 220, h: 100 },
  { id: 'revalidate', label: '再校验', desc: '同一套 validator 再跑一次；仍失败才交给玩家。', phase: '', tone: 'side', kind: 'revalidate', x: 1230, y: 360, w: 180, h: 90 },
  { id: 'repair-pass', label: '通过 → 继续', desc: '进入原阶段后续：审查 / reducer / 锁定 / 下一阶段。', phase: '', tone: 'play', kind: 'pass', x: 960, y: 260, w: 220, h: 80 },
  { id: 'repair-choice', label: '玩家选择', desc: '再修复一次\n重新生成这一阶段\n取消 / 返回', phase: '', tone: 'end', kind: 'choice', x: 1510, y: 380, w: 220, h: 150 },
  { id: 'repair-outcome', label: '重新生成 / 取消', desc: '换一批 / 重跑本回合（新分支）/ 返回上一阶段。', phase: '', tone: 'side', kind: 'outcome', x: 1510, y: 620, w: 220, h: 64 },
]

/**
 * 阶段节点的标题从注册表取，只有非阶段节点保留手写 label。
 * 这样改 STAGE_META 的短名时，流程图不会停留在旧文案。
 */
const FLOW_NODES: FlowNode[] = FLOW_NODE_DEFS.map((node) => ({
  ...node,
  label: node.labelOverride ?? (isStageId(node.id) ? stageShortName(node.id) : (node.label ?? node.id)),
}))

const FLOW_EDGES: FlowEdgeDef[] = [
  // 主脊：一条直线向下，标签贴在节点之间的空白带里。
  { from: 'scene_generate', to: 'scene_select', tone: 'setup' },
  { from: 'scene_select', to: 'difficulty_select', tone: 'player' },
  { from: 'difficulty_select', to: 'truth_generate', tone: 'setup' },
  { from: 'truth_generate', to: 'truth_review', tone: 'truth' },
  { from: 'truth_review', to: 'opening', label: 'PASS', labelX: 170, labelY: 642, tone: 'emerald' },
  // 审查失败 → 修正 → 回到审查：走节点上方，避开主脊。
  { from: 'truth_review', to: 'truth_revise', label: 'FAIL', labelX: 330, labelY: 518, tone: 'amber' },
  // 修正 → 重审：从两个节点的下沿绕行，避免横线穿过 truth_generate 的底部。
  { from: 'truth_revise', to: 'truth_review', points: [[490, 584], [490, 630], [210, 630], [210, 584]], label: '修正后重审', labelX: 350, labelY: 616, dashed: true, tone: 'violet' },
  { from: 'opening', to: 'turn', tone: 'play' },
  // 回合侧分支：状态补全走右侧短横线；推理复盘走节点下方再绕回，不穿主脊。
  { from: 'turn', to: 'state_sync', points: [[280, 882], [380, 882]], label: '漏字段时', labelX: 330, labelY: 860, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'reasoning', points: [[240, 924], [240, 952], [360, 952], [360, 1022], [380, 1022]], label: '随时复盘', labelX: 320, labelY: 972, dashed: true, tone: 'amber' },
  { from: 'turn', to: 'accuse', tone: 'play' },
  // 终局分叉：裁决 → 回弹（主脊下段）；win / 证据不足走右侧旁路直接到后日谈。
  { from: 'accuse', to: 'accusation_rebound', points: [[140, 1064], [140, 1120]], label: '证据够但指错', labelX: 205, labelY: 1092, dashed: true, tone: 'amber' },
  { from: 'accuse', to: 'epilogue', points: [[280, 1000], [320, 1000], [320, 1362], [280, 1362]], label: 'win / 证据不足', labelX: 350, labelY: 1230, tone: 'end' },
  // 回弹 → 回到游戏（最左回环）；回弹 → 结案 / 社死（主脊继续向下）。
  { from: 'accusation_rebound', to: 'turn', points: [[60, 1162], [30, 1162], [30, 882], [60, 882]], label: '还能继续', labelX: 60, labelY: 960, dashed: true, tone: 'violet' },
  { from: 'accusation_rebound', to: 'epilogue', points: [[140, 1204], [140, 1320]], label: '结案 / 社死', labelX: 205, labelY: 1262, dashed: true, tone: 'end' },
  // Risk 触顶：最左侧独立通道，绕开回弹回环，从后日谈顶部进入。
  { from: 'turn', to: 'epilogue', points: [[60, 860], [15, 860], [15, 1280], [100, 1280], [100, 1320]], label: 'risk 触顶', labelX: 90, labelY: 1280, dashed: true, tone: 'amber' },
  // 公共校验 / 修复路径
  { from: 'validator', to: 'format_repair', label: '失败', labelX: 930, labelY: 393, tone: 'ai' },
  { from: 'format_repair', to: 'revalidate', label: '结果', labelX: 1205, labelY: 393, tone: 'ai' },
  { from: 'validator', to: 'repair-pass', points: [[800, 360], [800, 300], [960, 300]], label: '通过', labelX: 880, labelY: 288, tone: 'pass' },
  { from: 'revalidate', to: 'repair-pass', points: [[1320, 360], [1320, 300], [1180, 300]], label: '通过', labelX: 1250, labelY: 288, tone: 'pass' },
  { from: 'revalidate', to: 'repair-choice', points: [[1410, 405], [1510, 405]], label: '仍失败', labelX: 1460, labelY: 393, tone: 'amber' },
  { from: 'repair-choice', to: 'format_repair', points: [[1510, 470], [1470, 470], [1470, 560], [1070, 560], [1070, 455]], label: '再修复一次（不限次数）', labelX: 1245, labelY: 548, dashed: true, tone: 'violet' },
  { from: 'repair-choice', to: 'repair-outcome', label: '重新生成 / 取消', labelX: 1620, labelY: 575, tone: 'amber' },
]

const FLOW_WIDTH = 1770
// 主脊拉长到 1400+，避免裁决 / 回弹 / 后日谈挤在同一屏高度里。
const FLOW_HEIGHT = 1440

const FLOW_EDGE_COLOR: Record<string, string> = {
  setup: 'rgba(148,163,184,0.55)',
  truth: 'rgba(167,139,250,0.65)',
  play: 'rgba(52,211,153,0.65)',
  side: 'rgba(251,191,36,0.6)',
  end: 'rgba(251,191,36,0.7)',
  player: 'rgba(56,189,248,0.65)',
  validator: 'rgba(34,211,238,0.72)',
  ai: 'rgba(167,139,250,0.75)',
  revalidate: 'rgba(34,211,238,0.72)',
  pass: 'rgba(52,211,153,0.75)',
  choice: 'rgba(251,191,36,0.75)',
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
  player: 'border-sky-500/40 bg-sky-500/5 hover:border-sky-400/60',
}

const FLOW_LANE_STYLE: Record<Exclude<FlowNodeKind, 'stage'>, string> = {
  validator: 'border-cyan-500/40 bg-cyan-500/10 hover:border-cyan-400/60',
  ai: 'border-violet-500/50 bg-violet-500/10 hover:border-violet-400/70',
  revalidate: 'border-cyan-500/40 bg-cyan-500/10 hover:border-cyan-400/60',
  pass: 'border-emerald-500/30 bg-emerald-500/5 hover:border-emerald-400/60',
  choice: 'border-amber-500/50 bg-amber-500/10 hover:border-amber-400/70',
  outcome: 'border-slate-700 bg-slate-950/80 hover:border-slate-500',
  note: 'border-dashed border-slate-700 bg-slate-950/60 hover:border-slate-500',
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

/** 只读流程拓扑：可平移/缩放；点击节点在节点旁打开详情卡片。 */
export function SettingsFlow() {
  const phase = useGameStore((s) => s.session.state.phase)
  const [zoom, setZoom] = useState(0.54)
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
  const scale = Math.min(1.5, Math.max(0.35, zoom))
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
  }, [])
  const profiles = loadLlmProfiles().profiles
  const selectedNode = selectedId ? nodeById(selectedId) : null
  const selectedStage = selectedNode?.stage ?? selectedNode?.id ?? ''
  const selectedPrompt = selectedNode ? PROMPT_DEFS.find((item) => item.stage === selectedStage) ?? null : null
  // 阶段专属契约（accusation_rebound 的 submit_turn）必须按阶段取，不能按工具名从全局表反推。
  const selectedToolDefs = selectedNode ? getStageToolDefs(selectedStage) : []
  const selectedContract = selectedNode ? FORMAT_CONTRACT_LIST.find((item) => item.stage === selectedStage) ?? null : null
  const outgoing = selectedNode ? FLOW_EDGES.filter((edge) => edge.from === selectedNode.id) : []
  const selectedProfile = profiles.find((item) => item.id === profileId) ?? null
  const selectedIsPlayer = selectedNode?.tone === 'player'
  const selectedIsLane = selectedNode ? (selectedNode.kind ?? 'stage') !== 'stage' : false
  const selectedIsRepair = selectedNode?.id === 'format_repair'
  const hasModel = !!selectedPrompt

  function clampZoom(next: number): number {
    return Math.min(1.5, Math.max(0.35, next))
  }

  function resetView(): void {
    setZoom(0.54)
    setPan({ x: 0, y: 0 })
  }

  async function selectNode(node: FlowNodeDef): Promise<void> {
    setSelectedId(node.id)
    setPromptMsg('')
    setModelMsg('')
    const prompt = PROMPT_DEFS.find((item) => item.stage === (node.stage ?? node.id)) ?? null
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
    const route = loadLlmRouting().stages[node.stage ?? node.id]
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
    notePromptActiveVersion(selectedPrompt.id, value)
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
    notePromptActiveVersion(selectedPrompt.id, version)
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
      const routeKey = selectedNode.stage ?? selectedNode.id
      if (profileId && modelId) stages[routeKey] = { profileId, model: modelId }
      else delete stages[routeKey]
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

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200"><Icon name="network" size={17} className="text-violet-300" />流程拓扑</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">主流程与公共校验/修复路径合并为一张图：程序/玩家阶段用单独颜色，模型阶段带「校验」徽标；点击节点查看该节点的模型、提示词与作用。</p>
        </div>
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
                const height = viewportRef.current?.clientHeight ?? 680
                const next = Math.max(0.35, Math.min((width - 24) / FLOW_WIDTH, (height - 24) / FLOW_HEIGHT, 1))
                setZoom(next)
                setPan({ x: Math.max(0, Math.round(width / 2 - 895 * next)), y: 0 })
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
          <div className="pointer-events-none absolute rounded-2xl border border-slate-700/50 bg-slate-900/10" style={{ left: 20, top: 10, width: 600, height: 1410 }}>
            <span className="absolute right-2 top-2 rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">主流程</span>
          </div>
          <svg width={FLOW_WIDTH} height={FLOW_HEIGHT} className="pointer-events-none absolute inset-0">
            <defs>
              {Object.keys(FLOW_EDGE_COLOR).map((tone) => (
                <marker key={tone} id={'flow-arrow-' + tone} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0 L8,4 L0,8 Z" fill={FLOW_EDGE_COLOR[tone]} />
                </marker>
              ))}
            </defs>
            <path d="M 620 405 L 700 405" fill="none" stroke={FLOW_EDGE_COLOR.validator} strokeWidth="1.6" markerEnd="url(#flow-arrow-validator)" />
            <g>
              <rect x="624" y="383" width="70" height="20" rx="10" fill="rgba(2,6,23,0.97)" stroke={FLOW_EDGE_COLOR.validator} strokeOpacity="0.3" strokeWidth="0.8" />
              <circle cx="634" cy="393" r="2.5" fill={FLOW_EDGE_COLOR.validator} />
              <text x="642" y="396.5" fill="rgba(226,232,240,0.92)" fontSize="10.5">阶段输出</text>
            </g>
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
            const tools = getStageTools(node.id)
            const active = node.phase === phase
            const selected = node.id === selectedNode?.id
            const kind = node.kind ?? 'stage'
            const isLane = kind !== 'stage'
            const hasModelNode = PROMPT_DEFS.some((prompt) => prompt.stage === node.id)
            const laneLabel = kind === 'validator' || kind === 'revalidate' ? '程序校验' : kind === 'ai' ? 'AI 调用' : kind === 'choice' ? '玩家决定' : kind === 'note' ? '说明' : '路径'
            return (
              <button
                key={node.id}
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => selectNode(node)}
                style={{ left: node.x, top: node.y, width: node.w, height: node.h }}
                className={'absolute cursor-pointer rounded-xl border px-3 py-2.5 text-left shadow-lg transition ' + (selected ? 'border-violet-400/70 bg-slate-900/95 ring-2 ring-violet-400/30' : active ? 'border-amber-400/60 bg-slate-900/95 ring-1 ring-amber-400/30' : isLane ? FLOW_LANE_STYLE[kind] : FLOW_NODE_STYLE[node.tone])}
              >
                {isLane ? (
                  <>
                    <div className="text-[8px] uppercase tracking-[0.14em] text-slate-500">{laneLabel}</div>
                    <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                    <div className={'mt-1 text-[11px] leading-4 ' + (kind === 'choice' ? 'whitespace-pre-line text-amber-100/90' : 'line-clamp-2 text-slate-400')}>{node.desc}</div>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9px] tabular-nums text-slate-600">{node.id}</span>
                      <div className="flex items-center gap-1">
                        {hasModelNode && <span className="rounded bg-cyan-500/15 px-1 py-0.5 text-[8px] text-cyan-200">校验</span>}
                        {node.tone === 'player' && <span className="rounded bg-sky-500/15 px-1 py-0.5 text-[8px] text-sky-200">程序</span>}
                        {active && <span className="rounded bg-amber-400/15 px-1 py-0.5 text-[9px] text-amber-200">当前</span>}
                      </div>
                    </div>
                    <div className="mt-1 text-[15px] font-semibold leading-5 text-slate-100">{node.label}</div>
                    <div className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-slate-500">{node.desc}</div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {tools.length > 0
                        ? tools.map((tool) => <code key={tool} className="rounded bg-violet-500/10 px-1 py-0.5 text-[10px] text-violet-200">{tool}</code>)
                        : <span className="text-[10px] text-slate-600">{node.tone === 'player' ? '玩家操作 / 无模型' : '无工具'}</span>}
                    </div>
                  </>
                )}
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
                <div className="mt-0.5 flex flex-wrap gap-1 text-[9px] text-slate-500"><code>{selectedNode.stage ?? selectedNode.id}</code><span>·</span><span>{selectedNode.phase || (selectedNode.kind ?? '阶段')}</span></div>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} className="rounded p-1 text-slate-500 hover:text-slate-200"><Icon name="x" size={12} /></button>
            </div>
            <p className="mt-1 text-[10px] leading-4 text-slate-500">{selectedNode.desc}</p>
            {hasModel ? (
              <div className="mt-2 rounded border border-slate-800 bg-slate-900/50 p-2">
                <div className="text-[10px] text-slate-500">{selectedIsRepair ? '模型路由（format_repair，跟随「模型路由」页）' : '模型路由（同步到「模型路由」页）'}</div>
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
                  {profiles.filter((item) => item.enabled !== false).map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={modelId}
                  disabled={!selectedProfile}
                  onChange={(event) => setModelId(event.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[10px] text-slate-300 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {(selectedProfile?.models ?? []).filter((model) => model.enabled !== false).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
                </select>
                <button type="button" onClick={saveModel} className="rounded border border-emerald-500/30 px-2 py-1 text-[10px] text-emerald-300 hover:bg-emerald-500/10">保存</button>
              </div>
                {modelMsg && <div className={'mt-1 text-[9px] ' + (modelMsg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{modelMsg}</div>}
                {selectedIsRepair && <div className="mt-1 text-[9px] leading-4 text-slate-600">修复调用沿用原阶段工具；Journal 仍记原阶段，模型按 format_repair 路由。</div>}
              </div>
            ) : (
              <div className="mt-2 rounded border border-sky-500/20 bg-sky-500/5 px-2 py-1.5 text-[10px] leading-4 text-sky-200/80">
                {selectedIsPlayer ? '程序 / 玩家阶段：不调用模型，也不经过格式修复。' : '这是公共校验 / 修复路径上的说明节点，不单独调用模型。'}
              </div>
            )}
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
              <div className="mt-3 border-t border-slate-800 pt-2 text-[10px] text-slate-600">{selectedIsPlayer ? '程序 / 玩家阶段：不调用模型，没有提示词。' : '该节点不单独调用模型，没有独立提示词。'}</div>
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
              }) : <div className="mt-1 text-[10px] text-slate-600">{selectedIsRepair ? '修复调用沿用原阶段工具（set_scene_options / save_case_outline / start_game / submit_turn / feedback_mind_palace / submit_verdict），不新增第七个工具。' : '该阶段 / 节点不调用工具。'}</div>}
            </div>
            {selectedContract && (
              <div className="mt-3 border-t border-slate-800 pt-2">
                <div className="text-[10px] text-slate-500">格式校验与修复</div>
                <dl className="mt-1 grid grid-cols-[62px_1fr] gap-x-2 gap-y-1 text-[10px] leading-4">
                  <dt className="text-slate-600">校验器</dt><dd className="text-cyan-200">{selectedContract.validator}</dd>
                  <dt className="text-slate-600">自动修复</dt><dd className="text-slate-300">{selectedContract.autoRepairLimit} 次，之后交给玩家</dd>
                  <dt className="text-slate-600">必须保留</dt><dd className="text-slate-300">{selectedContract.preserveFields.join('、')}</dd>
                  <dt className="text-slate-600">失败后</dt><dd className="text-slate-300">{selectedContract.failOpen ? 'fail-open：保留正文与中性选项' : '再修复 / ' + selectedContract.regenerateLabel + ' / ' + selectedContract.cancelLabel}</dd>
                </dl>
              </div>
            )}
            {selectedIsLane && (
              <div className="mt-3 rounded border border-slate-800 bg-slate-900/40 px-2 py-1.5 text-[10px] leading-4 text-slate-500">
                {selectedNode.kind === 'validator' && '所有带「校验」徽标的模型阶段共用这个入口；具体校验器由当前阶段决定。'}
                {selectedNode.kind === 'pass' && '通过后回到原阶段的后续：审查 / State-Sync / reducer / 锁定 / 下一阶段。'}
                {selectedNode.kind === 'choice' && '自动修复仅 1 次；再修复不限次数；同一时间只允许一个修复请求。'}
                {selectedNode.kind === 'outcome' && '重新生成按阶段语义执行；取消 / 返回不回滚已经提交的状态。'}
                {selectedNode.kind === 'note' && '它只说明路径，不执行任何动作；具体阶段仍看左侧主流程。'}
              </div>
            )}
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


/** 总档案：只记录玩到结局的案件；一个案件留一条，点开看已结束分支的完整回顾。 */
export function SettingsFinishedArchive() {
  const session = useGameStore((s) => s.session)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const [openId, setOpenId] = useState<string | null>(null)
  const [selected, setSelected] = useState<{ caseId: string; branchId: string } | null>(null)
  const [mode, setMode] = useState<'review' | 'truth'>('review')
  const [pendingDelete, setPendingDelete] = useState<{ caseId: string; caseName: string; branches: number } | null>(null)
  const [pendingBranch, setPendingBranch] = useState<{ caseId: string; branchId: string; title: string; last: boolean } | null>(null)
  const loadCase = useGameStore((s) => s.loadCase)
  const bumpCases = useGameStore((s) => s.bumpCases)
  const initGame = useGameStore((s) => s.init)

  const rows = useMemo(() => {
    void casesRevision
    try {
      const store = session.store
      const all = store.listCases()
        .map((item) => store.getCase(item.caseInstanceId))
        .filter((item): item is CaseInstance => !!item)
      return listFinishedCases(all).map((item) => ({
        case: item,
        branches: store.listBranches(item.caseInstanceId)
          .filter((branch) => branch.status !== 'active')
          .map((branch) => {
            const checkpoints = store.getCheckpoints(item.caseInstanceId, branch.branchId)
            const last = checkpoints[checkpoints.length - 1]
            return {
              ...branch,
              turn: last?.turnNumber ?? 0,
              // 总档案直接显示这一局的具体结局标题（失败局就是失败的标题）。
              endingTitle: last?.gameState.ending?.title ?? '',
            }
          }),
      }))
    } catch {
      return []
    }
  }, [session, casesRevision])

  return (
    <div>
      <PanelHeader title="总档案" desc="只记录玩到结局的案件；点开案件文件夹，选一个分支直接看完整回顾。" icon="book" />
      <div className="flex h-[calc(88vh-170px)] min-h-[440px]">
        <div className="flex w-[268px] shrink-0 flex-col overflow-y-auto border-r border-[var(--line)] pr-2">
          {rows.length === 0 ? (
            <p className="px-2 py-4 text-[11.5px] leading-6 text-[var(--text-3)]">还没有玩到结局的案件。玩完一局后，这里会出现它的记录；未结束的对局在「档案」里看。</p>
          ) : rows.map(({ case: item, branches }) => {
            const open = openId === item.caseInstanceId
            return (
              <div key={item.caseInstanceId} className="group">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setOpenId(open ? null : item.caseInstanceId)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left transition hover:bg-[var(--bg-hover)]"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={cx('h-3 w-3 shrink-0 text-[var(--text-3)] transition-transform', open && 'rotate-90')}><path d="m9 6 6 6-6 6" /></svg>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-[var(--text)]">{item.caseName}</span>
                      <span className="mt-0.5 block truncate text-[10.5px] text-[var(--text-3)]">{item.caseType} · {branches.length} 个结局 · {item.createdAt.slice(0, 10)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    title="删除这个案件文件"
                    aria-label="删除案件"
                    onClick={() => setPendingDelete({ caseId: item.caseInstanceId, caseName: item.caseName, branches: branches.length })}
                    className="shrink-0 rounded-md p-1 text-[var(--text-3)] opacity-40 transition hover:text-red-300 group-hover:opacity-100"
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-3.5 w-3.5"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
                  </button>
                </div>
                {open && branches.map((branch) => {
                  const active = selected?.caseId === item.caseInstanceId && selected?.branchId === branch.branchId
                  return (
                    <div key={branch.branchId} className="group/branch mb-0.5 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => { setSelected({ caseId: item.caseInstanceId, branchId: branch.branchId }); setMode('review') }}
                        className={cx(
                          'flex min-w-0 flex-1 items-center gap-2 rounded-md py-1.5 pl-7 pr-2 text-left text-[11.5px] transition',
                          active ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{branch.title}</span>
                        <span className="shrink-0 text-[10px] text-[var(--text-3)]">{branch.endingTitle || branchStatusLabel(branch.status)}</span>
                      </button>
                      <button
                        type="button"
                        title={branches.length <= 1 ? '这是该案最后一个分支，删除会连同案件文件一起删' : '删除这个结局分支'}
                        aria-label="删除分支"
                        onClick={() => setPendingBranch({ caseId: item.caseInstanceId, branchId: branch.branchId, title: branch.title, last: branches.length <= 1 })}
                        className="shrink-0 rounded-md p-1 text-[var(--text-3)] opacity-40 transition hover:text-red-300 group-hover/branch:opacity-100"
                      >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} className="h-3 w-3"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6" /></svg>
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          })}
        </div>
        <div className="flex min-w-0 flex-1 flex-col pl-3">
          <div className="mb-2 flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setMode('review')}
              className={cx('h-[26px] rounded-md px-2 text-[11.5px] transition', mode === 'review' ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')}
            >
              案件回顾
            </button>
            <button
              type="button"
              onClick={() => setMode('truth')}
              className={cx('h-[26px] rounded-md px-2 text-[11.5px] transition', mode === 'truth' ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-3)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')}
            >
              预生成真相
            </button>
          </div>
          <div className="min-h-0 flex-1">
            {mode === 'truth' ? (
              (selected?.caseId || openId || rows[0]?.case.caseInstanceId) ? (
                <CaseBlueprintPanel caseId={(selected?.caseId || openId || rows[0]?.case.caseInstanceId) as string} />
              ) : (
                <div className="flex h-full items-center justify-center px-6 text-center text-[12px] leading-6 text-[var(--text-3)]">左边选一个案件，这里会显示它的预生成真相。</div>
              )
            ) : selected ? (
              <StoryReviewModal
                embedded
                open
                caseId={selected.caseId}
                branchId={selected.branchId}
                onClose={() => setSelected(null)}
              />
            ) : (
              <div className="flex h-full items-center justify-center px-6 text-center text-[12px] leading-6 text-[var(--text-3)]">
                左边选一个已结束的分支，这里会显示它的完整回顾。
              </div>
            )}
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={!!pendingDelete}
        title="删除案件文件？"
        message={pendingDelete ? '《' + pendingDelete.caseName + '》的 ' + pendingDelete.branches + ' 条分支、全部正文与记录都会被删除，且不可撤销。' : ''}
        confirmLabel="删除案件"
        tone="danger"
        onConfirm={() => {
          if (!pendingDelete) return
          try {
            const current = useGameStore.getState().session
            current.store.deleteCase(pendingDelete.caseId)
            bumpCases()
            if (current.caseInstanceId === pendingDelete.caseId) initGame()
            setSelected((value) => (value?.caseId === pendingDelete.caseId ? null : value))
            setOpenId((value) => (value === pendingDelete.caseId ? null : value))
            setPendingDelete(null)
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
      <ConfirmDialog
        open={!!pendingBranch}
        title={pendingBranch?.last ? '删除案件文件？' : '删除这个结局分支？'}
        message={pendingBranch
          ? (pendingBranch.last
            ? '「' + pendingBranch.title + '」是该案最后一个分支，删除它会连同整个案件文件、正文与记录一起删除，不可撤销。'
            : '「' + pendingBranch.title + '」及其子分支会从案件里移除；案件与其他分支保留，不可撤销。')
          : ''}
        confirmLabel={pendingBranch?.last ? '删除整个案件' : '删除分支'}
        tone="danger"
        onConfirm={() => {
          if (!pendingBranch) return
          try {
            const current = useGameStore.getState().session
            if (pendingBranch.last) {
              current.store.deleteCase(pendingBranch.caseId)
              bumpCases()
              if (current.caseInstanceId === pendingBranch.caseId) initGame()
              setOpenId((value) => (value === pendingBranch.caseId ? null : value))
            } else {
              current.store.deleteBranch(pendingBranch.caseId, pendingBranch.branchId, { cascade: true })
              bumpCases()
              if (current.caseInstanceId === pendingBranch.caseId) loadCase(pendingBranch.caseId)
            }
            setSelected((value) => (value?.branchId === pendingBranch.branchId ? null : value))
            setPendingBranch(null)
          } catch (error) {
            alert('删除失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}
        onCancel={() => setPendingBranch(null)}
      />
    </div>
  )
}
