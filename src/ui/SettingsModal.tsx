/**
 * 设置 / 治理中心:
 * - 左侧导航:概览 / 流程 / 提示词 / 模型路由 / 运行记录 / 数据
 * - 外观、档案库、提供商配置沿用现有弹窗(由 HUD 传入回调)
 * - 提示词覆盖写 config/prompt-overrides.json;每次保存追加版本记录
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  getLlmConfig,
  loadLlmProfiles,
  loadLlmRouting,
  resolveLlmChoice,
  saveLlmRouting,
  stageRole,
  type LlmProfilesState,
} from '../config'
import { PIPELINE_STAGES, PROMPT_DEFS } from '../governance/prompt-defs'
import { loadPipelineConfig, savePipelineConfig } from '../governance/pipeline-config'
import { ApiSettingsPanel } from './ApiSettings'
import { AppearancePanel } from './AppearanceModal'
import { ArchivePanel } from './ArchiveModal'
import { useGameStore, selectState } from '../store'
import { Icon, type IconName } from './Icon'
import { ModalFrame } from './ModalFrame'

type TabId = 'overview' | 'pipeline' | 'prompts' | 'models' | 'trace' | 'data' | 'providers' | 'appearance' | 'archive'

const ROLE_LABELS: Record<string, string> = {
  director: '导演',
  narrator: '叙述者',
  reviewer: '审查官',
  judge: '裁判',
  human: '玩家操作',
  state: '程序状态',
}

const STAGE_LABELS: Record<string, string> = {
  system: '系统提示',
  scene_generate: '场景生成',
  scene_select: '玩家选择',
  truth_generate: '真相生成',
  truth_review: '真相审查',
  truth_revise: '真相修正',
  opening: '开场正文',
  turn: '行动回合',
  reasoning: '推理复盘',
  accuse: '最终指控',
  archive: '归档',
  unknown: '未标记',
}

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

function stageLabel(stage: string | undefined): string {
  return stage ? STAGE_LABELS[stage] ?? stage : '未标记'
}

interface PromptOverride {
  text: string
  version: number
  updatedAt?: string
}

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<TabId>('overview')

  const tabs: Array<{ id: TabId; label: string; icon: IconName }> = [
    { id: 'overview', label: '概览', icon: 'gamepad' },
    { id: 'pipeline', label: '流程', icon: 'network' },
    { id: 'prompts', label: '提示词', icon: 'note' },
    { id: 'models', label: '模型路由', icon: 'brain' },
    { id: 'trace', label: '运行记录', icon: 'scroll' },
    { id: 'data', label: '数据', icon: 'book' },
    { id: 'providers', label: '提供商 / 模型目录', icon: 'key' },
    { id: 'appearance', label: '外观', icon: 'picture' },
    { id: 'archive', label: '档案库', icon: 'book' },
  ]

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      zClass="z-[55]"
      cardClass="h-[84vh] w-[min(1120px,94vw)] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/80 backdrop-blur-md"
    >
      <div className="flex h-full min-h-0">
        <aside className="flex w-44 shrink-0 flex-col border-r border-slate-800 bg-slate-950/40 p-3">
          <div className="mb-4 flex items-center justify-between px-1">
            <h2 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
              <Icon name="cog" size={16} />
              设置
            </h2>
            <button onClick={onClose} className="rounded p-1 text-slate-500 hover:text-slate-300">
              <Icon name="x" size={14} />
            </button>
          </div>
          <nav className="space-y-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition ' +
                  (tab === t.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200')
                }
              >
                <Icon name={t.icon} size={14} />
                {t.label}
              </button>
            ))}
          </nav>

        </aside>

        <section className="h-full min-w-0 flex-1 overflow-y-auto p-5">
          {tab === 'overview' && <OverviewPanel onOpenTrace={() => setTab('trace')} />}
          {tab === 'pipeline' && <PipelinePanel />}
          {tab === 'prompts' && <PromptPanel focusId={null} />}
          {tab === 'models' && <ModelRoutingPanel onOpenApi={() => setTab('providers')} />}
          {tab === 'trace' && <TracePanel />}
          {tab === 'data' && <DataPanel />}
          {tab === 'providers' && <ApiSettingsPanel />}
          {tab === 'appearance' && <AppearancePanel />}
          {tab === 'archive' && <ArchivePanel />}
        </section>
      </div>
    </ModalFrame>
  )
}

function SectionTitle({ title, desc }: { title: string; desc?: string }) {
  return (
    <div className="mb-4">
      <h3 className="text-base font-semibold text-slate-200">{title}</h3>
      {desc && <p className="mt-1 text-xs text-slate-500">{desc}</p>}
    </div>
  )
}

function OverviewPanel({ onOpenTrace }: { onOpenTrace: () => void }) {
  const state = useGameStore(selectState)
  const [prompts, setPrompts] = useState<Record<string, PromptOverride>>({})
  const [traceCount, setTraceCount] = useState<number | null>(null)
  const profiles = loadLlmProfiles()
  const active = getLlmConfig()

  useEffect(() => {
    void fetch('/api/prompts').then((r) => r.json()).then((d: { overrides?: Record<string, PromptOverride> }) => setPrompts(d.overrides ?? {})).catch(() => {})
    void fetch('/api/trace?count=1').then((r) => r.json()).then((d: { count?: number }) => setTraceCount(Number(d?.count ?? 0))).catch(() => setTraceCount(0))
  }, [])

  return (
    <div>
      <SectionTitle title="概览" desc="当前这局、当前模型、提示词与调用记录的总览。" />
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">当前案件</div>
          <div className="mt-1 text-lg font-semibold text-slate-200">《{state.caseName || state.sceneName || '未开始'}》</div>
          <div className="mt-2 text-xs text-slate-500">
            {state.phase} · 回合 {state.turnCount} · AP {state.ap}/{state.maxAp} · 线索 {state.clues.length}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">当前模型</div>
          <div className="mt-1 text-lg font-semibold text-slate-200">{active.model || '未选择'}</div>
          <div className="mt-2 text-xs text-slate-500">
            {active.name || '未配置'} · {profiles.profiles.length} 套配置 · 选中 {profiles.selection?.model || '无'}
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">提示词覆盖</div>
          <div className="mt-1 text-lg font-semibold text-slate-200">{Object.keys(prompts).length} / {PROMPT_DEFS.length}</div>
          <div className="mt-2 text-xs text-slate-500">未覆盖的提示词使用代码内置默认值</div>
        </div>
        <button onClick={onOpenTrace} className="rounded-xl border border-slate-800 bg-slate-950/40 p-4 text-left transition hover:border-violet-500/40">
          <div className="text-xs text-slate-500">最近调用记录</div>
          <div className="mt-1 text-lg font-semibold text-slate-200">{traceCount ?? '—'} 条</div>
          <div className="mt-2 text-xs text-violet-300">点击查看运行记录 →</div>
        </button>
      </div>
    </div>
  )
}

function PipelinePanel() {
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 24, y: 12 })
  const [selectedId, setSelectedId] = useState<string>(PIPELINE_STAGES[0]?.id ?? '')
  const [, forceRefresh] = useState(0)
  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  useEffect(() => {
    const refresh = () => forceRefresh((v) => v + 1)
    window.addEventListener('llm-profiles-changed', refresh)
    return () => window.removeEventListener('llm-profiles-changed', refresh)
  }, [])

  const selected = PIPELINE_STAGES.find((s) => s.id === selectedId) ?? PIPELINE_STAGES[0]

  function zoomAt(next: number, clientX?: number, clientY?: number) {
    const z = Math.min(1.6, Math.max(0.55, next))
    const rect = viewportRef.current?.getBoundingClientRect()
    if (!rect) { setZoom(z); return }
    const x = (clientX ?? rect.left + rect.width / 2) - rect.left
    const y = (clientY ?? rect.top + rect.height / 2) - rect.top
    setPan((p) => ({ x: x - ((x - p.x) * z) / zoom, y: y - ((y - p.y) * z) / zoom }))
    setZoom(z)
  }

  return (
    <div className="flex h-full min-h-0 gap-3">
      <div className="min-w-0 flex-1">
        <SectionTitle title="流程" desc="滚轮缩放、拖拽空白平移;点击节点在右侧改提示词和模型。" />
        <div
          ref={viewportRef}
          className="relative h-[58vh] touch-none select-none overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60 cursor-grab active:cursor-grabbing"
          style={{ backgroundImage: 'radial-gradient(circle, rgba(148,163,184,0.16) 1px, transparent 1px)', backgroundSize: '18px 18px' }}
          onWheel={(e) => {
            e.preventDefault()
            zoomAt(zoom - e.deltaY * 0.0012, e.clientX, e.clientY)
          }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return
            dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const d = dragRef.current
            if (!d) return
            setPan({ x: d.panX + e.clientX - d.x, y: d.panY + e.clientY - d.y })
          }}
          onPointerUp={(e) => {
            dragRef.current = null
            if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
          }}
          onPointerCancel={() => { dragRef.current = null }}
        >
          <div className="absolute left-3 top-3 z-20 flex items-center gap-1">
            <button onClick={() => zoomAt(zoom + 0.1)} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-300">＋</button>
            <button onClick={() => zoomAt(zoom - 0.1)} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-xs text-slate-300">－</button>
            <button onClick={() => { setZoom(1); setPan({ x: 24, y: 12 }) }} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-[10px] text-slate-400">重置</button>
            <span className="px-1 text-[10px] text-slate-600">{Math.round(zoom * 100)}%</span>
          </div>
          <div
            className="pointer-events-none absolute left-0 top-0 w-[430px] will-change-transform"
            style={{ transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + zoom + ')' , transformOrigin: '0 0' }}
          >
            <div className="flex flex-col px-5 py-5">
              {PIPELINE_STAGES.map((stage, i) => {
                const def = PROMPT_DEFS.find((p) => p.id === stage.promptId)
                const model = stage.promptId ? getLlmConfig(stage.id).model : '程序执行'
                const active = selectedId === stage.id
                return (
                  <div key={stage.id} className="relative pb-7 pl-11 last:pb-0">
                    {i < PIPELINE_STAGES.length - 1 && (
                      <>
                        <span className="absolute left-[15px] top-8 bottom-0 w-px bg-slate-700" />
                        <span className="absolute bottom-1 left-[9px] text-[11px] text-slate-600">▾</span>
                      </>
                    )}
                    <div className={'absolute left-0 top-0 flex h-8 w-8 items-center justify-center rounded-full border ' + (active ? 'border-violet-400 bg-violet-500/20 text-violet-200' : 'border-slate-600 bg-slate-900 text-slate-400')}>
                      <Icon name={stage.icon} size={15} />
                    </div>
                    <button
                      onClick={() => setSelectedId(stage.id)}
                      onPointerDown={(e) => e.stopPropagation()}
                      className={'pointer-events-auto inline-flex max-w-[300px] flex-col items-start rounded-lg border px-3 py-1.5 text-left transition ' + (active ? 'border-violet-500/60 bg-violet-500/10' : 'border-slate-700/80 bg-slate-900/80 hover:border-slate-500')}
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                        <span className="text-[10px] text-slate-500">{i + 1}.</span>
                        {stage.name}
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-1 text-[9px] text-slate-500">
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-950/70 px-1 py-0.5"><Icon name={def?.icon ?? 'note'} size={9} />{def?.id ?? '程序执行'}</span>
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-950/70 px-1 py-0.5"><Icon name="brain" size={9} />{model || '未选择'}</span>
                        <span className="rounded bg-slate-950/70 px-1 py-0.5">{stage.kind}</span>
                      </span>
                    </button>
                    <div className="mt-1 max-w-[300px] text-[10px] leading-relaxed text-slate-500">{stage.description}</div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="flex w-[330px] shrink-0 flex-col overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        {selected && <StageInspector stage={selected} key={selected.id} />}
      </div>
    </div>
  )
}

function StageInspector({ stage }: { stage: (typeof PIPELINE_STAGES)[number] }) {
  const [overrides, setOverrides] = useState<Record<string, PromptOverride>>({})
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState('')
  const [profiles] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [routing, setRouting] = useState(() => loadLlmRouting())
  const [enabled, setEnabled] = useState(() => loadPipelineConfig().enabled[stage.id] !== false)
  const def = PROMPT_DEFS.find((p) => p.id === stage.promptId)
  const options = useMemo(() => choiceOptions(profiles), [profiles])
  const choice = resolveLlmChoice(stage.id)
  const stageChoice = routing.stages[stage.id]
  const stageParams = routing.params[stage.id] ?? {}

  async function loadOverrides() {
    const d = (await (await fetch('/api/prompts')).json()) as { overrides?: Record<string, PromptOverride> }
    setOverrides(d.overrides ?? {})
  }
  useEffect(() => { void loadOverrides() }, [])
  useEffect(() => {
    if (def) setDraft(overrides[def.id]?.text ?? def.defaultText)
    setMsg('')
  }, [def?.id, overrides])

  async function savePrompt() {
    if (!def) return
    const res = await fetch('/api/prompts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: def.id, text: draft }) })
    if (!res.ok) { setMsg('✗ ' + await res.text()); return }
    window.dispatchEvent(new Event('prompts-changed'))
    await loadOverrides()
    setMsg('✓ 已保存')
  }
  async function resetPrompt() {
    if (!def) return
    try {
      const res = await fetch('/api/prompts?id=' + encodeURIComponent(def.id), { method: 'DELETE' })
      if (!res.ok) throw new Error(await res.text())
      window.dispatchEvent(new Event('prompts-changed'))
      await loadOverrides()
      setMsg('✓ 已恢复默认')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    }
  }
  function toggleEnabled(next: boolean) {
    setEnabled(next)
    const config = loadPipelineConfig()
    config.enabled[stage.id] = next
    savePipelineConfig(config)
  }
  function setStageModel(value: string) {
    const [profileId, model] = value.split('|')
    const next = { ...routing, stages: { ...routing.stages } }
    if (value) next.stages[stage.id] = { profileId, model }
    else delete next.stages[stage.id]
    setRouting(next)
    saveLlmRouting(next)
  }
  function setStageParam(key: 'temperature' | 'maxTokens', raw: string) {
    const value = raw === '' ? undefined : Number(raw)
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) return
    const next = { ...routing, params: { ...routing.params } }
    const current = { ...(next.params[stage.id] ?? {}) }
    if (value === undefined) delete current[key]
    else current[key] = value
    if (Object.keys(current).length) next.params[stage.id] = current
    else delete next.params[stage.id]
    setRouting(next)
    saveLlmRouting(next)
  }

  return (
    <div className="flex h-full flex-col text-xs">
      <div className="mb-2 flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-500/15 text-violet-200"><Icon name={stage.icon} size={14} /></span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{stage.name}</div>
          <div className="text-[10px] text-slate-500">{stageLabel(stage.id)} · {roleLabel(stage.role)}</div>
          <div className="mt-0.5 text-[10px] leading-relaxed text-slate-600">{stage.description}</div>
        </div>
      </div>
      {(stage.id === 'truth_review' || stage.id === 'truth_revise') && (
        <label className="mb-2 flex items-center justify-between rounded-lg border border-slate-800 px-2 py-1.5 text-[11px] text-slate-400">
          启用此阶段(拓扑)
          <input type="checkbox" checked={enabled} onChange={(e) => toggleEnabled(e.target.checked)} className="accent-violet-500" />
        </label>
      )}
      {def ? (
        <>
          <div className="mb-1 flex items-center justify-between text-slate-500">
            <span className="inline-flex items-center gap-1"><Icon name={def.icon} size={12} />{def.id}</span>
            <span>{overrides[def.id] ? 'v' + overrides[def.id].version : '默认'}</span>
          </div>
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="min-h-[180px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-2 font-mono text-[11px] leading-relaxed text-slate-300 outline-none focus:border-violet-500"
          />
          <div className="mt-1 flex gap-1.5">
            <button onClick={() => void savePrompt()} className="rounded bg-violet-600 px-2 py-1 text-[11px] text-white hover:bg-violet-500">保存提示词</button>
            <button onClick={() => void resetPrompt()} className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200">恢复默认</button>
            <span className={msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400'}>{msg}</span>
          </div>
        </>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-700 p-3 text-slate-500">该阶段由程序直接执行,没有提示词。</div>
      )}
      {def && (
      <div className="mt-3 border-t border-slate-800 pt-2">
        <div className="mb-1 text-slate-500">阶段模型(覆盖角色/{roleLabel(stageRole(stage.id))})</div>
        <select
          value={stageChoice ? stageChoice.profileId + '|' + stageChoice.model : ''}
          onChange={(e) => setStageModel(e.target.value)}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300 outline-none"
        >
          <option value="">继承角色({roleLabel(stageRole(stage.id))})</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <div className="mt-1 text-[10px] text-slate-600">实际生效:{choice ? choice.model : '未解析到模型'}</div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="text-[10px] text-slate-500">
            温度
            <input
              type="number"
              step="0.1"
              min="0"
              max="2"
              value={stageParams.temperature ?? ''}
              onChange={(e) => setStageParam('temperature', e.target.value)}
              placeholder="默认"
              className="mt-0.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none"
            />
          </label>
          <label className="text-[10px] text-slate-500">
            最大 tokens
            <input
              type="number"
              step="1024"
              min="256"
              value={stageParams.maxTokens ?? ''}
              onChange={(e) => setStageParam('maxTokens', e.target.value)}
              placeholder="自动"
              className="mt-0.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none"
            />
          </label>
        </div>
      </div>
      )}
    </div>
  )
}

interface PromptVersion {
  ts: string
  id: string
  version: number
  text: string
}

/** 极简行级 diff:用于提示词版本对比 */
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
    if (A[i] === B[j]) {
      out.push({ kind: 'same', text: A[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'del', text: A[i++] })
    } else {
      out.push({ kind: 'add', text: B[j++] })
    }
  }
  while (i < A.length) out.push({ kind: 'del', text: A[i++] })
  while (j < B.length) out.push({ kind: 'add', text: B[j++] })
  return out
}

