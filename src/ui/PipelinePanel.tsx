/**
 * 治理中心 · 流程拓扑编辑:
 * - 阶段增删/复制/上下重排/启停;
 * - 每个阶段绑定 prompt/model/温度/maxTokens;
 * - 进入条件(when)与执行后条件分支(branches)可视化编辑;
 * - 拓扑存 localStorage(stage-registry),默认拓扑 = 现有流程。
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { loadLlmProfiles, stageRole, type LlmProfilesState } from '../config'
import { PROMPT_DEFS } from '../governance/prompt-defs'
import {
  CUSTOM_STAGE_ID,
  getStageDef,
  listStageCatalog,
} from '../governance/stage-catalog'
import {
  END_NODE,
  addRuntimePipelineNode,
  canMovePipelineNode,
  duplicatePipelineNode,
  getRuntimeStageRange,
  isNodeRuntimeExecutable,
  loadPipelineTopology,
  movePipelineNodeWithinRuntime,
  removePipelineNode,
  resetPipelineTopology,
  resolvePipelineNodeChoice,
  savePipelineTopology,
  setPipelineNodeEnabled,
  updatePipelineNode,
  validatePipelineTopology,
  type ConditionOperator,
  type PipelineNode,
  type PipelineTopology,
  type StageBranch,
  type StageCondition,
} from '../governance/stage-registry'
import { stageExecutorLabel } from '../governance/stage-executors'
import { Icon, type IconName } from './Icon'

interface PromptOverride {
  text: string
  version: number
  updatedAt?: string
}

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
  truth_confirm: '真相确认',
  truth_review: '真相审查',
  truth_revise: '真相修正',
  opening: '开场正文',
  turn: '行动回合',
  reasoning: '推理复盘',
  accuse: '最终指控',
  archive: '归档',
  custom: '自定义阶段',
  unknown: '未标记',
}

const CONDITION_OPERATORS: Array<{ id: ConditionOperator; label: string }> = [
  { id: 'eq', label: '等于' },
  { id: 'neq', label: '不等于' },
  { id: 'gt', label: '大于' },
  { id: 'gte', label: '大于等于' },
  { id: 'lt', label: '小于' },
  { id: 'lte', label: '小于等于' },
  { id: 'truthy', label: '为真' },
  { id: 'falsy', label: '为假' },
  { id: 'exists', label: '存在' },
]

const CONDITION_VARIABLES = [
  'review.pass',
  'review.advice',
  'stages.truth_generate.status',
  'stages.truth_confirm.status',
  'stages.truth_review.status',
  'stages.truth_revise.status',
  'state.phase',
  'state.turnCount',
  'state.ap',
  'state.difficulty',
  'run.caseName',
]

const NO_VALUE_OPERATORS: ConditionOperator[] = ['truthy', 'falsy', 'exists']

function roleLabel(role: string): string {
  return ROLE_LABELS[role] ?? role
}

function stageLabel(stage: string | undefined): string {
  return stage ? STAGE_LABELS[stage] ?? stage : '未标记'
}

function choiceOptions(profiles: LlmProfilesState) {
  return profiles.profiles.flatMap((p) =>
    p.models.map((m) => ({ value: p.id + '|' + m.id, label: (p.name || '未命名') + ' / ' + (m.label || m.id) })),
  )
}

function stageIcon(stageId: string): IconName {
  return getStageDef(stageId)?.icon ?? 'sparkles'
}

function parseConditionValue(raw: string): string | number | boolean | null {
  if (raw === 'true') return true
  if (raw === 'false') return false
  if (raw === 'null') return null
  if (raw.trim() === '') return ''
  const n = Number(raw)
  return Number.isFinite(n) ? n : raw
}

function displayConditionValue(condition: StageCondition): string {
  if (condition.value === undefined || condition.value === null) return ''
  return String(condition.value)
}

/* ---------------- 条件编辑器 ---------------- */

