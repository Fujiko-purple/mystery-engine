/**
 * 治理中心 · 输出 Schema
 * 工具 schema 默认值来自代码注册表；此面板编辑 description/parameters，
 * 保存前前后端共用同一套结构校验，并保留版本历史。executor 永远锁定在代码。
 */

import { useEffect, useMemo, useState } from 'react'
import { TOOL_SCHEMA_CATALOG } from '../governance/tool-schema-registry'
import { parseAndValidateToolSchema } from '../governance/tool-schema'
import type { ToolSchemaOverride } from '../governance/tool-schema-registry'
import { Icon } from './Icon'

interface SchemaVersion {
  ts: string
  name: string
  version: number
  description: string
  parameters: Record<string, unknown>
}

function overrideJson(base: (typeof TOOL_SCHEMA_CATALOG)[number], o?: ToolSchemaOverride): string {
  return JSON.stringify({ description: o?.description ?? base.description, parameters: o?.parameters ?? base.parameters }, null, 2)
}

export function ToolSchemaPanel() {
  const [selected, setSelected] = useState(TOOL_SCHEMA_CATALOG[0]?.name ?? '')
  const [overrides, setOverrides] = useState<Record<string, ToolSchemaOverride>>({})
  const [draft, setDraft] = useState('')
  const [versions, setVersions] = useState<SchemaVersion[]>([])
  const [errors, setErrors] = useState<string[]>([])
  const [msg, setMsg] = useState('')
  const [loading, setLoading] = useState(false)

  const def = useMemo(
    () => TOOL_SCHEMA_CATALOG.find((d) => d.name === selected) ?? TOOL_SCHEMA_CATALOG[0],
    [selected],
  )

  async function loadOverrides() {
    try {
      const data = (await (await fetch('/api/tool-schemas')).json()) as { overrides?: Record<string, ToolSchemaOverride> }
      setOverrides(data.overrides ?? {})
    } catch {
      setOverrides({})
    }
  }

  async function loadVersions(name: string) {
    try {
      const data = (await (await fetch('/api/tool-schemas/versions?name=' + encodeURIComponent(name))).json()) as SchemaVersion[]
      setVersions(Array.isArray(data) ? data : [])
    } catch {
      setVersions([])
    }
  }

  useEffect(() => { void loadOverrides() }, [])
  useEffect(() => {
    if (!def) return
    setDraft(overrideJson(def, overrides[def.name]))
    setErrors([])
    setMsg('')
    void loadVersions(def.name)
  }, [def, overrides])

  function validate(): boolean {
    if (!def) return false
    const checked = parseAndValidateToolSchema(def, draft)
    setErrors(checked.errors)
    if (!checked.ok) {
      setMsg('✗ 校验未通过，未保存')
      return false
    }
    setMsg('✓ 校验通过')
    return true
  }

  async function save() {
    if (!def) return
    const checked = parseAndValidateToolSchema(def, draft)
    setErrors(checked.errors)
    if (!checked.ok || !checked.value) {
      setMsg('✗ 校验未通过，未保存')
      return
    }
    setLoading(true)
    try {
      const res = await fetch('/api/tool-schemas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: def.name, ...checked.value }),
      })
      if (!res.ok) throw new Error(await res.text())
      window.dispatchEvent(new Event('tool-schemas-changed'))
      await loadOverrides()
      await loadVersions(def.name)
      setMsg('✓ 已保存；下一轮 LLM 调用生效')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setLoading(false)
    }
  }

  async function reset() {
    if (!def) return
    setLoading(true)
    try {
      const res = await fetch('/api/tool-schemas?name=' + encodeURIComponent(def.name), { method: 'DELETE' })
      if (!res.ok) throw new Error(await res.text())
      window.dispatchEvent(new Event('tool-schemas-changed'))
      await loadOverrides()
      await loadVersions(def.name)
      setMsg('✓ 已恢复代码默认值')
    } catch (e) {
      setMsg('✗ ' + (e instanceof Error ? e.message : String(e)))
    } finally {
      setLoading(false)
    }
  }

  if (!def) return <div className="text-xs text-slate-500">没有可编辑的工具 schema。</div>

  const override = overrides[def.name]
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3">
        <h3 className="text-base font-semibold text-slate-200">输出 Schema</h3>
        <p className="mt-1 text-xs text-slate-500">
          编辑工具 description / parameters；保存前做结构校验并写入版本历史。执行器、上限与状态规则仍在代码中锁定。
        </p>
      </div>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="w-52 shrink-0 space-y-1 overflow-y-auto pr-1">
          {TOOL_SCHEMA_CATALOG.map((tool) => {
            const ov = overrides[tool.name]
            return (
              <button
                key={tool.name}
                onClick={() => setSelected(tool.name)}
                className={
                  'w-full rounded-lg px-2 py-1.5 text-left text-xs transition ' +
                  (selected === tool.name ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60')
                }
              >
                <div className="flex items-center gap-1.5">
                  <Icon name="note" size={12} className="shrink-0 text-violet-300/80" />
                  <span className="min-w-0 flex-1 truncate font-mono">{tool.name}</span>
                  {ov && <span className="shrink-0 rounded bg-violet-500/20 px-1 text-[9px] text-violet-200">v{ov.version}</span>}
                </div>
                <div className="mt-0.5 truncate text-[10px] text-slate-600">{tool.truthOnly ? '真相专用' : tool.limit ? `上限 ${tool.limit}/回合` : '通用工具'}</div>
              </button>
            )
          })}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
                <Icon name="shield" size={14} className="text-violet-300" />
                {def.name}
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">{override ? '覆盖 v' + override.version : '代码默认'}</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {def.singleton ? '单次工具' : '普通工具'}{def.isOptionsTool ? ' · 提供选项' : ''}{def.isSceneChange ? ' · 场景切换' : ''}
              </div>
            </div>
            <button onClick={() => void loadOverrides()} className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-slate-200">刷新</button>
          </div>

          <textarea
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setErrors([]); setMsg('') }}
            spellCheck={false}
            className="min-h-[300px] flex-1 resize-none rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300 outline-none focus:border-violet-500"
          />

          {errors.length > 0 && (
            <div className="mt-2 max-h-28 overflow-y-auto rounded-lg border border-red-900/60 bg-red-950/20 p-2 text-[11px] text-red-300">
              {errors.map((e) => <div key={e}>• {e}</div>)}
            </div>
          )}
          {msg && <div className={'mt-1 text-[11px] ' + (msg.startsWith('✗') ? 'text-red-400' : 'text-emerald-400')}>{msg}</div>}

          <div className="mt-2 flex items-center gap-2">
            <button onClick={validate} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white">校验 JSON</button>
            <button onClick={() => void save()} disabled={loading} className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50">保存覆盖</button>
            <button onClick={() => void reset()} disabled={loading || !override} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200 disabled:opacity-40">恢复默认</button>
            <span className="ml-auto text-[10px] text-slate-600">默认必填字段不可删除；其余描述/枚举/可选字段可调整</span>
          </div>

          {versions.length > 0 && (
            <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
              <div className="mb-1 text-[10px] text-slate-500">版本历史（点击载入草稿，不自动保存）</div>
              <div className="flex flex-wrap gap-1.5">
                {versions.map((v) => (
                  <button
                    key={v.ts + v.version}
                    onClick={() => { setDraft(JSON.stringify({ description: v.description, parameters: v.parameters }, null, 2)); setErrors([]); setMsg('已载入 v' + v.version + '，点击保存覆盖后生效') }}
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-violet-200"
                    title={v.ts}
                  >
                    v{v.version} · {v.ts.slice(5, 16).replace('T', ' ')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
