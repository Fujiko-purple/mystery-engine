/**
 * 设置 · 只读输出 Schema 查看器。从 SettingsPanels.tsx 原样拆出。
 */

import { useState } from 'react'
import { Icon } from '../../../ui/Icon'
import { STAGE_TOOL_WHITELIST, TOOL_DEFS } from '../../engine/tool-defs'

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
