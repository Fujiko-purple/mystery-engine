/**
 * V4 自己的设置/治理弹窗。
 *
 * 只包含 V4 需要的页签：概览 / V4提示词 / 外观 / 档案 / 案件版本 / 操作手册 / 提供商与模型。
 * 不引入旧版前端 store，也不展示旧 V2 的流程 / 治理 Agent / 输出 Schema 页。
 */
import { useEffect, useState } from 'react'
import { ApiSettingsPanel } from '../../ui/ApiSettings'
import { GuidePanel } from '../../ui/GuidePanel'
import { Icon, type IconName } from '../../ui/Icon'
import { ModalFrame } from '../../ui/ModalFrame'
import { useV4Store } from '../store'
import {
  V4SettingsAppearance,
  V4SettingsArchive,
  V4SettingsFlow,
  V4SettingsOverview,
  V4SettingsPrompts,
  V4SettingsRouting,
  V4SettingsSchema,
  V4SettingsVersions,
} from './V4SettingsPanels'
import { V4ConstraintPackPanel } from './V4ConstraintPackPanel'

export type V4SettingsTab =
  | 'overview'
  | 'prompts'
  | 'appearance'
  | 'archive'
  | 'versions'
  | 'guide'
  | 'providers'
  | 'routing'
  | 'flow'
  | 'schema'
  | 'constraints'

interface V4SettingsTabDef {
  id: V4SettingsTab
  label: string
  icon: IconName
  group: string
}

const TABS: V4SettingsTabDef[] = [
  { id: 'overview', label: '概览', icon: 'gamepad', group: '游戏' },
  { id: 'prompts', label: 'V4提示词', icon: 'note', group: '治理' },
  { id: 'flow', label: '流程拓扑', icon: 'network', group: '治理' },
  { id: 'schema', label: '输出 Schema', icon: 'note', group: '治理' },
  { id: 'constraints', label: '场景约束包', icon: 'sparkles', group: '治理' },
  { id: 'appearance', label: '外观', icon: 'picture', group: '游戏' },
  { id: 'archive', label: '档案', icon: 'archive', group: '游戏' },
  { id: 'versions', label: '案件版本', icon: 'network', group: '游戏' },
  { id: 'guide', label: '操作手册', icon: 'book', group: '治理' },
  { id: 'providers', label: '提供商与模型', icon: 'key', group: '接入' },
  { id: 'routing', label: '模型路由', icon: 'network', group: '接入' },
]

const GROUPS = ['游戏', '治理', '接入']

export function V4SettingsModal({
  open,
  onClose,
  initialTab = 'overview',
}: {
  open: boolean
  onClose: () => void
  initialTab?: V4SettingsTab
}) {
  const session = useV4Store((s) => s.session)
  const [tab, setTab] = useState<V4SettingsTab>(initialTab)

  useEffect(() => {
    if (open) setTab(initialTab)
  }, [open, initialTab])

  const caseName = session.blueprint?.caseName || session.selectedCaseName || ''

  return (
    <ModalFrame
      open={open}
      onClose={onClose}
      zClass="z-[55]"
      cardClass="h-[90vh] w-[min(1240px,96vw)] overflow-hidden rounded-2xl border border-slate-700 bg-slate-900/85 backdrop-blur-md"
    >
      <div className="flex h-full min-h-0">
        <aside className="hidden w-48 shrink-0 flex-col border-r border-slate-800 bg-slate-950/40 p-3 lg:flex">
          <div className="mb-4 flex items-center justify-between px-1">
            <div className="min-w-0">
              <h2 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <Icon name="cog" size={16} />
                V4 设置
              </h2>
              {caseName && <p className="mt-0.5 truncate text-[10px] text-slate-600">{caseName}</p>}
            </div>
            <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 transition hover:text-slate-300" title="关闭">
              <Icon name="x" size={14} />
            </button>
          </div>
          <nav className="space-y-1">
            {GROUPS.map((group) => (
              <div key={group}>
                <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold tracking-[0.18em] text-slate-600">{group}</div>
                {TABS.filter((item) => item.group === group).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition ' +
                      (tab === item.id ? 'bg-violet-500/15 text-violet-200' : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200')
                    }
                  >
                    <Icon name={item.icon} size={14} />
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="mt-auto rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-2 text-[10px] leading-relaxed text-slate-600">
            V4 治理界面：流程拓扑与输出 Schema 为只读展示；不再提供旧 V2 的自由编辑画布/Schema 页。
          </div>
        </aside>

        <section className="h-full min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2 lg:hidden">
            <span className="shrink-0 text-xs text-slate-500">V4 设置</span>
            <select
              value={tab}
              onChange={(event) => setTab(event.target.value as V4SettingsTab)}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200 outline-none"
            >
              {GROUPS.map((group) => (
                <optgroup key={group} label={group}>
                  {TABS.filter((item) => item.group === group).map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button type="button" onClick={onClose} className="rounded border border-slate-700 px-2 py-1.5 text-xs text-slate-400">关闭</button>
          </div>

          {tab === 'overview' && <V4SettingsOverview />}
          {tab === 'prompts' && <V4SettingsPrompts />}
          {tab === 'appearance' && <V4SettingsAppearance />}
          {tab === 'archive' && <V4SettingsArchive onClose={onClose} />}
          {tab === 'versions' && <V4SettingsVersions />}
          {tab === 'guide' && <GuidePanel />}
          {tab === 'providers' && <ApiSettingsPanel />}
          {tab === 'routing' && <V4SettingsRouting />}
          {tab === 'flow' && <V4SettingsFlow />}
          {tab === 'schema' && <V4SettingsSchema />}
          {tab === 'constraints' && <V4ConstraintPackPanel />}
        </section>
      </div>
    </ModalFrame>
  )
}
