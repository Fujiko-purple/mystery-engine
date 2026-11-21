/**
 * 设置 · 概览。从 SettingsPanels.tsx 原样拆出；对外仍从 ../SettingsPanels 导入。
 */

import { getLlmConfig } from '../../../config'
import { PROMPT_DEFS } from '../../prompts'
import { loadPromptOverrides } from '../../prompts/overrides'
import { useGameStore } from '../../store'
import { PanelHeader, StatCard } from './shared'

/** 概览：当前案件/回合/证据/risk、模型、提示词与档案数量。 */
export function SettingsOverview() {
  const session = useGameStore((s) => s.session)
  const view = useGameStore((s) => s.view)
  const modelCfg = getLlmConfig('turn')
  const activeCase = session.caseInstanceId ? session.store.getCase(session.caseInstanceId) : null
  const caseName = view?.caseName || session.selectedCaseName || activeCase?.caseName || '未开局'
  const turnCount = view?.turnCount ?? session.state.turnCount
  const evidenceCount = view?.discoveredEvidence.length ?? Object.keys(session.state.discoveredEvidence).length
  const risk = view?.risk ?? session.state.risk
  const maxRisk = view?.maxRisk ?? session.state.maxRisk
  const promptCount = PROMPT_DEFS.length
  const overrideCount = Object.keys(loadPromptOverrides()).length
  const archiveCount = session.store.listCases().length
  const modelName = modelCfg.model || modelCfg.models?.[0]?.id || '未配置'
  const provider = modelCfg.name || '未配置'
  return (
    <div>
      <PanelHeader title="概览" desc="当前对局、模型与内容配置的只读快照。" icon="gamepad" />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="当前案件" value={caseName} hint={activeCase ? '已建立 CaseInstance' : '尚未建立案件快照'} />
        <StatCard label="回合 / 阶段" value={String(turnCount)} hint={session.state.phase} />
        <StatCard label="已发现证据" value={String(evidenceCount)} hint="discoveredEvidence" />
        <StatCard label="现场 Risk" value={risk + ' / ' + maxRisk} hint="达到上限触发社交失败" />
        <StatCard label="当前模型" value={modelName} hint={provider} />
        <StatCard label="提示词" value={String(promptCount)} hint={overrideCount ? overrideCount + ' 条浏览器覆盖' : '全部默认'} />
        <StatCard label="案件档案" value={String(archiveCount)} hint="本机存档中的案件" />
        <StatCard label="当前分支" value={session.branchId ? session.branchId.slice(0, 18) : '—'} hint={session.caseInstanceId ?? '无 CaseInstance'} />
      </div>
      <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3 text-[11px] leading-relaxed text-slate-500">
        说明：设置只展示当前对局数据；流程拓扑与输出 Schema 是只读契约展示，不提供旧版自由编辑，避免把两套状态混在一起。
      </div>
    </div>
  )
}
