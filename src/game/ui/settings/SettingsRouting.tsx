/**
 * 设置 · 阶段模型路由。从 SettingsPanels.tsx 原样拆出。
 */

import { useState } from 'react'
import { loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../../../config'
import { stageShortName } from '../../domain/stage-meta'
import { PanelHeader } from './shared'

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
