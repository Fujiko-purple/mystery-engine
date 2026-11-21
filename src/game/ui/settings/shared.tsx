/**
 * 设置页公共小组件：面板标题与统计卡。从 SettingsPanels.tsx 原样拆出。
 */

import { Icon, type IconName } from '../../../ui/Icon'

export function PanelHeader({ title, desc, icon }: { title: string; desc?: string; icon: IconName }) {
  return (
    <div className="mb-4">
      <h2 className="inline-flex items-center gap-2 text-base font-semibold text-slate-200">
        <Icon name={icon} size={17} className="text-violet-300" />
        {title}
      </h2>
      {desc && <p className="mt-1 text-xs leading-relaxed text-slate-500">{desc}</p>}
    </div>
  )
}

export function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
      <div className="text-[10px] font-semibold tracking-[0.12em] text-slate-500">{label}</div>
      <div className="mt-1 truncate text-lg font-semibold text-slate-200">{value}</div>
      {hint && <div className="mt-0.5 truncate text-[10px] text-slate-600">{hint}</div>}
    </div>
  )
}