function ConditionEditor({
  condition,
  onChange,
}: {
  condition: StageCondition | undefined
  onChange: (next: StageCondition | undefined) => void
}) {
  if (!condition) {
    return (
      <button
        onClick={() => onChange({ variable: 'review.pass', operator: 'eq', value: true })}
        className="rounded border border-dashed border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-500 hover:border-violet-500/50 hover:text-violet-300"
      >
        ＋ 添加条件
      </button>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <input
        list="pipeline-condition-vars"
        value={condition.variable}
        onChange={(e) => onChange({ ...condition, variable: e.target.value })}
        placeholder="变量,如 review.pass"
        className="w-[132px] rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-300 outline-none focus:border-violet-500"
      />
      <select
        value={condition.operator}
        onChange={(e) => onChange({ ...condition, operator: e.target.value as ConditionOperator })}
        className="rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[11px] text-slate-300 outline-none"
      >
        {CONDITION_OPERATORS.map((op) => <option key={op.id} value={op.id}>{op.label}</option>)}
      </select>
      {!NO_VALUE_OPERATORS.includes(condition.operator) && (
        <input
          value={displayConditionValue(condition)}
          onChange={(e) => onChange({ ...condition, value: parseConditionValue(e.target.value) })}
          placeholder="值"
          className="w-[76px] rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-300 outline-none focus:border-violet-500"
        />
      )}
      <button onClick={() => onChange(undefined)} className="px-1 text-[11px] text-slate-600 hover:text-red-300" title="移除条件">×</button>
    </div>
  )
}

/* ---------------- 流程面板 ---------------- */

export function PipelinePanel() {
  const [topology, setTopology] = useState<PipelineTopology>(() => loadPipelineTopology())
  const [selectedId, setSelectedId] = useState<string>(() => {
    const topology = loadPipelineTopology()
    return getRuntimeStageRange(topology)?.nodeIds[0] ?? topology.nodes[0]?.id ?? ''
  })
  const [addStageId, setAddStageId] = useState<string>(() => listStageCatalog().find((s) => s.runtime)?.id ?? CUSTOM_STAGE_ID)
  const [, bump] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 24, y: 12 })
  const viewportRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null)

  useEffect(() => {
    const refresh = () => {
      setTopology(loadPipelineTopology())
      bump((v) => v + 1)
    }
    window.addEventListener('pipeline-changed', refresh)
    window.addEventListener('llm-profiles-changed', refresh)
    return () => {
      window.removeEventListener('pipeline-changed', refresh)
      window.removeEventListener('llm-profiles-changed', refresh)
    }
  }, [])

  useEffect(() => {
    if (!topology.nodes.some((n) => n.id === selectedId)) setSelectedId(topology.nodes[0]?.id ?? '')
  }, [topology.nodes, selectedId])

  const selected = topology.nodes.find((n) => n.id === selectedId) ?? topology.nodes[0]
  const issues = useMemo(() => validatePipelineTopology(topology), [topology])
  /** 只有已接入 PipelineRuntime 的阶段类型可以新增;状态机阶段固定,不能造第二份假节点 */
  const catalog = useMemo(() => listStageCatalog().filter((s) => s.runtime), [])
  const runtimeRange = useMemo(() => getRuntimeStageRange(topology), [topology])

  function commit(next: PipelineTopology, selectId?: string) {
    const saved = savePipelineTopology(next)
    setTopology(saved)
    if (selectId) setSelectedId(selectId)
    else if (!saved.nodes.some((n) => n.id === selectedId)) setSelectedId(saved.nodes[0]?.id ?? '')
  }

  function addStage() {
    const before = new Set(topology.nodes.map((n) => n.id))
    const afterId = selected && isNodeRuntimeExecutable(selected) ? selected.id : undefined
    const next = addRuntimePipelineNode(topology, addStageId, afterId)
    const created = next.nodes.find((n) => !before.has(n.id))
    commit(next, created?.id)
  }

  function deleteStage() {
    if (!selected) return
    const idx = topology.nodes.findIndex((n) => n.id === selected.id)
    const next = removePipelineNode(topology, selected.id)
    const nextSelected = next.nodes[Math.min(idx, next.nodes.length - 1)]?.id
    commit(next, nextSelected)
  }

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
        <div className="mb-3">
          <h3 className="text-base font-semibold text-slate-200">流程拓扑</h3>
          <p className="mt-1 text-sm text-slate-500">
            滚轮缩放、拖拽平移。只有已接入 PipelineRuntime 的阶段(真相段/自定义)可编辑、重排;其余节点由游戏状态机固定入口管理,只读展示。
          </p>
          <div className="mt-1 text-[11px] text-slate-600">
            可执行区间:{runtimeRange ? `第 ${runtimeRange.startIndex + 1}–${runtimeRange.endIndex + 1} 节点(${runtimeRange.nodeIds.length} 个)` : '无(全部由固定状态机 · 不可编排)'}
          </div>
        </div>

        <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/40 p-2">
          <select
            value={addStageId}
            onChange={(e) => setAddStageId(e.target.value)}
            className="min-w-0 flex-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-300 outline-none"
          >
            {catalog.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.id === CUSTOM_STAGE_ID ? '(绑定任意提示词)' : ''}</option>
            ))}
          </select>
          <button onClick={addStage} className="rounded bg-violet-600 px-2 py-1 text-sm text-white hover:bg-violet-500">＋ 新增可执行阶段</button>
          <button
            onClick={() => { if (window.confirm('恢复默认流程?当前拓扑编辑会丢失。')) commit(resetPipelineTopology()) }}
            className="rounded border border-slate-700 px-2 py-1 text-sm text-slate-400 hover:text-slate-200"
          >
            恢复默认
          </button>
        </div>

        {issues.length > 0 && (
          <div className="mb-2 space-y-1 rounded-lg border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-[11px] text-amber-200/80">
            {issues.slice(0, 3).map((issue, i) => (
              <div key={i}>{issue.level === 'error' ? '⛔' : '⚠️'} {issue.message}</div>
            ))}
            {issues.length > 3 && <div>…还有 {issues.length - 3} 条</div>}
          </div>
        )}

        <div
          ref={viewportRef}
          className="relative h-[64vh] touch-none select-none overflow-hidden rounded-xl border border-slate-800 bg-slate-950/60 cursor-grab active:cursor-grabbing"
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
            <button onClick={() => zoomAt(zoom + 0.1)} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-sm text-slate-300">＋</button>
            <button onClick={() => zoomAt(zoom - 0.1)} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-sm text-slate-300">－</button>
            <button onClick={() => { setZoom(1); setPan({ x: 24, y: 12 }) }} className="rounded border border-slate-700 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-400">重置</button>
            <span className="px-1 text-[11px] text-slate-600">{Math.round(zoom * 100)}%</span>
          </div>
          <div
            className="pointer-events-none absolute left-0 top-0 w-[600px] will-change-transform"
            style={{ transform: 'translate(' + pan.x + 'px, ' + pan.y + 'px) scale(' + zoom + ')' , transformOrigin: '0 0' }}
          >
            <svg width="600" height={topology.nodes.length * 126 + 50} className="absolute left-0 top-0">
              <defs>
                <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="rgb(100 116 139)" />
                </marker>
                <marker id="flow-arrow-violet" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                  <path d="M 0 0 L 10 5 L 0 10 z" fill="rgb(167 139 250)" />
                </marker>
              </defs>
              {topology.nodes.map((node, i) => {
                const y = 30 + i * 126
                return (
                  <g key={node.id}>
                    {i < topology.nodes.length - 1 && (
                      <path d={'M32 ' + (y + 42) + ' L32 ' + (y + 118)} stroke="rgb(71 85 105)" strokeWidth="1" strokeDasharray="3 4" fill="none" markerEnd="url(#flow-arrow)" />
                    )}
                    {node.branches.map((branch, bi) => {
                      if (!branch.target || branch.target === END_NODE) return null
                      const ti = topology.nodes.findIndex((n) => n.id === branch.target)
                      if (ti < 0) return null
                      const ty = 30 + ti * 126
                      return (
                        <path key={branch.id + bi} d={'M396 ' + (y + 36) + ' C430 ' + (y + 36) + ' 430 ' + (ty + 36) + ' 396 ' + (ty + 36)} stroke="rgb(56 189 248 / 0.55)" strokeWidth="1.2" fill="none" strokeDasharray="4 3" markerEnd="url(#flow-arrow)" />
                      )
                    })}
                  </g>
                )
              })}
              {(() => {
                const turn = topology.nodes.find((n) => n.stageId === 'turn')
                if (!turn) return null
                const ti = topology.nodes.findIndex((n) => n.id === turn.id)
                const y = 30 + ti * 126
                return (
                  <g>
                    <path d={'M396 ' + (y + 26) + ' C424 ' + (y + 2) + ' 424 ' + (y + 94) + ' 396 ' + (y + 62)} stroke="rgb(167 139 250 / 0.8)" strokeWidth="1.3" fill="none" markerEnd="url(#flow-arrow-violet)" />
                    <text x="372" y={y - 2} fill="rgb(196 181 253)" fontSize="8.5">正文/选项 ⇄ 玩家行动</text>
                  </g>
                )
              })()}
              {(() => {
                const review = topology.nodes.find((n) => n.stageId === 'truth_review')
                const revise = topology.nodes.find((n) => n.stageId === 'truth_revise')
                if (!review || !revise) return null
                const ri = topology.nodes.findIndex((n) => n.id === review.id)
                const vi = topology.nodes.findIndex((n) => n.id === revise.id)
                const ry = 30 + ri * 126
                const vy = 30 + vi * 126
                return (
                  <g>
                    <path d={'M396 ' + (vy + 36) + ' C430 ' + (vy + 36) + ' 430 ' + (ry + 36) + ' 396 ' + (ry + 36)} stroke="rgb(251 191 36 / 0.55)" strokeWidth="1.2" fill="none" strokeDasharray="4 3" markerEnd="url(#flow-arrow)" />
                    <text x="370" y={(ry + vy) / 2} fill="rgb(252 211 77)" fontSize="8.5">审查 FAIL ⇄ 修正</text>
                  </g>
                )
              })()}
            </svg>
            {topology.nodes.map((node, i) => {
              const def = getStageDef(node.stageId)
              const active = node.id === selected?.id
              const choice = resolvePipelineNodeChoice(node)
              const editable = isNodeRuntimeExecutable(node)
              const y = 30 + i * 126
              return (
                <div key={node.id} className={'group absolute ' + (node.enabled ? '' : 'opacity-50')} style={{ left: 56, top: y - 4, width: 340 }}>
                  <div className={'absolute -left-10 top-0 flex h-8 w-8 items-center justify-center rounded-full border ' + (active ? 'border-violet-400 bg-violet-500/20 text-violet-200' : 'border-slate-600 bg-slate-900 text-slate-400')}>
                    <Icon name={stageIcon(node.stageId)} size={15} />
                  </div>
                  <button
                    onClick={() => setSelectedId(node.id)}
                    onPointerDown={(e) => e.stopPropagation()}
                    title={def?.description}
                    className={'pointer-events-auto flex min-h-[72px] w-full flex-col items-start rounded-lg border px-3 py-1.5 text-left transition ' + (active ? 'border-violet-500/70 bg-violet-500/10 shadow-[0_0_0_1px_rgba(139,92,246,0.15)]' : editable ? 'border-slate-700/80 bg-slate-900/90 hover:border-slate-500' : 'border-slate-800 bg-slate-950/70 hover:border-slate-700')}
                  >
                    <span className="flex w-full items-center gap-1.5 text-sm font-semibold text-slate-200">
                      <span className="text-[11px] text-slate-500">{i + 1}.</span>
                      <span className="truncate">{node.name ?? def?.name ?? node.stageId}</span>
                      {!editable && <span className="ml-auto rounded bg-slate-800 px-1 text-[10px] text-slate-400" title={stageExecutorLabel(node.stageId) + ' 尚未接入 PipelineRuntime'}>固定状态机 · 不可编排</span>}
                      {editable && !node.enabled && <span className="ml-auto rounded bg-slate-800 px-1 text-[10px] text-slate-500">停用</span>}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                      {editable ? (
                        <>
                          <span className="inline-flex items-center gap-0.5 rounded bg-slate-950/70 px-1 py-0.5"><Icon name="note" size={9} />{node.promptId || '程序执行'}</span>
                          <span className="inline-flex items-center gap-0.5 rounded bg-slate-950/70 px-1 py-0.5"><Icon name="brain" size={9} />{choice?.model || '未选择'}</span>
                          {node.params.temperature !== undefined && <span className="rounded bg-slate-950/70 px-1 py-0.5">T={node.params.temperature}</span>}
                          {node.params.maxTokens !== undefined && <span className="rounded bg-slate-950/70 px-1 py-0.5">max={node.params.maxTokens}</span>}
                          {node.when && <span className="rounded bg-amber-500/10 px-1 py-0.5 text-amber-300/80">条件</span>}
                          {node.branches.length > 0 && <span className="rounded bg-sky-500/10 px-1 py-0.5 text-sky-300/80">{node.branches.length} 分支</span>}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-0.5 rounded bg-slate-900 px-1 py-0.5 text-slate-500">
                          <Icon name="cog" size={9} />由游戏状态机固定执行 · 不可编排 · {stageExecutorLabel(node.stageId)}
                        </span>
                      )}
                    </span>
                  </button>
                  {editable && (
                    <div className="pointer-events-auto absolute left-[348px] top-1 hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      <button onClick={() => commit(movePipelineNodeWithinRuntime(topology, node.id, -1))} disabled={!canMovePipelineNode(topology, node.id, -1)} className="rounded px-1 text-[11px] text-slate-500 hover:text-slate-200 disabled:opacity-20" title="上移">↑</button>
                      <button onClick={() => commit(movePipelineNodeWithinRuntime(topology, node.id, 1))} disabled={!canMovePipelineNode(topology, node.id, 1)} className="rounded px-1 text-[11px] text-slate-500 hover:text-slate-200 disabled:opacity-20" title="下移">↓</button>
                      <button onClick={() => commit(duplicatePipelineNode(topology, node.id))} className="rounded px-1 text-[11px] text-slate-500 hover:text-slate-200" title="复制">⧉</button>
                      <button onClick={() => commit(removePipelineNode(topology, node.id))} className="rounded px-1 text-[11px] text-slate-500 hover:text-red-300" title="删除">×</button>
                    </div>
                  )}
                  {!editable && (
                    <div className="pointer-events-none absolute left-[348px] top-2 hidden text-[10px] text-slate-600 group-hover:block">🔒 固定顺序</div>
                  )}
                </div>
              )
            })}
            <div className="absolute left-0 top-0 h-9 w-9 border-0" />
          </div>
        </div>
      </div>

      <div className="flex w-[400px] shrink-0 flex-col overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        {selected ? (
          <StageInspector
            key={selected.id}
            node={selected}
            topology={topology}
            onChange={(patch) => commit(updatePipelineNode(topology, selected.id, patch))}
            onToggle={(enabled) => commit(setPipelineNodeEnabled(topology, selected.id, enabled))}
            onDelete={deleteStage}
            onDuplicate={() => commit(duplicatePipelineNode(topology, selected.id))}
          />
        ) : (
          <div className="rounded-lg border border-dashed border-slate-700 p-3 text-sm text-slate-500">流程为空,请新增一个阶段。</div>
        )}
      </div>

      <datalist id="pipeline-condition-vars">
        {CONDITION_VARIABLES.map((v) => <option key={v} value={v} />)}
      </datalist>
    </div>
  )
}

