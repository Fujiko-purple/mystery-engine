/**
 * V4 设置/治理面板（只依赖 V4 store 与新 shell-store，不依赖旧 src/store.ts）。
 *
 * 拆成独立 panel，便于 V4SettingsModal 做按页签懒加载，也便于单独测试。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { getLlmConfig } from '../../config'
import { Icon, type IconName } from '../../ui/Icon'
import { useV4Store } from '../store'
import { PROMPT_DEFS } from '../prompts'
import {
  listV4PromptVersions,
  loadV4PromptOverrides,
  resetV4PromptOverride,
  setV4PromptOverride,
  type V4PromptOverride,
  type V4PromptVersion,
} from '../prompts/overrides'
import { useShellStore } from './shell-store'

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

/** 概览：当前案件/回合/证据/risk、模型、V4 提示词与档案数量。 */
export function V4SettingsOverview() {
  const session = useV4Store((s) => s.session)
  const view = useV4Store((s) => s.view)
  const modelCfg = getLlmConfig('turn')
  const activeCase = session.caseInstanceId ? session.store.getCase(session.caseInstanceId) : null
  const caseName = view?.caseName || session.selectedCaseName || activeCase?.caseName || '未开局'
  const turnCount = view?.turnCount ?? session.state.turnCount
  const evidenceCount = view?.discoveredEvidence.length ?? Object.keys(session.state.discoveredEvidence).length
  const risk = view?.risk ?? session.state.risk
  const maxRisk = view?.maxRisk ?? session.state.maxRisk
  const promptCount = PROMPT_DEFS.length
  const overrideCount = Object.keys(loadV4PromptOverrides()).length
  const archiveCount = session.store.listCases().length
  const modelName = modelCfg.model || modelCfg.models?.[0]?.id || '未配置'
  const provider = modelCfg.name || '未配置'
  return (
    <div>
      <PanelHeader title="概览" desc="V4 对局、模型与治理数据的只读快照。" icon="gamepad" />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="当前案件" value={caseName} hint={activeCase ? '已建立 CaseInstance' : '尚未建立案件快照'} />
        <StatCard label="回合 / 阶段" value={String(turnCount)} hint={session.state.phase} />
        <StatCard label="已发现证据" value={String(evidenceCount)} hint="discoveredEvidence" />
        <StatCard label="现场 Risk" value={risk + ' / ' + maxRisk} hint="达到上限触发社交失败" />
        <StatCard label="当前模型" value={modelName} hint={provider} />
        <StatCard label="V4 提示词" value={String(promptCount)} hint={overrideCount ? overrideCount + ' 条浏览器覆盖' : '全部默认'} />
        <StatCard label="案件档案" value={String(archiveCount)} hint="本机 localStorage 案件" />
        <StatCard label="当前分支" value={session.branchId ? session.branchId.slice(0, 18) : '—'} hint={session.caseInstanceId ?? '无 CaseInstance'} />
      </div>
      <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-relaxed text-slate-500">
        说明：V4 设置只展示 V4 引擎的数据；旧 V2 的流程、治理 Agent、输出 Schema 页不会出现在这里，避免把两套状态混在一起。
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
export function V4SettingsAppearance() {
  const wallpaper = useShellStore((s) => s.wallpaper)
  const theme = useShellStore((s) => s.theme)
  const loadWallpapers = useShellStore((s) => s.loadWallpapers)
  const uploadWallpaper = useShellStore((s) => s.uploadWallpaper)
  const setActiveWallpaper = useShellStore((s) => s.setActiveWallpaper)
  const deleteWallpaper = useShellStore((s) => s.deleteWallpaper)
  const setWallpaperDarkness = useShellStore((s) => s.setWallpaperDarkness)
  const setCardAlpha = useShellStore((s) => s.setCardAlpha)
  const setTheme = useShellStore((s) => s.setTheme)
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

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

  async function remove(id: string) {
    if (!window.confirm('确定删除这张壁纸吗？')) return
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
                  {wallpaper.active === item.id && <span className="absolute left-1.5 top-1.5 rounded bg-amber-400/90 px-1 py-0.5 text-[9px] font-semibold text-slate-900">当前</span>}
                </button>
                <button
                  type="button"
                  title="删除壁纸"
                  onClick={() => void remove(item.id)}
                  className="absolute right-1.5 top-1.5 hidden h-6 w-6 items-center justify-center rounded bg-black/60 text-red-300 backdrop-blur group-hover:flex"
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
    </div>
  )
}

/** 档案：V4 CaseInstance 列表 / 继续 / 导出 / 导入。 */
export function V4SettingsArchive({ onClose }: { onClose?: () => void }) {
  const session = useV4Store((s) => s.session)
  const loadCase = useV4Store((s) => s.loadCase)
  const recordArchive = useV4Store((s) => s.recordArchive)
  const fileRef = useRef<HTMLInputElement>(null)
  const [refresh, setRefresh] = useState(0)
  const [message, setMessage] = useState('')
  const cases = useMemo(() => session.store.listCases(), [session, refresh])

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
      <PanelHeader title="案件档案" desc="本机保存的 V4 CaseInstance；可继续、导出 JSON 或从文件导入。" icon="archive" />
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

const CHECKPOINT_STEP_LABELS: Record<string, string> = {
  scene_select: '选场景',
  truth_locked: '真相锁定',
  opening: '开场',
  action: '行动',
  reasoning: '推理',
  verdict: '裁决',
  accuse: '裁决',
  epilogue: '后日谈',
}

function stepLabel(stepType: string): string {
  return CHECKPOINT_STEP_LABELS[stepType] ?? stepType
}

/** 案件版本：当前案件的分支与 checkpoint 列表，可从快照分支。 */
export function V4SettingsVersions() {
  const session = useV4Store((s) => s.session)
  const branch = useV4Store((s) => s.branch)
  const switchBranch = useV4Store((s) => s.switchBranch)
  const caseId = session.caseInstanceId
  const instance = caseId ? session.store.getCase(caseId) : null
  const branches = caseId ? session.store.listBranches(caseId) : []
  const currentBranch = instance && session.branchId ? instance.branches[session.branchId] : null
  const checkpoints = currentBranch?.checkpoints ?? session.checkpoints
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
                      onClick={() => { if (window.confirm('从这里新建分支？原分支会保留。')) branch(item.turnId, '从 ' + (item.actionSummary.slice(0, 14) || '历史节点') + ' 分支') }}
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
    </div>
  )
}

const V4_PROMPT_STAGE_LABELS: Record<string, string> = {
  system: '系统提示',
  scene_generate: '场景生成',
  truth_generate: '真相生成',
  truth_review: '真相审查',
  truth_revise: '真相修正',
  opening: '原子开局',
  turn: '行动回合',
  reasoning: '推理复盘',
  accuse: '终局裁决',
  epilogue: '结局后日谈',
}

function formatLocalTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes())
}

