/**
 * 设置/治理弹窗。
 *
 * 只包含需要的页签：概览 / 提示词 / 输出 Schema / 外观 / 操作手册 / 提供商与模型。
 * 案件档案统一走顶部「档案」，设置里不再重复做档案/案件版本页。
 */
import { useEffect, useState } from 'react'
import { ApiSettingsPanel } from '../../ui/ApiSettings'
import { GuidePanel } from '../../ui/GuidePanel'
import { Icon, type IconName } from '../../ui/Icon'
import { ModalFrame } from '../../ui/ModalFrame'
import { useGameStore } from '../store'
import {
  SettingsAppearance,
  SettingsFinishedArchive,
  SettingsFlow,
  SettingsOverview,
  SettingsPrompts,
  SettingsRouting,
  SettingsSchema,
} from './SettingsPanels'
import { ConstraintPackPanel } from './ConstraintPackPanel'
import { ConfirmDialog } from './ConfirmDialog'
import { unsavedChangeLabels, unsavedLeaveMessage } from '../../ui/unsaved-changes'

export type SettingsTab =
  | 'overview'
  | 'prompts'
  | 'appearance'
  | 'guide'
  | 'archive'
  | 'providers'
  | 'routing'
  | 'flow'
  | 'schema'
  | 'constraints'

interface SettingsTabDef {
  id: SettingsTab
  label: string
  icon: IconName
  group: string
}

const TABS: SettingsTabDef[] = [
  { id: 'overview', label: '概览', icon: 'gamepad', group: '游戏' },
  { id: 'prompts', label: '提示词', icon: 'note', group: '治理' },
  { id: 'flow', label: '流程拓扑', icon: 'network', group: '治理' },
  { id: 'schema', label: '输出 Schema', icon: 'note', group: '治理' },
  { id: 'constraints', label: '场景约束包', icon: 'sparkles', group: '治理' },
  { id: 'appearance', label: '外观', icon: 'picture', group: '游戏' },
  { id: 'archive', label: '总档案', icon: 'book', group: '游戏' },
  { id: 'guide', label: '操作手册', icon: 'book', group: '治理' },
  { id: 'providers', label: '提供商与模型', icon: 'key', group: '接入' },
  { id: 'routing', label: '模型路由', icon: 'network', group: '接入' },
]

const GROUPS = ['游戏', '治理', '接入']

export function SettingsModal({
  open,
  onClose,
  initialTab = 'overview',
}: {
  open: boolean
  onClose: () => void
  initialTab?: SettingsTab
}) {
  const session = useGameStore((s) => s.session)
  const [tab, setTab] = useState<SettingsTab>(initialTab)
  // 关窗 / 切页签前：提示词、约束包、模型提供商编辑器里有没保存的修改就先确认（以前静默丢掉）
  const [pendingLeave, setPendingLeave] = useState<{ labels: string[]; action: string; run: () => void } | null>(null)

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    setPendingLeave(null)
  }, [open, initialTab])

  function guardLeave(action: string, run: () => void): void {
    const labels = unsavedChangeLabels()
    if (labels.length === 0) { run(); return }
    setPendingLeave({ labels, action, run })
  }

  function requestClose(): void {
    guardLeave('关闭设置', onClose)
  }

  function requestTab(next: SettingsTab): void {
    if (next === tab) return
    guardLeave('切换页签', () => setTab(next))
  }

  const caseName = session.blueprint?.caseName || session.selectedCaseName || ''

  return (
    <ModalFrame
      open={open}
      onClose={requestClose}
      zClass="z-[55]"
      cardClass="settings-card surface-side h-[90vh] w-[min(1240px,96vw)] overflow-hidden rounded-xl border border-[var(--line)]"
    >
      <div className="flex h-full min-h-0">
        <aside className="hidden w-48 shrink-0 flex-col border-r border-[var(--line)] p-3 lg:flex">
          <div className="mb-4 flex items-center justify-between px-1">
            <div className="min-w-0">
              <h2 className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
                <Icon name="cog" size={16} />
                设置
              </h2>
              {caseName && <p className="mt-0.5 truncate text-[10px] text-[var(--text-3)]">{caseName}</p>}
            </div>
            <button type="button" onClick={requestClose} className="rounded p-1 text-[var(--text-3)] transition hover:text-[var(--text)]" title="关闭">
              <Icon name="x" size={14} />
            </button>
          </div>
          <nav className="space-y-1">
            {GROUPS.map((group) => (
              <div key={group}>
                <div className="px-2.5 pb-1 pt-3 text-[9px] font-semibold tracking-[0.18em] text-[var(--text-3)]">{group}</div>
                {TABS.filter((item) => item.group === group).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => requestTab(item.id)}
                    className={
                      'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition ' +
                      (tab === item.id ? 'bg-[var(--bg-active)] text-[var(--text)]' : 'text-[var(--text-2)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]')
                    }
                  >
                    <Icon name={item.icon} size={14} />
                    {item.label}
                  </button>
                ))}
              </div>
            ))}
          </nav>

        </aside>

        <section className="h-full min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
          <div className="mb-3 flex items-center gap-2 lg:hidden">
            <span className="shrink-0 text-xs text-slate-500">设置</span>
            <select
              value={tab}
              onChange={(event) => requestTab(event.target.value as SettingsTab)}
              className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg-hover)] px-2 py-1.5 text-xs text-[var(--text)] outline-none"
            >
              {GROUPS.map((group) => (
                <optgroup key={group} label={group}>
                  {TABS.filter((item) => item.group === group).map((item) => (
                    <option key={item.id} value={item.id}>{item.label}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button type="button" onClick={requestClose} className="rounded border border-[var(--line)] px-2 py-1.5 text-xs text-[var(--text-2)]">关闭</button>
          </div>

          {tab === 'overview' && <SettingsOverview />}
          {tab === 'prompts' && <SettingsPrompts />}
          {tab === 'appearance' && <SettingsAppearance />}
          {tab === 'archive' && <SettingsFinishedArchive />}
          {tab === 'guide' && <GuidePanel />}
          {tab === 'providers' && <ApiSettingsPanel />}
          {tab === 'routing' && <SettingsRouting />}
          {tab === 'flow' && <SettingsFlow />}
          {tab === 'schema' && <SettingsSchema />}
          {tab === 'constraints' && <ConstraintPackPanel />}
        </section>
      </div>
      <ConfirmDialog
        open={!!pendingLeave}
        title="放弃未保存的修改？"
        message={pendingLeave ? unsavedLeaveMessage(pendingLeave.labels, pendingLeave.action) : ''}
        confirmLabel="放弃修改"
        onConfirm={() => {
          const next = pendingLeave
          setPendingLeave(null)
          next?.run()
        }}
        onCancel={() => setPendingLeave(null)}
      />
    </ModalFrame>
  )
}
