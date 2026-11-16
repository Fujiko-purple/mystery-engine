/**
 * 设置 / 治理中心:
 * - 左侧导航:概览 / 操作手册 / 治理 Agent / 流程 / 提示词 / 模型路由 / 运行记录 / 数据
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
import { PROMPT_DEFS as V4_PROMPT_DEFS } from '../v4/prompts'
import {
  listV4PromptVersions,
  loadV4PromptOverrides,
  resetV4PromptOverride,
  setV4PromptOverride,
  type V4PromptOverride,
  type V4PromptVersion,
} from '../v4/prompts/overrides'
import { ApiSettingsPanel } from './ApiSettings'
import { AppearancePanel } from './AppearanceModal'
import { ArchivePanel } from './ArchiveModal'
import { CaseTimelinePanel } from './CaseTimelineModal'
import { Icon, type IconName } from './Icon'
import { ModalFrame } from './ModalFrame'
import { PipelinePanel } from './PipelinePanel'
import { OperatorAgentPanel } from './OperatorAgentPanel'
import { ToolSchemaPanel } from './ToolSchemaPanel'
import { GuidePanel } from './GuidePanel'
import { buildRuns, createRunExport, runExportFilename, searchRuns, type RunSummary, type TraceCall, type TraceFlowEvent, type TraceTurn } from '../governance/trace'

export type TabId = 'overview' | 'guide' | 'agent' | 'pipeline' | 'prompts' | 'v4-prompts' | 'schemas' | 'models' | 'trace' | 'data' | 'providers' | 'appearance' | 'archive' | 'versions'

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
  difficulty_select: '选择难度',
  branch: '分支',
  scene_switch: '切换场景',
  truth_generate: '真相生成',
  truth_confirm: '真相确认',
  truth_review: '真相审查',
  truth_revise: '真相修正',
  opening: '开场正文',
  turn: '行动回合',
  reasoning: '推理复盘',
  judge_claim: '最终指控判定',
  clue_graph: '线索关系图',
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

export interface SettingsGameSummary {
  caseName?: string
  sceneName?: string
  phase?: string
  turnCount?: number
  risk?: number
  maxRisk?: number
  evidenceCount?: number
}

export function SettingsModal({ open, onClose, initialTab, gameSummary }: { open: boolean; onClose: () => void; initialTab?: TabId; gameSummary?: SettingsGameSummary }) {
  const [tab, setTab] = useState<TabId>(initialTab ?? 'overview')
  useEffect(() => { if (open) setTab(initialTab ?? 'overview') }, [open, initialTab])

  const tabs: Array<{ id: TabId; label: string; icon: IconName; group: string }> = [
    { id: 'overview', label: '概览', icon: 'gamepad', group: '游戏' },
    { id: 'archive', label: '档案库', icon: 'book', group: '游戏' },
    { id: 'versions', label: '案件版本', icon: 'network', group: '游戏' },
    { id: 'appearance', label: '外观', icon: 'picture', group: '游戏' },
    { id: 'guide', label: '操作手册', icon: 'book', group: '治理' },
    { id: 'agent', label: '治理 Agent', icon: 'shield', group: '治理' },
    { id: 'pipeline', label: '流程', icon: 'network', group: '治理' },
    { id: 'prompts', label: '提示词', icon: 'note', group: '治理' },
    { id: 'v4-prompts', label: 'V4 提示词', icon: 'note', group: '治理' },
    { id: 'schemas', label: '输出 Schema', icon: 'shield', group: '治理' },
    { id: 'models', label: '模型路由', icon: 'brain', group: '治理' },
    { id: 'trace', label: '运行记录', icon: 'scroll', group: '治理' },
    { id: 'data', label: '数据', icon: 'book', group: '治理' },
    { id: 'providers', label: '提供商 / 模型目录', icon: 'key', group: '接入' },
  ]
  const groups = ['游戏', '治理', '接入']

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      zClass="z-[55]"
      cardClass="h-[90vh] w-[min(1420px,96vw)] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/80 backdrop-blur-md"
    >
      <div className="flex h-full min-h-0">
        <aside className="hidden w-48 shrink-0 flex-col border-r border-slate-800 bg-slate-950/40 p-3 lg:flex">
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
            {groups.map((group) => (
              <div key={group}>
                <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold tracking-[0.18em] text-slate-600">{group}</div>
                {tabs.filter((t) => t.group === group).map((t) => (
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
              </div>
            ))}
          </nav>

        </aside>

        <section className="h-full min-w-0 flex-1 overflow-y-auto p-5">
          <div className="mb-3 flex items-center gap-2 lg:hidden">
            <span className="text-xs text-slate-500">设置</span>
            <select
              value={tab}
              onChange={(e) => setTab(e.target.value as TabId)}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
            >
              {groups.map((group) => (
                <optgroup key={group} label={group}>
                  {tabs.filter((item) => item.group === group).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </optgroup>
              ))}
            </select>
            <button onClick={onClose} className="rounded border border-slate-700 px-2 py-1.5 text-xs text-slate-400">关闭</button>
          </div>
          {tab === 'overview' && <OverviewPanel onOpenTrace={() => setTab('trace')} gameSummary={gameSummary} />}
          {tab === 'guide' && <GuidePanel />}
          {tab === 'agent' && <OperatorAgentPanel />}
          {tab === 'pipeline' && <PipelinePanel />}
          {tab === 'prompts' && <PromptPanel focusId={null} />}
          {tab === 'v4-prompts' && <V4PromptPanel />}
          {tab === 'schemas' && <ToolSchemaPanel />}
          {tab === 'models' && <ModelRoutingPanel onOpenApi={() => setTab('providers')} />}
          {tab === 'trace' && <TracePanel />}
          {tab === 'data' && <DataPanel />}
          {tab === 'providers' && <ApiSettingsPanel />}
          {tab === 'appearance' && <AppearancePanel />}
          {tab === 'archive' && <ArchivePanel />}
          {tab === 'versions' && <CaseTimelinePanel />}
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

function OverviewPanel({ onOpenTrace, gameSummary }: { onOpenTrace: () => void; gameSummary?: SettingsGameSummary }) {
  const state = {
    caseName: gameSummary?.caseName ?? '',
    sceneName: gameSummary?.sceneName ?? '',
    phase: gameSummary?.phase ?? 'lobby',
    turnCount: gameSummary?.turnCount ?? 0,
    risk: gameSummary?.risk ?? 0,
    maxRisk: gameSummary?.maxRisk ?? 3,
    evidenceCount: gameSummary?.evidenceCount ?? 0,
  }
  const [prompts, setPrompts] = useState<Record<string, PromptOverride>>({})
  const [schemaCount, setSchemaCount] = useState<number | null>(null)
  const [traceCount, setTraceCount] = useState<number | null>(null)
  const profiles = loadLlmProfiles()
  const active = getLlmConfig()

  useEffect(() => {
    void fetch('/api/prompts').then((r) => r.json()).then((d: { overrides?: Record<string, PromptOverride> }) => setPrompts(d.overrides ?? {})).catch(() => {})
    void fetch('/api/tool-schemas').then((r) => r.json()).then((d: { overrides?: Record<string, unknown> }) => setSchemaCount(Object.keys(d.overrides ?? {}).length)).catch(() => setSchemaCount(0))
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
            {state.phase} · 回合 {state.turnCount} · 警戒 {state.risk}/{state.maxRisk} · 证据 {state.evidenceCount}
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
          <div className="text-xs text-slate-500">V2 提示词覆盖</div>
          <div className="mt-1 text-lg font-semibold text-slate-200">{Object.keys(prompts).length} / {PROMPT_DEFS.length}</div>
          <div className="mt-2 text-xs text-slate-500">V4 默认 11 份在 src/v4/prompts（只读）；输出 Schema 覆盖 {schemaCount ?? '—'} 个</div>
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

interface PromptVersion {
  ts: string
  id: string
  version: number
  text: string
}

/** ISO(UTC) → 本地 MM-DD HH:mm;版本历史必须显示用户本地时间 */
function formatLocalTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n: number) => String(n).padStart(2, '0')
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes())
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
                      v{v.version} · {formatLocalTime(v.ts)}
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

