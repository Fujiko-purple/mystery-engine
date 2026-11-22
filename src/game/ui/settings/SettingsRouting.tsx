/**
 * 设置 · 阶段模型路由。从 SettingsPanels.tsx 原样拆出。
 */

import { useEffect, useState } from 'react'
import { firstEnabledModelId, isLlmChoiceUsable, loadLlmProfiles, loadLlmRouting, saveLlmRouting } from '../../../config'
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
  const [profiles, setProfiles] = useState(() => loadLlmProfiles().profiles)
  const [routing, setRouting] = useState(() => loadLlmRouting())
  const [msg, setMsg] = useState('')

  // 设置打开期间在「提供商与模型」里新增 / 停用站点或模型：这里跟着刷新，不用关掉重开
  useEffect(() => {
    const reload = () => setProfiles(loadLlmProfiles().profiles)
    window.addEventListener('llm-profiles-changed', reload)
    window.addEventListener('storage', reload)
    return () => {
      window.removeEventListener('llm-profiles-changed', reload)
      window.removeEventListener('storage', reload)
    }
  }, [])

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
      setMsg('✓ 已保存；之后新发起的操作生效（正在生成的不受影响）')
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
            // 徽标按「这条路由现在还能不能用」显示：站点 / 模型被停用或删掉时，实际会跟随顶部
            const usable = isLlmChoiceUsable(profiles, choice)
            const profileListed = !!profile && profile.enabled !== false
            const modelListed = !!profile && profile.models.some((model) => model.id === choice?.model && model.enabled !== false)
            return (
              <div key={stage.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2">
                <div className="w-28 shrink-0 text-xs text-slate-300">{stage.label}</div>
                <select
                  value={choice?.profileId ?? ''}
                  onChange={(event) => {
                    const nextProfile = profiles.find((item) => item.id === event.target.value)
                    // 自动填该站第一个**启用**的模型；一个都没启用时不写路由（否则会写进一条必然失效的覆盖）
                    setStageChoice(stage.id, nextProfile?.id ?? '', firstEnabledModelId(nextProfile))
                  }}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
                >
                  <option value="">跟随顶部</option>
                  {choice && !profileListed ? <option value={choice.profileId} disabled>{profile ? '（已停用）' + (profile.name || profile.baseUrl) : '（已删除的站点）'}</option> : null}
                  {profiles.filter((item) => item.enabled !== false).map((item) => <option key={item.id} value={item.id}>{item.name || item.baseUrl}</option>)}
                </select>
                <select
                  value={choice?.model ?? ''}
                  disabled={!profile}
                  onChange={(event) => setStageChoice(stage.id, profile?.id ?? '', event.target.value)}
                  className="min-w-[180px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none disabled:opacity-40"
                >
                  <option value="">跟随顶部</option>
                  {choice && profile && !modelListed ? <option value={choice.model} disabled>{'（已停用或已删除）' + choice.model}</option> : null}
                  {(profile?.models ?? []).filter((model) => model.enabled !== false).map((model) => <option key={model.id} value={model.id}>{model.label || model.id}</option>)}
                </select>
                <span
                  className={'shrink-0 text-right text-[10px] ' + (!choice ? 'w-16 text-slate-600' : usable ? 'w-16 text-slate-400' : 'text-amber-300')}
                  title={choice && !usable ? '这条路由指向的站点或模型已经停用 / 删除，这个阶段实际跟随顶部选择的模型' : undefined}
                >
                  {!choice ? '跟随' : usable ? '已覆盖' : '已失效 · 实际跟随顶部'}
                </span>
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