function PromptPanel({ focusId }: { focusId: string | null }) {
  const [overrides, setOverrides] = useState<Record<string, PromptOverride>>({})
  const [selected, setSelected] = useState(focusId ?? PROMPT_DEFS[0]?.id ?? '')
  const [draft, setDraft] = useState('')
  const [gmRules, setGmRules] = useState('')
  const [msg, setMsg] = useState('')
  const [versions, setVersions] = useState<PromptVersion[]>([])
  const [compare, setCompare] = useState<PromptVersion | null>(null)

  const def = PROMPT_DEFS.find((p) => p.id === selected) ?? PROMPT_DEFS[0]

  async function loadOverrides() {
    try {
      const d = (await (await fetch('/api/prompts')).json()) as { overrides?: Record<string, PromptOverride> }
      setOverrides(d.overrides ?? {})
    } catch {
      setOverrides({})
    }
  }

  async function loadVersions(id: string) {
    try {
      const d = (await (await fetch('/api/prompts/versions?id=' + encodeURIComponent(id))).json()) as PromptVersion[]
      setVersions(Array.isArray(d) ? d : [])
    } catch {
      setVersions([])
    }
  }

  useEffect(() => {
    void loadOverrides()
    void fetch('/api/config/system-prompt').then((r) => (r.ok ? r.text() : '')).then(setGmRules).catch(() => {})
  }, [])

  useEffect(() => {
    if (!def) return
    setDraft(overrides[def.id]?.text ?? (def.id === 'gm-rules' ? gmRules : def.defaultText))
    setCompare(null)
    setMsg('')
    void loadVersions(def.id)
  }, [def?.id, overrides, gmRules])

  async function save() {
    if (!def) return
    try {
      const res = await fetch('/api/prompts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: def.id, text: draft }),
      })
      if (!res.ok) throw new Error(await res.text())
      window.dispatchEvent(new Event('prompts-changed'))
      await loadOverrides()
      await loadVersions(def.id)
      setMsg('✓ 已保存;下一轮调用生效')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  async function reset() {
    if (!def) return
    await fetch('/api/prompts?id=' + encodeURIComponent(def.id), { method: 'DELETE' })
    window.dispatchEvent(new Event('prompts-changed'))
    await loadOverrides()
    await loadVersions(def.id)
    setCompare(null)
    setMsg('✓ 已恢复默认')
  }

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto pr-1">
        {PROMPT_DEFS.map((p) => (
          <button
            key={p.id}
            onClick={() => setSelected(p.id)}
            className={
              'w-full rounded-lg px-2 py-1.5 text-left text-xs transition ' +
              (selected === p.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60')
            }
          >
            <div className="flex items-center gap-2">
              <Icon name={p.icon} size={13} className="shrink-0 text-violet-300/80" />
              <div className="min-w-0">
                <div className="truncate font-medium">{p.name}</div>
                <div className="truncate text-[10px] text-slate-600">{stageLabel(p.stage)} · {p.id}</div>
              </div>
            </div>
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {def && (
          <>
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-200"><Icon name={def.icon} size={14} className="text-violet-300" />{def.name}</div>
                <div className="mt-0.5 text-xs text-slate-500">{def.description}</div>
              </div>
              <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                {overrides[def.id] ? 'v' + overrides[def.id].version : '默认'}
              </span>
            </div>
            {def.variables.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5 text-[10px] text-slate-500">
                变量:
                {def.variables.map((v) => (
                  <code key={v} className="rounded bg-slate-950 px-1 py-0.5">{v}</code>
                ))}
              </div>
            )}
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
              className="min-h-[320px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300 outline-none focus:border-violet-500"
            />
            {versions.length > 0 && (
              <div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
                  <span>版本历史（点击对比当前草稿）</span>
                  {compare && <button onClick={() => setCompare(null)} className="text-violet-300">关闭对比</button>}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {versions.map((v) => (
                    <button
                      key={v.ts + v.version}
                      onClick={() => setCompare(v)}
                      className={'rounded px-1.5 py-0.5 text-[10px] ' + (compare?.version === v.version ? 'bg-violet-500/20 text-violet-200' : 'bg-slate-800 text-slate-400 hover:text-slate-200')}
                    >
                      v{v.version} · {v.ts.slice(5, 16).replace('T', ' ')}
                    </button>
                  ))}
                </div>
                {compare && (
                  <pre className="mt-2 max-h-28 overflow-auto whitespace-pre-wrap font-mono text-[10px] leading-relaxed">
                    {diffLines(compare.text, draft).map((d, i) => (
                      <div key={i} className={d.kind === 'add' ? 'text-emerald-400' : d.kind === 'del' ? 'text-red-400' : 'text-slate-500'}>
                        {d.kind === 'add' ? '+' : d.kind === 'del' ? '-' : ' '} {d.text}
                      </div>
                    ))}
                  </pre>
                )}
              </div>
            )}
            <div className="mt-2 flex items-center gap-2">
              <button onClick={() => void save()} className="rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500">
                保存覆盖
              </button>
              <button onClick={() => void reset()} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-400 hover:text-slate-200">
                恢复默认
              </button>
              <span className={'text-xs ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function choiceOptions(profiles: LlmProfilesState) {
  return profiles.profiles.flatMap((p) =>
    p.models.map((m) => ({ value: p.id + '|' + m.id, label: (p.name || '未命名') + ' / ' + (m.label || m.id) })),
  )
}

function roleIcon(role: string): IconName {
  const map: Record<string, IconName> = {
    director: 'sparkles',
    narrator: 'message',
    reviewer: 'shield',
    judge: 'gavel',
    human: 'users',
    state: 'archive',
  }
  return map[role] ?? 'brain'
}

function ModelRoutingPanel({ onOpenApi }: { onOpenApi: () => void }) {
  const [profiles] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [routing, setRouting] = useState(() => loadLlmRouting())
  const options = useMemo(() => choiceOptions(profiles), [profiles])
  const roles = useMemo(() => [...new Set(PIPELINE_STAGES.filter((s) => s.promptId).map((s) => s.role))], [])

  function updateStage(stageId: string, value: string) {
    const [profileId, model] = value.split('|')
    const next = { ...routing, stages: { ...routing.stages } }
    if (value) next.stages[stageId] = { profileId, model }
    else delete next.stages[stageId]
    setRouting(next)
    saveLlmRouting(next)
  }
  function updateRole(role: string, value: string) {
    const [profileId, model] = value.split('|')
    const next = { ...routing, roles: { ...routing.roles } }
    if (value) next.roles[role] = { profileId, model }
    else delete next.roles[role]
    setRouting(next)
    saveLlmRouting(next)
  }

  return (
    <div>
      <SectionTitle title="模型路由" desc="解析顺序:阶段覆盖 > 角色覆盖 > 顶部当前选择。阶段/角色留空表示继承。" />
      <div className="mb-4 flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="text-xs text-slate-500">
          当前全局选择:<span className="text-slate-300">{profiles.selection?.model || '未选择'}</span>
        </div>
        <button onClick={onOpenApi} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-slate-100">
          提供商 / 模型目录 →
        </button>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div>
          <div className="mb-2 text-xs font-semibold text-slate-400">角色覆盖</div>
          <div className="space-y-2">
            {roles.map((role) => {
              const choice = routing.roles[role]
              return (
                <div key={role} className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/30 p-2">
                  <span className="flex w-20 shrink-0 items-center gap-1.5 text-xs text-slate-400"><Icon name={roleIcon(role)} size={12} />{roleLabel(role)}</span>
                  <select
                    value={choice ? choice.profileId + '|' + choice.model : ''}
                    onChange={(e) => updateRole(role, e.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none"
                  >
                    <option value="">继承全局</option>
                    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              )
            })}
          </div>
        </div>
        <div>
          <div className="mb-2 text-xs font-semibold text-slate-400">阶段覆盖</div>
          <div className="space-y-2">
            {PIPELINE_STAGES.filter((s) => s.promptId).map((stage) => {
              const choice = routing.stages[stage.id]
              return (
                <div key={stage.id} className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/30 p-2">
                  <span className="flex w-28 shrink-0 items-center gap-1.5 text-xs text-slate-400"><Icon name={stage.icon} size={12} />{stage.name}</span>
                  <select
                    value={choice ? choice.profileId + '|' + choice.model : ''}
                    onChange={(e) => updateStage(stage.id, e.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none"
                  >
                    <option value="">继承角色({roleLabel(stageRole(stage.id))})</option>
                    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

interface TraceEntry {
  ts?: string
  runId?: string | null
  turn?: number | null
  stage?: string
  promptId?: string | null
  promptVersion?: number | null
  model?: string
  durationMs?: number
  ok?: boolean
  tools?: string[]
  request?: { messages?: unknown[] }
  response?: { content?: string | null; reasoning?: string | null; toolCalls?: unknown[] }
}

interface TurnEntry {
  ts?: string
  runId?: string
  turn?: number
  phase?: string
  action?: string
  options?: string[]
  apBefore?: number
  apAfter?: number
  cluesBefore?: number
  cluesAfter?: number
  suspicionsBefore?: number
  suspicionsAfter?: number
  model?: string
  ending?: string | null
}

function TracePanel() {
  const [mode, setMode] = useState<'calls' | 'turns'>('calls')
  const [calls, setCalls] = useState<TraceEntry[]>([])
  const [turns, setTurns] = useState<TurnEntry[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [callData, turnData] = await Promise.all([
        fetch('/api/trace').then((r) => r.json()).catch(() => []),
        fetch('/api/turns').then((r) => r.json()).catch(() => []),
      ])
      setCalls(Array.isArray(callData) ? (callData as TraceEntry[]).reverse() : [])
      setTurns(Array.isArray(turnData) ? (turnData as TurnEntry[]).reverse() : [])
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, [])

  const visibleCalls = calls.filter((e) => !filter || (e.stage ?? '').includes(filter) || (e.promptId ?? '').includes(filter) || stageLabel(e.stage).includes(filter) || (e.model ?? '').includes(filter))
  const visibleTurns = turns.filter((e) => !filter || (e.action ?? '').includes(filter) || (e.phase ?? '').includes(filter) || stageLabel(e.phase).includes(filter))
  useEffect(() => { setSelected(null) }, [filter])

  function switchMode(next: 'calls' | 'turns') {
    setMode(next)
    setSelected(null)
    setFilter('')
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <SectionTitle title="运行记录" desc="按调用看每次 LLM 的完整请求/响应;按回合看玩家选择、AP 与线索变化。" />
        <button onClick={() => void load()} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">
          {loading ? '加载中…' : '刷新'}
        </button>
      </div>
      <div className="mb-2 flex items-center gap-2">
        <button
          onClick={() => switchMode('calls')}
          className={'rounded-lg px-3 py-1.5 text-xs ' + (mode === 'calls' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200')}
        >
          调用记录 ({calls.length})
        </button>
        <button
          onClick={() => switchMode('turns')}
          className={'rounded-lg px-3 py-1.5 text-xs ' + (mode === 'turns' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200')}
        >
          回合记录 ({turns.length})
        </button>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="筛选阶段 / promptId / 行动"
          className="ml-auto w-64 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
        <div className="max-h-[52vh] space-y-1 overflow-y-auto pr-1">
          {mode === 'calls' && visibleCalls.map((e, i) => {
            const prev = visibleCalls[i - 1]
            const groupChanged = !prev || prev.runId !== e.runId || prev.turn !== e.turn
            return (
              <div key={i}>
                {groupChanged && (
                  <div className="mb-1 mt-2 px-1 text-[10px] text-slate-600">
                    {e.runId || '当前局'} · 回合 {e.turn ?? '—'}
                  </div>
                )}
                <button
                  onClick={() => setSelected(i)}
                  className={
                    'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' +
                    (selected === i ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-slate-300">{stageLabel(e.stage)}</span>
                    <span className="shrink-0 text-[10px] text-slate-600">{e.durationMs ? Math.round(e.durationMs) + 'ms' : ''}</span>
                  </div>
                  <div className="truncate text-[10px] text-slate-500">{e.promptId || '无 promptId'}{e.promptVersion ? ' v' + e.promptVersion : ''} · {e.model || '?'}</div>
                  <div className="truncate text-[10px] text-slate-600">{e.ts?.slice(11, 19)}</div>
                </button>
              </div>
            )
          })}
          {mode === 'turns' && visibleTurns.map((e, i) => (
            <button
              key={i}
              onClick={() => setSelected(i)}
              className={
                'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' +
                (selected === i ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-300">回合 {e.turn ?? '—'} · {e.phase || ''}</span>
                <span className="shrink-0 text-[10px] text-slate-600">AP {e.apBefore}→{e.apAfter}</span>
              </div>
              <div className="truncate text-[10px] text-slate-500">{e.action || '无行动'}</div>
              <div className="truncate text-[10px] text-slate-600">线索 {e.cluesBefore}→{e.cluesAfter} · 疑点 {e.suspicionsBefore}→{e.suspicionsAfter}</div>
            </button>
          ))}
          {((mode === 'calls' && visibleCalls.length === 0) || (mode === 'turns' && visibleTurns.length === 0)) && (
            <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">
              {mode === 'calls' ? '还没有调用记录' : '还没有回合记录'}
            </div>
          )}
        </div>
        <div className="min-h-[300px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          {selected !== null && (mode === 'calls' ? visibleCalls[selected] : visibleTurns[selected]) ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-300">
              {JSON.stringify(mode === 'calls' ? visibleCalls[selected] : visibleTurns[selected], null, 2)}
            </pre>
          ) : (
            <div className="text-xs text-slate-500">选择左侧一条记录查看详情。</div>
          )}
        </div>
      </div>
    </div>
  )
}

function DataPanel() {
  const [cases, setCases] = useState<unknown[]>([])
  useEffect(() => {
    void fetch('/api/cases').then((r) => r.json()).then((d: unknown[]) => setCases(Array.isArray(d) ? d : [])).catch(() => {})
  }, [])
  return (
    <div>
      <SectionTitle title="数据" desc="档案、提示词版本与运行记录都落在项目目录,可直接查看/备份。" />
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">已归档案件</div>
          <div className="mt-1 text-2xl font-semibold text-slate-200">{cases.length}</div>
          <div className="mt-1 text-[11px] text-slate-500">saves/cases/&lt;案件&gt;/case.json</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">提示词覆盖</div>
          <div className="mt-1 text-2xl font-semibold text-slate-200">config/prompt-overrides.json</div>
          <div className="mt-1 text-[11px] text-slate-500">版本历史:logs/prompt-versions.jsonl</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">调用记录</div>
          <div className="mt-1 text-2xl font-semibold text-slate-200">logs/trace.jsonl</div>
          <div className="mt-1 text-[11px] text-slate-500">完整请求/响应/耗时</div>
        </div>
      </div>
    </div>
  )
}