/**
 * V4 提示词治理页：localStorage 覆盖 + 版本回退。
 * 与 V2「提示词」页完全独立，后者继续走 /api/prompts 文件覆盖。
 */
function V4PromptPanel() {
  const [overrides, setOverrides] = useState<Record<string, V4PromptOverride>>({})
  const [selected, setSelected] = useState(V4_PROMPT_DEFS[0]?.id ?? '')
  const [draft, setDraft] = useState(V4_PROMPT_DEFS[0]?.defaultText ?? '')
  const [msg, setMsg] = useState('')
  const [versions, setVersions] = useState<V4PromptVersion[]>([])
  const [compare, setCompare] = useState<V4PromptVersion | null>(null)

  const def = V4_PROMPT_DEFS.find((p) => p.id === selected) ?? V4_PROMPT_DEFS[0]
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
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  function reset() {
    try {
      resetV4PromptOverride(def.id)
      reload(def.id)
      setDraft(def.defaultText)
      setCompare(null)
      setMsg('✓ 已恢复默认；下一次 LLM 调用生效')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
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
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  return (
    <div className="flex h-full min-h-0 gap-4">
      <div className="w-56 shrink-0 space-y-1 overflow-y-auto pr-1">
        {V4_PROMPT_DEFS.map((prompt) => {
          const override = overrides[prompt.id]
          return (
            <button
              key={prompt.id}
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
                  <div className="truncate text-[10px] text-slate-600">
                    {V4_PROMPT_STAGE_LABELS[prompt.stage] ?? prompt.stage} · {prompt.id}
                  </div>
                </div>
                {override && (
                  <span className="shrink-0 rounded bg-violet-500/15 px-1 py-0.5 text-[9px] text-violet-300">v{override.version}</span>
                )}
              </div>
            </button>
          )
        })}
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
              <Icon name="note" size={14} className="text-violet-300" />
              {def.title}
            </div>
            <div className="mt-0.5 text-xs text-slate-500">{def.description}</div>
          </div>
          <span className={'shrink-0 rounded px-1.5 py-0.5 text-[10px] ' + (current ? 'bg-violet-500/15 text-violet-200' : 'bg-slate-800 text-slate-400')}>
            {current ? '覆盖 v' + current.version : '默认'}
          </span>
        </div>

        {def.variables.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5 text-[10px] text-slate-500">
            变量：
            {def.variables.map((variable) => (
              <code key={variable} className="rounded bg-slate-950 px-1 py-0.5">{variable}</code>
            ))}
          </div>
        )}

        <details className="mb-2 rounded-lg border border-slate-800 bg-slate-950/50">
          <summary className="cursor-pointer px-2.5 py-1.5 text-[11px] text-slate-400">查看默认文本（只读）</summary>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap border-t border-slate-800/80 p-2.5 font-mono text-[10px] leading-relaxed text-slate-400">{def.defaultText}</pre>
        </details>

        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          className="min-h-[280px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-300 outline-none focus:border-violet-500"
        />

        {versions.length > 0 && (
          <div className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="mb-1 flex items-center justify-between text-[10px] text-slate-500">
              <span>版本历史（最多保留 50 条；点击版本对比当前草稿）</span>
              {compare && <button onClick={() => setCompare(null)} className="text-violet-300">关闭对比</button>}
            </div>
            <div className="space-y-1">
              {versions.map((version) => (
                <div key={version.version + version.updatedAt} className="flex items-center gap-1.5">
                  <button
                    onClick={() => setCompare(version)}
                    className={'min-w-0 flex-1 rounded px-1.5 py-0.5 text-left text-[10px] ' + (compare?.version === version.version ? 'bg-violet-500/20 text-violet-200' : 'bg-slate-800 text-slate-400 hover:text-slate-200')}
                  >
                    v{version.version} · {formatLocalTime(version.updatedAt)}
                  </button>
                  <button
                    onClick={() => rollback(version)}
                    className="shrink-0 rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-violet-200"
                  >
                    回退
                  </button>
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
          <button onClick={save} className="rounded-lg bg-violet-600 px-3 py-2 text-sm font-semibold text-white hover:bg-violet-500">
            保存覆盖
          </button>
          <button onClick={reset} className="rounded-lg border border-slate-700 px-3 py-2 text-sm text-slate-400 hover:text-slate-200">
            恢复默认
          </button>
          <span className={'text-xs ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</span>
        </div>
        <p className="mt-1 text-[10px] text-slate-600">覆盖仅保存在浏览器 localStorage（mystery-v4-prompt-overrides-v1），不修改默认提示词文件。</p>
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

type TraceMode = 'runs' | 'calls' | 'turns'

function traceMatch(haystack: string, query: string): boolean {
  return !query || haystack.toLowerCase().includes(query.trim().toLowerCase())
}

function traceValue(value: unknown): string {
  if (value === undefined) return 'undefined'
  try {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

function downloadJson(filename: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

function runStatusMeta(status: RunSummary['status']): { label: string; className: string } {
  switch (status) {
    case 'win': return { label: '✓ 破案成功', className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' }
    case 'lose': return { label: '✗ 指认失败', className: 'border-red-500/40 bg-red-500/10 text-red-300' }
    case 'social-fail': return { label: '⚠ 社交失败', className: 'border-amber-500/40 bg-amber-500/10 text-amber-300' }
    case 'playing': return { label: '⏳ 进行中', className: 'border-violet-500/40 bg-violet-500/10 text-violet-300' }
    default: return { label: '⚪ 试跑未完', className: 'border-slate-700 bg-slate-950/60 text-slate-500' }
  }
}

function RunStatusBadge({ status }: { status: RunSummary['status'] }) {
  const meta = runStatusMeta(status)
  return <span className={'shrink-0 rounded border px-1.5 py-0.5 text-[9px] ' + meta.className}>{meta.label}</span>
}

function fmtDuration(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '—'
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : Math.round(ms) + 'ms'
}

function humanDiffValue(path: string, value: unknown): string | null {
  if (value === undefined) return null
  const asText = (v: unknown) => typeof v === 'string' ? v : v == null ? '' : ''
  if (path.endsWith('.text') && path.includes('clues[')) {
    const item = value as { category?: string; text?: string }
    return '线索' + (item.category ? '[' + item.category + ']' : '') + '：' + String(item.text ?? '')
  }
  if (path.endsWith('.text') && path.includes('suspicions[')) return '疑点：' + asText(value)
  if (path.endsWith('.text') && path.includes('options[')) return '选项：' + asText(value)
  if (path.endsWith('.name') && path.includes('options[')) return '选项名：' + asText(value)
  if (path === 'ap') return '行动点：' + String(value ?? '')
  if (path === 'maxAp') return '行动点上限：' + String(value ?? '')
  if (path === 'sceneName') return '场景：' + asText(value)
  if (path === 'sceneDesc') return '场景描述：' + asText(value)
  if (path === 'lastText') return '正文：' + asText(value).slice(0, 120) + (asText(value).length > 120 ? '…' : '')
  if (path === 'lastAction') return '行动：' + asText(value)
  if (path === 'turnCount') return '回合数：' + String(value ?? '')
  if (path === 'phase') return '阶段：' + String(value ?? '')
  if (path.startsWith('clues[') && value && typeof value === 'object') {
    const item = value as { category?: string; text?: string }
    return '线索' + (item.category ? '[' + item.category + ']' : '') + '：' + String(item.text ?? '')
  }
  if (path.startsWith('suspicions[') && value && typeof value === 'object') {
    const item = value as { text?: string }
    return '疑点：' + String(item.text ?? '')
  }
  if (path.startsWith('options[') && value && typeof value === 'object') {
    const item = value as { text?: string; cost?: number }
    return '选项：' + String(item.text ?? '') + (item.cost != null ? '（cost ' + item.cost + '）' : '')
  }
  return null
}

function asCallMessages(value: unknown): Array<{ role: string; content: string; toolCalls: Array<{ name: string; args: string }> }> {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    const raw = item as { role?: unknown; content?: unknown; tool_calls?: unknown }
    const toolCalls = Array.isArray(raw?.tool_calls)
      ? raw.tool_calls.map((tc) => {
          const call = tc as { function?: { name?: unknown; arguments?: unknown } }
          return { name: String(call?.function?.name ?? 'unknown'), args: String(call?.function?.arguments ?? '') }
        })
      : []
    return { role: String(raw?.role ?? '?'), content: String(raw?.content ?? ''), toolCalls }
  })
}

function CallDetail({ call }: { call: TraceCall }) {
  const messages = asCallMessages(call.request?.messages)
  const systems = messages.filter((m) => m.role === 'system')
  const users = messages.filter((m) => m.role === 'user')
  const toolMessages = messages.filter((m) => m.role === 'tool')
  const lastUser = users[users.length - 1]
  const responseTools = Array.isArray(call.response?.toolCalls)
    ? (call.response?.toolCalls as Array<Record<string, unknown>>)
    : []
  return (
    <div className="space-y-2 border-t border-slate-800 p-2">
      {lastUser && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
          <div className="mb-1 text-[9px] font-semibold text-slate-500">本轮玩家输入</div>
          <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-300">{lastUser.content}</div>
        </div>
      )}
      {systems.length > 0 && (
        <details className="rounded-lg border border-slate-800 bg-slate-950/40">
          <summary className="cursor-pointer px-2 py-1 text-[10px] text-slate-500">System / 规则（{systems.length} 条，默认折叠）</summary>
          <div className="space-y-1 p-2">
            {systems.map((message, i) => <pre key={i} className="max-h-56 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-400">{message.content}</pre>)}
          </div>
        </details>
      )}
      {users.length > 1 && (
        <details className="rounded-lg border border-slate-800 bg-slate-950/40">
          <summary className="cursor-pointer px-2 py-1 text-[10px] text-slate-500">历史输入（{users.length - 1} 条）</summary>
          <div className="space-y-1 p-2">
            {users.slice(0, -1).map((message, i) => <pre key={i} className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-400">{message.content}</pre>)}
          </div>
        </details>
      )}
      {(call.response?.content || call.response?.reasoning) && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
          <div className="mb-1 text-[9px] font-semibold text-slate-500">AI 返回</div>
          {call.response.reasoning && <details className="mb-1"><summary className="cursor-pointer text-[10px] text-slate-500">思维链</summary><pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-400">{call.response.reasoning}</pre></details>}
          {call.response.content && <div className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-300">{call.response.content}</div>}
        </div>
      )}
      {responseTools.length > 0 && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
          <div className="mb-1 text-[9px] font-semibold text-slate-500">工具调用（{responseTools.length}）</div>
          <div className="space-y-1">
            {responseTools.map((tool, i) => (
              <details key={i} className="rounded border border-slate-800 bg-slate-900/40">
                <summary className="cursor-pointer px-2 py-1 text-[10px] text-slate-300">{String(tool.name ?? 'unknown')}</summary>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap border-t border-slate-800 p-2 font-mono text-[10px] leading-relaxed text-slate-400">{JSON.stringify(tool.args ?? tool, null, 2)}</pre>
              </details>
            ))}
          </div>
        </div>
      )}
      {toolMessages.length > 0 && (
        <details className="rounded-lg border border-slate-800 bg-slate-950/40">
          <summary className="cursor-pointer px-2 py-1 text-[10px] text-slate-500">工具返回（{toolMessages.length} 条）</summary>
          <div className="space-y-1 p-2">
            {toolMessages.map((message, i) => <pre key={i} className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-slate-400">{message.content}</pre>)}
          </div>
        </details>
      )}
      <details className="rounded-lg border border-slate-800 bg-slate-950/40">
        <summary className="cursor-pointer px-2 py-1 text-[10px] text-slate-600">原始 JSON（调试用）</summary>
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words border-t border-slate-800 p-2 font-mono text-[10px] leading-relaxed text-slate-400">{JSON.stringify(call, null, 2)}</pre>
      </details>
    </div>
  )
}

function RunDetail({ run, onExport }: { run: RunSummary; onExport: () => void }) {
  const [stageFilter, setStageFilter] = useState<string | null>(null)
  const actionTurns = run.turns.filter((turn) => Number(turn.turn) > 0)
  const callsOf = (turn: TraceTurn | undefined) => {
    if (!turn) return []
    return turn.turnId
      ? run.calls.filter((call) => call.turnId === turn.turnId)
      : run.calls.filter((call) => call.turn === turn.turn)
  }
  const turnDuration = (turn: TraceTurn | undefined) => callsOf(turn).reduce((sum, call) => sum + (Number(call.durationMs) || 0), 0)
  const failedCalls = run.calls.filter((call) => call.ok === false).length
  const visibleCalls = stageFilter ? run.calls.filter((call) => call.stage === stageFilter) : run.calls
  const stageStats = (stage: string) => {
    const calls = run.calls.filter((call) => call.stage === stage)
    const events = run.events.filter((event) => event.stage === stage)
    return {
      calls: calls.length,
      events: events.length,
      count: stage === 'turn' ? actionTurns.length : calls.length || events.length,
      duration: calls.reduce((sum, call) => sum + (Number(call.durationMs) || 0), 0),
    }
  }
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-200">{run.caseName || '未命名案件'}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">{run.runId}</span>
              <RunStatusBadge status={run.status} />
              <button
                onClick={() => void navigator.clipboard?.writeText(run.runId)}
                className="rounded border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-500 hover:text-slate-300"
                title="复制 Run ID"
              >复制</button>
            </div>
            <div className="mt-1 text-[10px] text-slate-500">
              {run.sceneName || '—'} · {run.difficulty || '—'} · {run.startTs ? run.startTs.slice(0, 19).replace('T', ' ') : '—'}
            </div>
          </div>
          <button onClick={onExport} className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">
            <Icon name="download" size={12} />导出 Run
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
          {[
            ['回合', String(actionTurns.length)],
            ['调用', String(run.calls.length)],
            ['失败调用', String(failedCalls)],
            ['模型', run.models.join(' / ') || '—'],
            ['阶段', run.stages.map(stageLabel).join(' / ') || '—'],
            ['总耗时', fmtDuration(run.totalDurationMs)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-900/70 px-2 py-1.5">
              <div className="text-[9px] text-slate-600">{k}</div>
              <div className="truncate text-[11px] text-slate-300" title={v}>{v}</div>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/40 px-2 py-2">
          <span className="mr-1 text-[9px] font-semibold tracking-wider text-slate-600">流程链路</span>
          <button onClick={() => setStageFilter(null)} className={'rounded border px-1.5 py-0.5 text-[9px] ' + (stageFilter === null ? 'border-violet-500/50 bg-violet-500/10 text-violet-200' : 'border-slate-700 bg-slate-950/60 text-slate-500')}>全部</button>
          {(['scene_select', 'difficulty_select', 'scene_generate', 'truth_generate', 'truth_confirm', 'truth_review', 'truth_revise', 'opening', 'turn', 'reasoning', 'accuse', 'archive'] as const).map((stage) => {
            const stats = stageStats(stage)
            const archiveEvent = stage === 'archive' ? run.events.find((event) => event.stage === 'archive') : undefined
            const archived = stage === 'archive'
              ? archiveEvent
                ? archiveEvent.status === 'ok'
                : run.turns.some((turn) => !!turn.ending) || run.calls.some((call) => call.stage === 'accuse')
              : false
            const archiveFailed = stage === 'archive' && archiveEvent?.status === 'failed'
            const present = stage === 'archive' ? archived || archiveFailed : stats.count > 0
            const filterable = stats.calls > 0
            return (
              <button
                key={stage}
                onClick={() => setStageFilter(filterable ? (stageFilter === stage ? null : stage) : null)}
                disabled={!present || !filterable}
                className={'rounded border px-1.5 py-0.5 text-[9px] ' + (archiveFailed ? 'border-red-500/40 bg-red-500/10 text-red-300' : stageFilter === stage ? 'border-violet-500/60 bg-violet-500/15 text-violet-200' : present ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:border-emerald-400/60' : 'border-slate-700 bg-slate-950/60 text-slate-600')}
                title={stage === 'truth_confirm' ? '可选 HumanGate，默认停用' : filterable ? stats.calls + ' 次调用' : stats.events ? stats.events + ' 条 flow 事件' : '无记录'}
              >
                {stageLabel(stage)}{archiveFailed ? ' ✕' : stats.count ? ' (' + stats.count + (stats.duration ? ' · ' + fmtDuration(stats.duration) : '') + ')' : present ? ' ✓' : ' —'}
              </button>
            )
          })}
          {run.events.length > 0 && (
            <details className="ml-auto rounded border border-slate-800 bg-slate-950/50">
              <summary className="cursor-pointer px-1.5 py-0.5 text-[9px] text-slate-500">flow 事件（{run.events.length}）</summary>
              <div className="max-h-44 min-w-[260px] space-y-0.5 overflow-auto border-t border-slate-800 p-1.5">
                {run.events.map((event, i) => (
                  <div key={(event.ts ?? '') + i} className="flex items-center gap-1.5 font-mono text-[9px] text-slate-500">
                    <span className="w-14 shrink-0 text-slate-600">{event.ts ? event.ts.slice(11, 19) : '—'}</span>
                    <span className="w-24 shrink-0 truncate text-slate-400">{stageLabel(event.stage)}</span>
                    <span className={'shrink-0 ' + (event.status === 'ok' || event.status === 'done' || event.status === 'selected' ? 'text-emerald-400' : event.status === 'failed' ? 'text-red-400' : 'text-amber-300')}>{event.status}</span>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-slate-400">回合时间线</div>
            <div className="mt-0.5 text-[10px] text-slate-600">一行一个回合；展开可看完整 state diff、stateBefore/After 与当回合调用。</div>
          </div>
          <span className="text-[10px] text-slate-600">{actionTurns.length} 回合 · {run.calls.length} 调用</span>
        </div>
        {run.turns.length === 0 ? (
          <div className="text-[11px] text-slate-600">本 Run 没有回合记录。</div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-800">
            <div className="hidden grid-cols-[58px_minmax(0,1.6fr)_70px_70px_76px_62px_70px] gap-2 border-b border-slate-800 bg-slate-900/70 px-2 py-1.5 text-[9px] text-slate-600 sm:grid">
              <span>回合</span><span>行动</span><span>AP</span><span>线索</span><span>工具</span><span>调用</span><span>耗时</span>
            </div>
            {run.turns.map((turn, i) => {
              const calls = callsOf(turn)
              return (
                <details key={(turn.ts ?? '') + i} className="group border-b border-slate-800/80 last:border-0">
                  <summary className="grid cursor-pointer list-none grid-cols-[58px_minmax(0,1fr)_70px_70px] gap-2 px-2 py-2 text-[11px] text-slate-300 sm:grid-cols-[58px_minmax(0,1.6fr)_70px_70px_76px_62px_70px]">
                    <span className="font-mono text-slate-400">#{turn.turn ?? '—'}</span>
                    <span className="truncate" title={turn.action || ''}>{turn.action || '无行动'}</span>
                    <span className="text-slate-500">AP {turn.apBefore}→{turn.apAfter}</span>
                    <span className="text-slate-500">线索 {turn.cluesBefore}→{turn.cluesAfter}</span>
                    <span className="hidden truncate text-slate-500 sm:block" title={(turn.tools ?? []).join(', ')}>{(turn.tools ?? []).join(', ') || '—'}</span>
                    <span className="hidden text-slate-500 sm:block">{calls.length}</span>
                    <span className="hidden text-slate-500 sm:block">{fmtDuration(turnDuration(turn))}</span>
                  </summary>
                  <div className="border-t border-slate-800 px-3 py-2">
                    <div className="mb-2 flex flex-wrap gap-3 text-[10px] text-slate-500">
                      <span>阶段 {turn.phase || '—'}</span>
                      <span>疑点 {turn.suspicionsBefore}→{turn.suspicionsAfter}</span>
                      <span>变化 {turn.stateDiff?.length ?? 0} 项</span>
                      <span>证据 {(turn.evidenceDiscovered ?? []).join(', ') || '—'}</span>
                    </div>
                    {(turn.stateDiff?.length ?? 0) > 0 ? (
                      <div className="max-h-72 overflow-auto rounded border border-slate-800 bg-slate-950/70">
                        {turn.stateDiff?.map((d, j) => (
                          <div key={d.path + j} className="grid grid-cols-[minmax(120px,0.8fr)_1fr] gap-2 border-b border-slate-900 px-2 py-1 font-mono text-[10px] last:border-0">
                            <span className={d.kind === 'added' ? 'text-emerald-400' : d.kind === 'removed' ? 'text-red-400' : 'text-amber-300'}>
                              {d.kind === 'added' ? '+' : d.kind === 'removed' ? '-' : '~'} {d.path}
                            </span>
                            <span className="break-all text-slate-400">
                              {d.kind !== 'added' && <span className="text-red-300">{humanDiffValue(d.path, d.before) ?? traceValue(d.before)}</span>}
                              {d.kind === 'changed' && <span className="px-1 text-slate-600">→</span>}
                              {d.kind !== 'removed' && <span className="text-emerald-300">{humanDiffValue(d.path, d.after) ?? traceValue(d.after)}</span>}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : <div className="text-[10px] text-slate-600">无状态变化。</div>}
                    <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                      <details>
                        <summary className="cursor-pointer text-[10px] text-slate-500">完整 stateBefore</summary>
                        <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-slate-950 p-2 text-[10px] text-slate-400">{JSON.stringify(turn.stateBefore ?? null, null, 2)}</pre>
                      </details>
                      <details>
                        <summary className="cursor-pointer text-[10px] text-slate-500">完整 stateAfter</summary>
                        <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-slate-950 p-2 text-[10px] text-slate-400">{JSON.stringify(turn.stateAfter ?? null, null, 2)}</pre>
                      </details>
                    </div>
                    <div className="mt-2">
                      <div className="mb-1 text-[10px] font-semibold text-slate-500">本回合调用（{calls.length}）</div>
                      <div className="space-y-1">
                        {calls.length ? calls.map((call, ci) => (
                          <details key={(call.ts ?? '') + ci} className="rounded border border-slate-800 bg-slate-900/40">
                            <summary className="cursor-pointer list-none px-2 py-1 text-[10px] text-slate-300">
                              <span className={call.ok === false ? 'text-red-400' : 'text-emerald-400'}>{call.ok === false ? '✕' : '✓'}</span>
                              <span className="ml-1.5">{stageLabel(call.stage)}</span>
                              <span className="ml-2 text-slate-500">{call.promptId || '—'}{call.promptVersion ? ' v' + call.promptVersion : ''}</span>
                              <span className="ml-2 text-slate-600">{call.model || '—'} · {fmtDuration(call.durationMs)}</span>
                            </summary>
                            <CallDetail call={call} />
                          </details>
                        )) : <div className="text-[10px] text-slate-600">无调用记录。</div>}
                      </div>
                    </div>
                  </div>
                </details>
              )
            })}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-400">全部 LLM 调用（{visibleCalls.length}{stageFilter ? ' / ' + run.calls.length : ''}）</div>
          <span className="text-[10px] text-slate-600">{stageFilter ? '已筛选阶段：' + stageLabel(stageFilter) : '按时间顺序 · 点击展开请求/响应'}</span>
        </div>
        <div className="space-y-1.5">
          {visibleCalls.map((call, i) => (
            <details key={(call.ts ?? '') + i} className="rounded-lg border border-slate-800 bg-slate-900/40">
              <summary className="cursor-pointer list-none px-2 py-1.5 text-[11px] text-slate-300">
                <span className={call.ok === false ? 'text-red-400' : 'text-emerald-400'}>{call.ok === false ? '✕' : '✓'}</span>
                <span className="ml-1.5 font-medium">{stageLabel(call.stage)}</span>
                <span className="ml-2 text-slate-500">{call.turn != null ? '回合 ' + call.turn : '未标回合'}{call.promptId ? ' · ' + call.promptId + (call.promptVersion ? ' v' + call.promptVersion : '') : ''}</span>
                <span className="ml-2 text-slate-600">{call.model || '—'} · {fmtDuration(call.durationMs)}</span>
              </summary>
              <CallDetail call={call} />
            </details>
          ))}
          {run.calls.length === 0 && <div className="text-[11px] text-slate-600">本 Run 没有调用记录。</div>}
        </div>
      </div>
    </div>
  )
}

function TracePanel() {
  const [mode, setMode] = useState<TraceMode>('runs')
  const [calls, setCalls] = useState<TraceCall[]>([])
  const [turns, setTurns] = useState<TraceTurn[]>([])
  const [flow, setFlow] = useState<TraceFlowEvent[]>([])
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)
  const [filter, setFilter] = useState('')
  const [caseFilter, setCaseFilter] = useState('')
  const [hideShortRuns, setHideShortRuns] = useState(true)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    try {
      const [callData, turnData, flowData] = await Promise.all([
        fetch('/api/trace').then((r) => r.json()).catch(() => []),
        fetch('/api/turns').then((r) => r.json()).catch(() => []),
        fetch('/api/flow').then((r) => r.json()).catch(() => []),
      ])
      setCalls(Array.isArray(callData) ? (callData as TraceCall[]) : [])
      setTurns(Array.isArray(turnData) ? (turnData as TraceTurn[]) : [])
      setFlow(Array.isArray(flowData) ? (flowData as TraceFlowEvent[]) : [])
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => { void load() }, [])

  const allRuns = useMemo(() => buildRuns(calls, turns, flow), [calls, turns, flow])
  const caseNames = useMemo(() => [...new Set(allRuns.map((r) => r.caseName).filter(Boolean))], [allRuns])
  const filteredRuns = useMemo(() => allRuns.filter((r) => !caseFilter || r.caseName === caseFilter), [allRuns, caseFilter])
  const runs = useMemo(() => searchRuns(filteredRuns.filter((r) => !hideShortRuns || r.status !== 'abandoned'), filter), [filteredRuns, filter, hideShortRuns])
  const caseRunIds = useMemo(() => new Set(filteredRuns.map((r) => r.runId)), [filteredRuns])
  const visibleCalls = useMemo(() => {
    return [...calls].reverse().filter((e) => (!caseFilter || caseRunIds.has(e.runId ?? '')) && traceMatch([
      e.runId ?? '', e.stage ?? '', e.promptId ?? '', stageLabel(e.stage), e.model ?? '',
      JSON.stringify(e.response?.content ?? ''), JSON.stringify(e.response?.toolCalls ?? []),
    ].join('\n'), filter))
  }, [calls, filter, caseFilter, caseRunIds])
  const visibleTurns = useMemo(() => {
    return [...turns].reverse().filter((e) => (!caseFilter || e.caseName === caseFilter) && traceMatch([
      e.runId ?? '', e.action ?? '', e.phase ?? '', e.caseName ?? '', e.sceneName ?? '',
      ...(e.tools ?? []), JSON.stringify(e.stateDiff ?? []),
    ].join('\n'), filter))
  }, [turns, filter, caseFilter])

  useEffect(() => {
    setSelected(null)
    if (selectedRunId && !runs.some((r) => r.runId === selectedRunId)) setSelectedRunId(null)
  }, [filter, mode, runs, selectedRunId, caseFilter])

  useEffect(() => {
    if (mode === 'runs' && !selectedRunId && runs.length > 0) setSelectedRunId(runs[0].runId)
  }, [mode, runs, selectedRunId])

  function switchMode(next: TraceMode) {
    setMode(next)
    setSelected(null)
    setFilter('')
  }

  const selectedRun = runs.find((r) => r.runId === selectedRunId) ?? null
  // 调用/回合 tab 以当前选中的 Run 为范围;未选 Run 时才回退到当前案件筛选
  const scopedCalls = selectedRun ? selectedRun.calls : visibleCalls
  const scopedTurns = selectedRun ? selectedRun.turns : visibleTurns
  const selectedCall = selected !== null ? scopedCalls[selected] : undefined
  const selectedTurn = selected !== null ? scopedTurns[selected] : undefined

  async function exportRun(run: RunSummary) {
    try {
      const res = await fetch('/api/runs/export?runId=' + encodeURIComponent(run.runId))
      if (!res.ok) throw new Error(await res.text())
      downloadJson(runExportFilename(run), await res.json())
    } catch {
      // 后端不可用时退回当前已加载的完整内存快照
      downloadJson(runExportFilename(run), createRunExport(run))
    }
  }

  async function exportAllRuns() {
    try {
      const res = await fetch('/api/runs/export')
      if (!res.ok) throw new Error(await res.text())
      downloadJson('mystery-runs-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json', await res.json())
    } catch {
      const payload = { schemaVersion: 1, exportedAt: new Date().toISOString(), runs: runs.map((r) => createRunExport(r).run) }
      downloadJson('mystery-runs-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json', payload)
    }
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <SectionTitle title="运行记录" desc="Run 视图聚合同一局的调用与回合；回合内保存完整 stateBefore/stateAfter 与逐路径 diff。" />
        <div className="flex shrink-0 gap-1.5">
          {mode === 'runs' && (
            <button
              onClick={() => void exportAllRuns()}
              disabled={runs.length === 0}
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 disabled:opacity-40"
            >
              导出全部
            </button>
          )}
          <button onClick={() => void load()} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200">
            {loading ? '加载中…' : '刷新'}
          </button>
        </div>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <select
          value={caseFilter}
          onChange={(e) => { setCaseFilter(e.target.value); setSelectedRunId(null); setSelected(null) }}
          className="max-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300 outline-none"
        >
          <option value="">全部案件</option>
          {caseNames.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2 py-1.5 text-[10px] text-slate-400">
          <input type="checkbox" checked={hideShortRuns} onChange={(e) => setHideShortRuns(e.target.checked)} className="accent-violet-500" />
          只看有效对局 (&gt;1 回合)
        </label>
        <button onClick={() => switchMode('runs')} className={'rounded-lg px-3 py-1.5 text-xs ' + (mode === 'runs' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200')}>Run ({runs.length})</button>
        <button onClick={() => switchMode('calls')} className={'rounded-lg px-3 py-1.5 text-xs ' + (mode === 'calls' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200')}>调用记录 ({scopedCalls.length})</button>
        <button onClick={() => switchMode('turns')} className={'rounded-lg px-3 py-1.5 text-xs ' + (mode === 'turns' ? 'bg-violet-500/20 text-violet-200' : 'text-slate-400 hover:text-slate-200')}>回合记录 ({scopedTurns.length})</button>
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="搜索 Run / 案件 / 阶段 / 模型 / 行动 / state diff"
          className="ml-auto w-72 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
        />
      </div>
      <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
        <div className="max-h-[56vh] space-y-1 overflow-y-auto pr-1">
          {mode === 'runs' && runs.map((run) => (
            <button
              key={run.runId}
              onClick={() => setSelectedRunId(run.runId)}
              className={'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' + (selectedRunId === run.runId ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate font-medium text-slate-300">{run.caseName || '未命名案件'}</span>
                <span className="flex shrink-0 items-center gap-1">
                  <RunStatusBadge status={run.status} />
                  <span className="text-[10px] text-slate-600">{run.turns.length ? run.turns.length + ' 回合' : run.calls.length + ' 调用'}</span>
                </span>
              </div>
              <div className="truncate text-[10px] text-slate-500">{run.runId} · {run.models.join(' / ') || '—'}</div>
              <div className="truncate text-[10px] text-slate-600">{run.startTs?.slice(11, 19) || '—'} · {run.stages.map(stageLabel).join(' / ') || '无阶段'}</div>
            </button>
          ))}
          {mode === 'calls' && scopedCalls.map((e, i) => {
            const prev = scopedCalls[i - 1]
            const groupChanged = !prev || prev.runId !== e.runId || prev.turn !== e.turn
            return (
              <div key={i}>
                {groupChanged && <div className="mb-1 mt-2 px-1 text-[10px] text-slate-600">{e.runId || '当前局'} · 回合 {e.turn ?? '—'}</div>}
                <button
                  onClick={() => setSelected(i)}
                  className={'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' + (selected === i ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')}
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
          {mode === 'turns' && scopedTurns.map((e, i) => (
            <button
              key={i}
              onClick={() => setSelected(i)}
              className={'w-full rounded-lg border px-2 py-1.5 text-left text-xs transition ' + (selected === i ? 'border-violet-500/50 bg-violet-500/10' : 'border-slate-800 bg-slate-950/40 hover:border-slate-600')}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium text-slate-300">回合 {e.turn ?? '—'} · {e.phase || ''}</span>
                <span className="shrink-0 text-[10px] text-slate-600">AP {e.apBefore}→{e.apAfter}</span>
              </div>
              <div className="truncate text-[10px] text-slate-500">{e.action || '无行动'}</div>
              <div className="truncate text-[10px] text-slate-600">线索 {e.cluesBefore}→{e.cluesAfter} · 疑点 {e.suspicionsBefore}→{e.suspicionsAfter} · diff {e.stateDiff?.length ?? 0}</div>
            </button>
          ))}
          {((mode === 'runs' && runs.length === 0) || (mode === 'calls' && scopedCalls.length === 0) || (mode === 'turns' && scopedTurns.length === 0)) && (
            <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">
              {mode === 'runs' ? '还没有 Run 记录' : mode === 'calls' ? '还没有调用记录' : '还没有回合记录'}
            </div>
          )}
        </div>
        <div className="min-h-[320px] overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          {mode === 'runs' && selectedRun ? (
            <RunDetail run={selectedRun} onExport={() => void exportRun(selectedRun)} />
          ) : mode === 'runs' ? (
            <div className="text-xs text-slate-500">选择左侧一个 Run 查看完整调用与状态差异；可导出为 JSON。</div>
          ) : mode === 'calls' && selectedCall ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-slate-300">{JSON.stringify(selectedCall, null, 2)}</pre>
          ) : mode === 'turns' && selectedTurn ? (
            <div>
              <div className="mb-2 text-xs font-semibold text-slate-400">完整状态差异（{selectedTurn.stateDiff?.length ?? 0} 项）</div>
              <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-slate-300">{JSON.stringify(selectedTurn, null, 2)}</pre>
            </div>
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
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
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
          <div className="text-xs text-slate-500">输出 Schema</div>
          <div className="mt-1 text-2xl font-semibold text-slate-200">config/tool-schema-overrides.json</div>
          <div className="mt-1 text-[11px] text-slate-500">版本历史:logs/tool-schema-versions.jsonl</div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
          <div className="text-xs text-slate-500">调用 / 回合记录</div>
          <div className="mt-1 text-2xl font-semibold text-slate-200">logs/trace.jsonl</div>
          <div className="mt-1 text-[11px] text-slate-500">完整请求/响应/耗时；turns.jsonl 含完整 state diff</div>
        </div>
      </div>
    </div>
  )
}
