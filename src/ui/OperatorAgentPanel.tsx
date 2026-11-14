/**
 * 设置 → 治理 Agent(Phase 5 最小入口)。
 *
 * 只读工具：readProviders / readModels / readPrompts / readSchemas / readTrace。
 * 写操作只演示阶段模型：预览 diff → 显式确认 → 生成版本 → 可回滚。
 * 不读取 .env / API Key;提供商只展示 keyConfigured。
 */

import { useEffect, useMemo, useState } from 'react'
import {
  OperatorAgent,
  type OperatorModelChoice,
  type OperatorPlan,
  type OperatorSnapshot,
  type OperatorVersion,
} from '../governance/operator-agent'
import { createBrowserOperatorHost } from '../governance/operator-host'
import { PIPELINE_STAGES } from '../governance/prompt-defs'
import { Icon } from './Icon'

const ACTION_LABELS: Record<string, string> = {
  read: '读取',
  plan: '预览',
  apply: '写入',
  'rollback-plan': '回滚预览',
  rollback: '回滚',
  error: '失败',
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function formatTime(iso?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}

function formatValue(value: unknown, max = 360): string {
  if (value === undefined) return '（未设置）'
  if (value === null) return '（默认）'
  if (typeof value === 'string') return value.length > max ? value.slice(0, max) + '…' : value
  try {
    const text = JSON.stringify(value, null, 2)
    return text.length > max ? text.slice(0, max) + '…' : text
  } catch {
    return String(value)
  }
}

function choiceText(choice: OperatorModelChoice | null): string {
  return choice ? choice.profileId + ' / ' + choice.model : '继承（无阶段覆盖）'
}

function versionChangeText(version: OperatorVersion): string {
  if (version.kind === 'stage-model') {
    const before = version.before as OperatorModelChoice | null
    const after = version.after as OperatorModelChoice | null
    return choiceText(before) + ' → ' + choiceText(after)
  }
  if (version.kind === 'prompt') {
    const before = version.before as { version?: number; text?: string } | null
    const after = version.after as { version?: number; text?: string } | null
    return (before ? 'v' + before.version + ' / ' + (before.text?.length ?? 0) + ' 字' : '默认') + ' → ' + (after ? 'v' + after.version + ' / ' + (after.text?.length ?? 0) + ' 字' : '默认')
  }
  const before = version.before as { version?: number } | null
  const after = version.after as { version?: number } | null
  return (before ? 'v' + before.version : '默认') + ' → ' + (after ? 'v' + after.version : '默认')
}

function StatCard({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold text-slate-200">{value}</div>
      {hint && <div className="mt-0.5 text-[10px] text-slate-600">{hint}</div>}
    </div>
  )
}

export function OperatorAgentPanel() {
  const agent = useMemo(() => new OperatorAgent(createBrowserOperatorHost()), [])
  const llmStages = useMemo(() => PIPELINE_STAGES.filter((stage) => Boolean(stage.promptId)), [])
  const [snapshot, setSnapshot] = useState<OperatorSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [stageId, setStageId] = useState('truth_review')
  const [choiceValue, setChoiceValue] = useState('')
  const [plan, setPlan] = useState<OperatorPlan | null>(null)

  const currentStageChoice = snapshot?.routing.stages[stageId] ?? null

  useEffect(() => {
    setChoiceValue(currentStageChoice ? currentStageChoice.profileId + '|' + currentStageChoice.model : '')
  }, [stageId, currentStageChoice?.profileId, currentStageChoice?.model])

  async function refresh() {
    setLoading(true)
    try {
      setSnapshot(await agent.snapshot())
      setError('')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent])

  function parseChoice(): OperatorModelChoice | null {
    if (!choiceValue) return null
    const index = choiceValue.indexOf('|')
    if (index < 0) return null
    return { profileId: choiceValue.slice(0, index), model: choiceValue.slice(index + 1) }
  }

  async function previewStageModel() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await agent.plan({ kind: 'set-stage-model', stageId, choice: parseChoice() })
      setPlan(next)
      setNotice(next.status === 'noop' ? '当前值与选择一致，没有可写入的变化。' : '已生成 dry-run 计划；尚未写入配置。')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function previewRollback(version: OperatorVersion) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await agent.planRollback(version.id)
      setPlan(next)
      setNotice('已生成回滚预览；确认后才写入，并会生成新的版本记录。')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  async function confirmPlan() {
    if (!plan) return
    setBusy(true)
    setError('')
    try {
      const result = await agent.apply(plan.planId, true)
      setNotice('✓ 已写入 · 版本 ' + result.version.id + (result.version.rollbackOf ? '（回滚 ' + result.version.rollbackOf + '）' : ''))
      setPlan(null)
      await refresh()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="inline-flex items-center gap-1.5 text-base font-semibold text-slate-200">
          <Icon name="shield" size={16} className="text-violet-300" />
          治理 Agent
        </h3>
        <p className="mt-1 text-xs text-slate-500">
          受控执行治理操作：只读工具 → dry-run diff → 用户确认 → 版本/回滚 → 审计。Agent 没有文件系统权限，禁止读取 .env / API Key。
        </p>
      </div>

      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-[11px] leading-relaxed text-emerald-200/80">
        <div className="flex flex-wrap items-center gap-1.5">
          <Icon name="shield" size={12} />
          <span className="font-medium text-emerald-200">安全边界</span>
          <span className="text-emerald-200/60">只读工具白名单：</span>
          {(snapshot?.readTools ?? ['readProviders', 'readModels', 'readPrompts', 'readSchemas', 'readTrace']).map((tool) => (
            <code key={tool} className="rounded bg-emerald-950/50 px-1 py-0.5 text-[10px] text-emerald-300">{tool}</code>
          ))}
        </div>
        <div className="mt-1 text-emerald-200/60">提供商视图只返回「Key 是否已配置」；不会返回 Key、Authorization 或 .env 内容。所有写操作都必须先预览 diff 再确认。</div>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <StatCard label="提供商" value={snapshot?.providers.length ?? '—'} hint="Key 仅显示配置状态" />
        <StatCard label="模型" value={snapshot?.models.length ?? '—'} hint="来自本机模型目录" />
        <StatCard label="提示词" value={snapshot?.prompts.length ?? '—'} hint={'覆盖 ' + (snapshot?.prompts.filter((p) => p.overridden).length ?? 0) + ' 份'} />
        <StatCard label="输出 Schema" value={snapshot?.schemas.length ?? '—'} hint={'覆盖 ' + (snapshot?.schemas.filter((s) => s.overridden).length ?? 0) + ' 个'} />
        <StatCard label="版本 / 审计" value={(snapshot?.versions.length ?? 0) + ' / ' + (snapshot?.audit.length ?? 0)} hint="logs/operator-*.jsonl" />
      </div>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <div className="mb-2 flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-200">改阶段模型</div>
              <div className="mt-0.5 text-[11px] text-slate-500">示例写操作：阶段覆盖 → dry-run → 确认 → 可回滚。</div>
            </div>
            <button onClick={() => void refresh()} className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200">
              {loading ? '读取中…' : '刷新只读快照'}
            </button>
          </div>
          <div className="space-y-2">
            <label className="block text-[11px] text-slate-500">
              阶段
              <select
                value={stageId}
                onChange={(e) => setStageId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
              >
                {llmStages.map((stage) => (
                  <option key={stage.id} value={stage.id}>{stage.name}（{stage.id}）</option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] text-slate-500">
              模型
              <select
                value={choiceValue}
                onChange={(e) => setChoiceValue(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-300 outline-none focus:border-violet-500"
              >
                <option value="">继承角色 / 全局（清除阶段覆盖）</option>
                {(snapshot?.models ?? []).map((model) => (
                  <option key={model.profileId + '|' + model.modelId} value={model.profileId + '|' + model.modelId}>
                    {model.profileName} / {model.label}{model.selected ? '（当前全局）' : ''}
                  </option>
                ))}
              </select>
            </label>
            <div className="rounded-lg bg-slate-900/60 px-2 py-1.5 text-[11px] text-slate-500">
              当前阶段覆盖：<span className="text-slate-300">{choiceText(currentStageChoice)}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void previewStageModel()}
                disabled={busy || !snapshot}
                className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-40"
              >
                预览变更（dry-run）
              </button>
              <span className="text-[11px] text-slate-600">预览不写盘；确认后才写 localStorage 并生成版本。</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
          <div className="mb-2 text-sm font-semibold text-slate-200">dry-run 计划</div>
          {!plan ? (
            <div className="rounded-lg border border-dashed border-slate-700 p-4 text-center text-xs text-slate-500">
              选择阶段/模型后点「预览变更」；这里会显示字段级 diff 和确认按钮。
            </div>
          ) : (
            <div className="space-y-2">
              <div className={'rounded-lg border p-2 text-[11px] ' + (plan.status === 'noop' ? 'border-slate-700 bg-slate-900/50 text-slate-400' : 'border-amber-500/30 bg-amber-500/5 text-amber-200')}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{plan.status === 'noop' ? '无变化' : '待确认写入'}</span>
                  <code className="text-[10px] text-slate-500">{plan.planId}</code>
                  {plan.rollbackOf && <span className="rounded bg-rose-500/10 px-1 text-[10px] text-rose-300">回滚 {plan.rollbackOf}</span>}
                </div>
                <div className="mt-1 text-slate-300">{plan.summary}</div>
              </div>
              <div className="max-h-52 overflow-auto rounded-lg border border-slate-800 bg-slate-950/60">
                {plan.diffs.length === 0 ? (
                  <div className="p-2 text-[11px] text-slate-600">没有字段变化。</div>
                ) : plan.diffs.map((diff, index) => (
                  <div key={diff.path + index} className="border-b border-slate-900 px-2 py-1.5 last:border-0">
                    <div className={'font-mono text-[10px] ' + (diff.kind === 'added' ? 'text-emerald-400' : diff.kind === 'removed' ? 'text-red-400' : 'text-amber-300')}>
                      {diff.kind === 'added' ? '+' : diff.kind === 'removed' ? '-' : '~'} {diff.path}
                    </div>
                    <div className="mt-1 grid gap-1 text-[10px] sm:grid-cols-2">
                      {diff.kind !== 'added' && <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded bg-red-500/5 p-1 text-red-300">{formatValue(diff.before)}</pre>}
                      {diff.kind !== 'removed' && <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-all rounded bg-emerald-500/5 p-1 text-emerald-300">{formatValue(diff.after)}</pre>}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void confirmPlan()}
                  disabled={busy || plan.status === 'noop'}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  确认写入
                </button>
                <button onClick={() => { setPlan(null); setNotice('') }} className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-[11px] text-slate-400 hover:text-slate-200">
                  取消
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {(error || notice) && (
        <div className={'rounded-lg border px-3 py-2 text-[11px] ' + (error ? 'border-red-500/30 bg-red-500/5 text-red-300' : 'border-emerald-500/30 bg-emerald-500/5 text-emerald-300')}>
          {error || notice}
        </div>
      )}

      <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-semibold text-slate-200">版本历史（可回滚）</div>
          <span className="text-[10px] text-slate-600">logs/operator-versions.jsonl · 最近 20 条</span>
        </div>
        {(snapshot?.versions.length ?? 0) === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 p-3 text-center text-[11px] text-slate-500">还没有版本。确认一次写入后会在这里出现。</div>
        ) : (
          <div className="max-h-64 space-y-1.5 overflow-auto pr-1">
            {snapshot?.versions.slice(0, 20).map((version) => (
              <div key={version.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/40 px-2 py-1.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <span className="font-medium text-slate-300">{version.label}</span>
                    <code className="text-[10px] text-slate-600">{version.id}</code>
                    {version.rollbackOf && <span className="rounded bg-rose-500/10 px-1 text-[9px] text-rose-300">回滚自 {version.rollbackOf}</span>}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-slate-500">{formatTime(version.ts)} · {version.target} · {versionChangeText(version)}</div>
                </div>
                <button
                  onClick={() => void previewRollback(version)}
                  disabled={busy}
                  className="rounded border border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 hover:text-slate-200 disabled:opacity-40"
                >
                  回滚到此版本
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="text-sm font-semibold text-slate-200">审计日志</div>
          <span className="text-[10px] text-slate-600">logs/operator-audit.jsonl · 最近 12 条</span>
        </div>
        {(snapshot?.audit.length ?? 0) === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-700 p-3 text-center text-[11px] text-slate-500">还没有审计记录。</div>
        ) : (
          <div className="max-h-56 space-y-1 overflow-auto pr-1">
            {snapshot?.audit.slice(0, 12).map((entry) => (
              <div key={entry.id} className="grid grid-cols-[56px_48px_minmax(0,1fr)] items-start gap-2 rounded border border-slate-900 px-2 py-1 text-[10px]">
                <span className="text-slate-600">{formatTime(entry.ts)}</span>
                <span className={entry.ok ? 'text-slate-400' : 'text-red-400'}>{ACTION_LABELS[entry.action] ?? entry.action}</span>
                <span className="min-w-0 break-words text-slate-500"><span className="text-slate-400">{entry.tool}</span> · {entry.summary}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
