/**
 * 设置 / 治理中心:
 * - 左侧导航:概览 / 流程 / 提示词 / 模型路由 / 运行记录 / 数据
 * - 外观、档案库、提供商配置沿用现有弹窗(由 HUD 传入回调)
 * - 提示词覆盖写 config/prompt-overrides.json;每次保存追加版本记录
 */

import { useEffect, useMemo, useState } from 'react'
import {
  getLlmConfig,
  loadLlmProfiles,
  loadLlmRouting,
  saveLlmRouting,
  stageRole,
  type LlmProfilesState,
} from '../config'
import { PIPELINE_STAGES, PROMPT_DEFS } from '../governance/prompt-defs'
import { useGameStore, selectState } from '../store'
import { Icon, type IconName } from './Icon'
import { ModalFrame } from './ModalFrame'

type TabId = 'overview' | 'pipeline' | 'prompts' | 'models' | 'trace' | 'data'

interface PromptOverride {
  text: string
  version: number
  updatedAt?: string
}

export function SettingsModal({
  open,
  onClose,
  onOpenAppearance,
  onOpenArchive,
  onOpenApi,
}: {
  open: boolean
  onClose: () => void
  onOpenAppearance: () => void
  onOpenArchive: () => void
  onOpenApi: () => void
}) {
  const [tab, setTab] = useState<TabId>('overview')
  const [promptFocus, setPromptFocus] = useState<string | null>(null)

  const tabs: Array<{ id: TabId; label: string; icon: IconName }> = [
    { id: 'overview', label: '概览', icon: 'gamepad' },
    { id: 'pipeline', label: '流程', icon: 'network' },
    { id: 'prompts', label: '提示词', icon: 'note' },
    { id: 'models', label: '模型路由', icon: 'brain' },
    { id: 'trace', label: '运行记录', icon: 'scroll' },
    { id: 'data', label: '数据', icon: 'book' },
  ]

  function openPrompt(id: string) {
    setPromptFocus(id)
    setTab('prompts')
  }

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
          <div className="mt-auto space-y-1 border-t border-slate-800 pt-3">
            <button onClick={onOpenApi} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-400 hover:bg-slate-800/60 hover:text-slate-200">
              <Icon name="key" size={14} />
              提供商 / 模型目录
            </button>
            <button onClick={onOpenAppearance} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-400 hover:bg-slate-800/60 hover:text-slate-200">
              <Icon name="picture" size={14} />
              外观
            </button>
            <button onClick={onOpenArchive} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-400 hover:bg-slate-800/60 hover:text-slate-200">
              <Icon name="book" size={14} />
              档案库
            </button>
          </div>
        </aside>

        <section className="min-w-0 flex-1 overflow-y-auto p-5">
          {tab === 'overview' && <OverviewPanel onOpenTrace={() => setTab('trace')} />}
          {tab === 'pipeline' && <PipelinePanel onSelectPrompt={openPrompt} />}
          {tab === 'prompts' && <PromptPanel focusId={promptFocus} />}
          {tab === 'models' && <ModelRoutingPanel onOpenApi={onOpenApi} />}
          {tab === 'trace' && <TracePanel />}
          {tab === 'data' && <DataPanel />}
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
    void fetch('/api/trace').then((r) => r.json()).then((d: unknown[]) => setTraceCount(Array.isArray(d) ? d.length : 0)).catch(() => setTraceCount(0))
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

function PipelinePanel({ onSelectPrompt }: { onSelectPrompt: (id: string) => void }) {
  const [overrides, setOverrides] = useState<Record<string, PromptOverride>>({})
  useEffect(() => {
    void fetch('/api/prompts').then((r) => r.json()).then((d: { overrides?: Record<string, PromptOverride> }) => setOverrides(d.overrides ?? {})).catch(() => {})
  }, [])

  return (
    <div>
      <SectionTitle title="流程" desc="阶段 → 提示词 → 实际模型。点击阶段可跳到对应提示词。" />
      <div className="grid gap-3 md:grid-cols-2">
        {PIPELINE_STAGES.map((stage, i) => {
          const def = PROMPT_DEFS.find((p) => p.id === stage.promptId)
          const model = stage.promptId ? getLlmConfig(stage.id).model : '程序执行'
          const version = stage.promptId && overrides[stage.promptId] ? 'v' + overrides[stage.promptId].version : '默认'
          return (
            <button
              key={stage.id}
              onClick={() => stage.promptId && onSelectPrompt(stage.promptId)}
              className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-left transition hover:border-violet-500/40"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-200">{i + 1}. {stage.name}</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{stage.kind}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500">{stage.description}</div>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                <span className="rounded bg-slate-900 px-1.5 py-0.5">{def?.id ?? '无提示词'}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5">{version}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5">{model || '未选择模型'}</span>
                <span className="rounded bg-slate-900 px-1.5 py-0.5">role: {stage.role}</span>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )
}

function PromptPanel({ focusId }: { focusId: string | null }) {
  const [overrides, setOverrides] = useState<Record<string, PromptOverride>>({})
  const [selected, setSelected] = useState(focusId ?? PROMPT_DEFS[0]?.id ?? '')
  const [draft, setDraft] = useState('')
  const [gmRules, setGmRules] = useState('')
  const [msg, setMsg] = useState('')

  const def = PROMPT_DEFS.find((p) => p.id === selected) ?? PROMPT_DEFS[0]

  async function loadOverrides() {
    try {
      const d = (await (await fetch('/api/prompts')).json()) as { overrides?: Record<string, PromptOverride> }
      setOverrides(d.overrides ?? {})
    } catch {
      setOverrides({})
    }
  }

  useEffect(() => {
    void loadOverrides()
    void fetch('/api/config/system-prompt').then((r) => (r.ok ? r.text() : '')).then(setGmRules).catch(() => {})
  }, [])

  useEffect(() => {
    if (!def) return
    setDraft(overrides[def.id]?.text ?? (def.id === 'gm-rules' ? gmRules : def.defaultText))
    setMsg('')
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
            <div className="truncate font-medium">{p.name}</div>
            <div className="truncate text-[10px] text-slate-600">{p.stage} · {p.id}</div>
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        {def && (
          <>
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-semibold text-slate-200">{def.name}</div>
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

function ModelRoutingPanel({ onOpenApi }: { onOpenApi: () => void }) {
  const [profiles] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [routing, setRouting] = useState(() => loadLlmRouting())
  const options = useMemo(() => choiceOptions(profiles), [profiles])
  const roles = useMemo(() => [...new Set(PIPELINE_STAGES.map((s) => s.role))], [])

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
                  <span className="w-20 shrink-0 text-xs text-slate-400">{role}</span>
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
                  <span className="w-28 shrink-0 text-xs text-slate-400">{stage.name}</span>
                  <select
                    value={choice ? choice.profileId + '|' + choice.model : ''}
                    onChange={(e) => updateStage(stage.id, e.target.value)}
                    className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-300 outline-none"
                  >
                    <option value="">继承角色({stageRole(stage.id)})</option>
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

function TracePanel() {
  const [entries, setEntries] = useState<TraceEntry[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [filter, setFilter] = useState('')
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const d = (await (await fetch('/api/trace')).json()) as TraceEntry[]
      setEntries(Array.isArray(d) ? d.reverse() : [])
    } catch {
      setEntries([])
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, [])

  const visible = entries.filter((e) => !filter || (e.stage ?? '').includes(filter) || (e.promptId ?? '').includes(filter))
  const current = selected !== null ? visible[selected] : null

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <SectionTitle title="运行记录" desc="每次 LLM 调用的阶段、提示词、模型、耗时和完整请求/响应。" />
        <button onClick={() => void load()} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">
          {loading ? '加载中…' : '刷新'}
        </button>
      </div>
      <div className="mb-2 flex gap-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="筛选阶段 / promptId"
          className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
        <div className="max-h-[52vh] space-y-1 overflow-y-auto pr-1">
          {visible.length === 0 && <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">还没有调用记录</div>}
          {visible.map((e, i) => (
            <button
              key={i}
              onClick={() => setSelected(i)}
              className={
                'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' +
                (selected === i ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-300">{e.stage || 'unknown'}</span>
                <span className="shrink-0 text-[10px] text-slate-600">{e.durationMs ? Math.round(e.durationMs) + 'ms' : ''}</span>
              </div>
              <div className="truncate text-[10px] text-slate-500">{e.promptId || '无 promptId'}{e.promptVersion ? ' v' + e.promptVersion : ''} · {e.model || '?'}</div>
              <div className="truncate text-[10px] text-slate-600">{e.ts?.slice(11, 19)}</div>
            </button>
          ))}
        </div>
        <div className="min-h-[300px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          {current ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-300">
              {JSON.stringify(current, null, 2)}
            </pre>
          ) : (
            <div className="text-xs text-slate-500">选择左侧一条记录查看完整请求/响应。</div>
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