function diffLines(a: string, b: string): Array<{ kind: 'same' | 'add' | 'del'; text: string }> {
  const A = a.split('\n')
  const B = b.split('\n')
  const dp = Array.from({ length: A.length + 1 }, () => new Array<number>(B.length + 1).fill(0))
  for (let i = A.length - 1; i >= 0; i--) {
    for (let j = B.length - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: Array<{ kind: 'same' | 'add' | 'del'; text: string }> = []
  let i = 0
  let j = 0
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { out.push({ kind: 'same', text: A[i] }); i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: A[i++] })
    else out.push({ kind: 'add', text: B[j++] })
  }
  while (i < A.length) out.push({ kind: 'del', text: A[i++] })
  while (j < B.length) out.push({ kind: 'add', text: B[j++] })
  return out
}

/** V4 提示词：默认/覆盖查看、编辑、保存、恢复默认、版本回退。 */
export function V4SettingsPrompts() {
  const [overrides, setOverrides] = useState<Record<string, V4PromptOverride>>({})
  const [selected, setSelected] = useState(PROMPT_DEFS[0]?.id ?? '')
  const [draft, setDraft] = useState(PROMPT_DEFS[0]?.defaultText ?? '')
  const [msg, setMsg] = useState('')
  const [versions, setVersions] = useState<V4PromptVersion[]>([])
  const [compare, setCompare] = useState<V4PromptVersion | null>(null)
  const def = PROMPT_DEFS.find((item) => item.id === selected) ?? PROMPT_DEFS[0]
  const current = def ? overrides[def.id] : undefined

  function reload(id: string): Record<string, V4PromptOverride> {
    const next = loadV4PromptOverrides()
    setOverrides(next)
    setVersions(listV4PromptVersions(id))
    return next
  }

  useEffect(() => {
    if (!def) return
    const next = loadV4PromptOverrides()
    setOverrides(next)
    setDraft(next[def.id]?.text ?? def.defaultText)
    setVersions(listV4PromptVersions(def.id))
    setCompare(null)
    setMsg('')
  }, [def?.id])

  if (!def) return null

  function save() {
    try {
      const saved = setV4PromptOverride(def.id, draft)
      reload(def.id)
      setDraft(saved.text)
      setCompare(null)
      setMsg('✓ 已保存覆盖 v' + saved.version + '；下一次 LLM 调用生效')
    } catch (error) {
      setMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  function reset() {
    try {
      resetV4PromptOverride(def.id)
      reload(def.id)
      setDraft(def.defaultText)
      setCompare(null)
      setMsg('✓ 已恢复默认；下一次 LLM 调用生效')
    } catch (error) {
      setMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  function rollback(version: V4PromptVersion) {
    if (!window.confirm('回退到 v' + version.version + '？会生成一条新的覆盖版本记录。')) return
    try {
      const saved = setV4PromptOverride(def.id, version.text)
      reload(def.id)
      setDraft(saved.text)
      setCompare(null)
      setMsg('✓ 已回退，生成覆盖 v' + saved.version + '；下一次 LLM 调用生效')
    } catch (error) {
      setMsg('✗ ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto pr-1">
        {PROMPT_DEFS.map((prompt) => {
          const override = overrides[prompt.id]
          return (
            <button
              key={prompt.id}
              type="button"
              onClick={() => setSelected(prompt.id)}
              className={
                'w-full rounded-lg px-2 py-1.5 text-left text-xs transition ' +
                (selected === prompt.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60')
              }
            >
              <div className="flex items-center gap-2">
                <Icon name="note" size={13} className="shrink-0 text-violet-300/80" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{prompt.title}</div>
                  <div className="truncate text-[10px] text-slate-600">{V4_PROMPT_STAGE_LABELS[prompt.stage] ?? prompt.stage} · {prompt.id}</div>
                </div>
                {override && <span className="shrink-0 rounded bg-violet-500/15 px-1 py-0.5 text-[9px] text-violet-300">v{override.version}</span>}
              </div>
            </button>
          )
        })}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name="note" size={14} className="text-violet-300" />{def.title}</div>
            <div className="mt-0.5 text-xs text-slate-500">{def.description}</div>
          </div>
          <span className={'shrink-0 rounded px-1.5 py-0.5 text-[10px] ' + (current ? 'bg-violet-500/15 text-violet-200' : 'bg-slate-800 text-slate-400')}>
            {current ? '覆盖 v' + current.version : '默认'}
          </span>
        </div>
        {def.variables.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5 text-[10px] text-slate-500">
            变量：
            {def.variables.map((variable) => <code key={variable} className="rounded bg-slate-950 px-1 py-0.5">{variable}</code>)}
          </div>
        )}
        <details className="mb-2 rounded-lg border border-slate-800 bg-slate-950/50">
          <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] text-slate-400">查看默认文本（只读）</summary>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap border-t border-slate-800/80 p-2.5 font-mono text-[10px] leading-relaxed text-slate-400">{def.defaultText}</pre>
        </details>
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          spellCheck={false}
          className="min-h-[260px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300 outline-none focus:border-violet-500"
        />
        {versions.length > 0 && (
          <div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
              <span>版本历史（最多 50 条；点击版本对比当前草稿）</span>
              {compare && <button type="button" onClick={() => setCompare(null)} className="text-violet-300">关闭对比</button>}
            </div>
            <div className="space-y-1">
              {versions.map((version) => (
                <div key={version.version + version.updatedAt} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCompare(version)}
                    className={'min-w-0 flex-1 rounded px-1.5 py-0.5 text-left text-[10px] ' + (compare?.version === version.version ? 'bg-violet-500/20 text-violet-200' : 'bg-slate-800 text-slate-400 hover:text-slate-200')}
                  >
                    v{version.version} · {formatLocalTime(version.updatedAt)}
                  </button>
                  <button type="button" onClick={() => rollback(version)} className="shrink-0 rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-violet-200">回退</button>
                </div>
              ))}
            </div>
            {compare && (
              <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed">
                {diffLines(compare.text, draft).map((line, index) => (
                  <div key={index} className={line.kind === 'add' ? 'text-emerald-400' : line.kind === 'del' ? 'text-red-400' : 'text-slate-500'}>
                    {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '} {line.text}
                  </div>
                ))}
              </pre>
            )}
          </div>
        )}
        <div className="mt-2 flex items-center gap-2">
          <button type="button" onClick={save} className="rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-violet-500">保存覆盖</button>
          <button type="button" onClick={reset} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-400 transition hover:text-slate-200">恢复默认</button>
          <span className={'text-xs ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>
        </div>
        <p className="mt-1 text-[10px] text-slate-600">覆盖保存在浏览器 localStorage；不修改 V4 默认提示词文件。</p>
      </div>
    </div>
  )
}