/* ---------------- 状态机阶段只读卡片 ---------------- */

function StateMachineInspector({ node }: { node: PipelineNode }) {
  const def = getStageDef(node.stageId)
  return (
    <div className="flex h-full flex-col text-sm">
      <div className="mb-2 flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-800 text-slate-400"><Icon name={stageIcon(node.stageId)} size={14} /></span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{node.name ?? def?.name ?? node.stageId}</div>
          <div className="text-[11px] text-slate-500">{stageLabel(node.stageId)} · {roleLabel(def?.role ?? 'state')} · 状态机</div>
        </div>
      </div>
      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-[12px] leading-relaxed text-slate-400">
        <div className="mb-1 flex items-center gap-1 font-medium text-slate-300"><Icon name="cog" size={12} />由游戏固定状态机 · 不可编排</div>
        <p>该阶段的顺序与执行由游戏状态机固定入口驱动;Pipeline Runtime 尚未接入其执行器({stageExecutorLabel(node.stageId)})。</p>
        <p className="mt-2 text-slate-500">因此这里不提供提示词 / 模型 / 条件 / 分支编辑,也不允许重排——避免画布顺序与真实执行不一致。</p>
      </div>
      <div className="mt-3 space-y-1 rounded-lg border border-slate-800 p-2 text-[11px] text-slate-500">
        <div>阶段类型:{def?.id ?? node.stageId}</div>
        <div>执行器:{stageExecutorLabel(node.stageId)}</div>
        <div>流程段:{def?.segment ?? 'unknown'}</div>
        <div>说明:{def?.description ?? '无'}</div>
      </div>
    </div>
  )
}

/* ---------------- 节点检查器 ---------------- */

function StageInspector({
  node,
  topology,
  onChange,
  onToggle,
  onDelete,
  onDuplicate,
}: {
  node: PipelineNode
  topology: PipelineTopology
  onChange: (patch: Partial<PipelineNode>) => void
  onToggle: (enabled: boolean) => void
  onDelete: () => void
  onDuplicate: () => void
}) {
  const def = getStageDef(node.stageId)
  const [profiles, setProfiles] = useState<LlmProfilesState>(() => loadLlmProfiles())
  const [overrides, setOverrides] = useState<Record<string, PromptOverride>>({})
  const [draft, setDraft] = useState('')
  const [msg, setMsg] = useState('')
  const promptDef = PROMPT_DEFS.find((p) => p.id === node.promptId)
  const options = useMemo(() => choiceOptions(profiles), [profiles])
  const choice = resolvePipelineNodeChoice(node)

  useEffect(() => {
    const refresh = () => setProfiles(loadLlmProfiles())
    window.addEventListener('llm-profiles-changed', refresh)
    return () => window.removeEventListener('llm-profiles-changed', refresh)
  }, [])

  async function loadOverrides() {
    try {
      const d = (await (await fetch('/api/prompts')).json()) as { overrides?: Record<string, PromptOverride> }
      setOverrides(d.overrides ?? {})
    } catch {
      setOverrides({})
    }
  }
  useEffect(() => { void loadOverrides() }, [])
  useEffect(() => {
    if (promptDef) setDraft(overrides[promptDef.id]?.text ?? promptDef.defaultText)
    setMsg('')
  }, [promptDef?.id, overrides])

  async function savePrompt() {
    if (!promptDef) return
    const res = await fetch('/api/prompts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: promptDef.id, text: draft }) })
    if (!res.ok) { setMsg('✗ ' + await res.text()); return }
    window.dispatchEvent(new Event('prompts-changed'))
    await loadOverrides()
    setMsg('✓ 已保存')
  }
  async function resetPrompt() {
    if (!promptDef) return
    try {
      const res = await fetch('/api/prompts?id=' + encodeURIComponent(promptDef.id), { method: 'DELETE' })
      if (!res.ok) throw new Error(await res.text())
      window.dispatchEvent(new Event('prompts-changed'))
      await loadOverrides()
      setMsg('✓ 已恢复默认')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  function setModel(value: string) {
    if (!value) { onChange({ model: null }); return }
    const [profileId, model] = value.split('|')
    onChange({ model: profileId && model ? { profileId, model } : null })
  }

  function setParam(key: 'temperature' | 'maxTokens', raw: string) {
    const value = raw === '' ? undefined : Number(raw)
    if (value !== undefined && (!Number.isFinite(value) || value < 0)) return
    const params = { ...node.params }
    if (value === undefined) delete params[key]
    else params[key] = key === 'maxTokens' ? Math.round(value) : value
    onChange({ params })
  }

  function setBranch(index: number, patch: Partial<StageBranch>) {
    const branches = node.branches.map((b, i) => (i === index ? { ...b, ...patch } : b))
    onChange({ branches })
  }
  function addBranch() {
    const range = getRuntimeStageRange(topology)
    const at = range ? range.nodeIds.indexOf(node.id) : -1
    const next = at >= 0 ? range?.nodeIds[at + 1] ?? END_NODE : END_NODE
    onChange({ branches: [...node.branches, { id: 'branch-' + Date.now().toString(36), target: next }] })
  }
  function removeBranch(index: number) {
    onChange({ branches: node.branches.filter((_, i) => i !== index) })
  }

  const isLlm = def?.kind === 'llm' || node.stageId === CUSTOM_STAGE_ID
  if (!isNodeRuntimeExecutable(node)) return <StateMachineInspector node={node} />
  return (
    <div className="flex h-full flex-col text-sm">
      <div className="mb-2 flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-violet-500/15 text-violet-200"><Icon name={stageIcon(node.stageId)} size={14} /></span>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{node.name ?? def?.name ?? node.stageId}</div>
          <div className="text-[11px] text-slate-500">{stageLabel(node.stageId)} · {roleLabel(def?.role ?? stageRole(node.stageId))} · {def?.kind ?? 'llm'}</div>
          <div className="mt-0.5 text-[11px] leading-relaxed text-slate-600">{def?.description}</div>
        </div>
      </div>

      <label className="mb-2 flex items-center justify-between rounded-lg border border-slate-800 px-2 py-1.5 text-[11px] text-slate-400">
        启用此阶段
        <input type="checkbox" checked={node.enabled} onChange={(e) => onToggle(e.target.checked)} className="accent-violet-500" />
      </label>

      <label className="mb-2 block text-[11px] text-slate-500">
        显示名(可选)
        <input
          value={node.name ?? ''}
          onChange={(e) => onChange({ name: e.target.value || undefined })}
          placeholder={def?.name}
          className="mt-0.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-300 outline-none focus:border-violet-500"
        />
      </label>

      <div className="mb-2 border-t border-slate-800 pt-2">
        <div className="mb-1 text-[11px] text-slate-500">绑定提示词</div>
        <select
          value={node.promptId}
          onChange={(e) => onChange({ promptId: e.target.value })}
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-300 outline-none"
        >
          <option value="">程序执行 / 不绑定</option>
          {PROMPT_DEFS.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.id}</option>)}
        </select>
        {promptDef ? (
          <>
            <div className="mb-1 mt-2 flex items-center justify-between text-slate-500">
              <span className="inline-flex items-center gap-1"><Icon name={promptDef.icon} size={12} />{promptDef.id}</span>
              <span>{overrides[promptDef.id] ? 'v' + overrides[promptDef.id].version : '默认'}</span>
            </div>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
              className="min-h-[220px] w-full resize-y rounded-lg border border-slate-700 bg-slate-950 p-2.5 font-mono text-[13px] leading-relaxed text-slate-300 outline-none focus:border-violet-500"
            />
            <div className="mt-1 flex gap-1.5">
              <button onClick={() => void savePrompt()} className="rounded bg-violet-600 px-2 py-1 text-[11px] text-white hover:bg-violet-500">保存提示词</button>
              <button onClick={() => void resetPrompt()} className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200">恢复默认</button>
              <span className={msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400'}>{msg}</span>
            </div>
          </>
        ) : (
          <div className="mt-1 rounded-lg border border-dashed border-slate-700 p-2 text-[11px] text-slate-500">该阶段没有绑定提示词(程序执行)。</div>
        )}
      </div>

      {isLlm && (
        <div className="mb-2 border-t border-slate-800 pt-2">
          <div className="mb-1 text-[11px] text-slate-500">绑定模型(覆盖阶段路由/{roleLabel(stageRole(node.stageId))})</div>
          <select
            value={node.model ? node.model.profileId + '|' + node.model.model : ''}
            onChange={(e) => setModel(e.target.value)}
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-300 outline-none"
          >
            <option value="">继承角色({roleLabel(stageRole(node.stageId))})</option>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <div className="mt-1 text-[11px] text-slate-600">实际生效:{choice ? choice.model : '未解析到模型'}</div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[11px] text-slate-500">
              温度
              <input
                type="number" step="0.1" min="0" max="2"
                value={node.params.temperature ?? ''}
                onChange={(e) => setParam('temperature', e.target.value)}
                placeholder="默认"
                className="mt-0.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-300 outline-none"
              />
            </label>
            <label className="text-[11px] text-slate-500">
              最大 tokens
              <input
                type="number" step="1024" min="256"
                value={node.params.maxTokens ?? ''}
                onChange={(e) => setParam('maxTokens', e.target.value)}
                placeholder="自动"
                className="mt-0.5 w-full rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-300 outline-none"
              />
            </label>
          </div>
        </div>
      )}

      <div className="mb-2 border-t border-slate-800 pt-2">
        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
          <span>进入条件</span>
          <span className="text-slate-600">不满足则跳过本阶段</span>
        </div>
        <ConditionEditor condition={node.when} onChange={(when) => onChange({ when })} />
      </div>

      <div className="mb-2 border-t border-slate-800 pt-2">
        <div className="mb-1 flex items-center justify-between text-[11px] text-slate-500">
          <span>执行后分支</span>
          <button onClick={addBranch} className="rounded border border-slate-700 px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-slate-200">＋ 分支</button>
        </div>
        {node.branches.length === 0 ? (
          <div className="rounded border border-dashed border-slate-700 px-2 py-1 text-[11px] text-slate-600">无分支:执行后顺序进入下一阶段。</div>
        ) : (
          <div className="space-y-1.5">
            {node.branches.map((branch, i) => (
              <div key={branch.id} className="rounded-lg border border-slate-800 bg-slate-950/50 p-1.5">
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-slate-500">#{i + 1}</span>
                  <select
                    value={branch.target ?? END_NODE}
                    onChange={(e) => setBranch(i, { target: e.target.value })}
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1 py-0.5 text-[11px] text-slate-300 outline-none"
                  >
                    <option value={END_NODE}>结束流程</option>
                    {topology.nodes.filter((n) => isNodeRuntimeExecutable(n)).map((n) => <option key={n.id} value={n.id}>{n.name ?? getStageDef(n.stageId)?.name ?? n.id}</option>)}
                  </select>
                  <button onClick={() => removeBranch(i)} className="px-1 text-[11px] text-slate-600 hover:text-red-300">×</button>
                </div>
                <div className="mt-1">
                  <ConditionEditor condition={branch.when} onChange={(when) => setBranch(i, { when })} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-auto flex gap-1.5 border-t border-slate-800 pt-2">
        <button onClick={onDuplicate} className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200">复制阶段</button>
        <button
          onClick={onDelete}
          disabled={topology.nodes.length <= 1}
          className="rounded border border-red-500/30 px-2 py-1 text-[11px] text-red-300/80 hover:bg-red-500/10 disabled:opacity-30"
        >
          删除阶段
        </button>
      </div>
    </div>
  )
}
