/**
 * 状态栏面板:线索列表 + 疑点列表
 * 数据来自引擎状态(结构化),🔔 标记本轮新增,✔️ 标记已解决疑点。
 */

import { useGameStore, selectState } from '../store'
import { CLUE_ICONS } from '../engine/types'
import { Icon } from './Icon'

export function StatusPanel() {
  const state = useGameStore(selectState)

  return (
    <div className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur sm:grid-cols-2">
      {/* 线索 */}
      <div>
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-300">
          <Icon name="key" size={14} className="text-slate-400" />
          已发现线索 <span className="text-xs text-slate-500">({state.clues.length})</span>
        </div>
        {state.clues.length === 0 ? (
          <p className="text-sm text-slate-600">尚未发现任何线索</p>
        ) : (
          /* 证据板:线索卡网格(编号徽标 + 图标 + 文本;关键发现金色描边) */
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {state.clues.map((c, i) => (
              <li
                key={c.id}
                className={`rise-in flex items-start gap-2 rounded-lg border px-2.5 py-2 text-sm leading-relaxed ${
                  c.category === '关键发现'
                    ? 'border-amber-500/60 bg-amber-500/10 font-medium text-amber-200'
                    : c.isKey
                      ? 'border-amber-500/40 bg-amber-500/5 text-amber-200/90'
                      : 'border-slate-700/60 bg-slate-950/50 text-slate-400'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums ${
                    c.isKey ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-slate-600">{CLUE_ICONS[c.category]}</span> {c.text}
                  {c.isKey && (
                    <span className="ml-1 inline-flex items-center gap-0.5 text-[10px] text-amber-500">
                      <Icon name="target" size={10} />
                      {c.category === '关键发现' ? '关键突破' : '关键'}
                    </span>
                  )}
                  {c.isNew && (
                    <span className="ml-1 inline-flex text-amber-400">
                      <Icon name="bell" size={11} />
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 疑点 */}
      <div>
        <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-300">
          <Icon name="help" size={14} className="text-slate-400" />
          待解疑点 <span className="text-xs text-slate-500">({state.suspicions.filter((s) => !s.resolved).length})</span>
        </div>
        {state.suspicions.length === 0 ? (
          <p className="text-sm text-slate-600">暂无明确疑点</p>
        ) : (
          <ul className="grid gap-1.5 sm:grid-cols-2">
            {state.suspicions.map((s, i) => (
              <li
                key={s.id}
                className={`rise-in flex items-start gap-2 rounded-lg border px-2.5 py-2 text-sm leading-relaxed ${
                  s.resolved
                    ? 'border-green-500/30 bg-slate-950/40 text-slate-600 line-through'
                    : 'border-slate-700/60 bg-slate-950/50 text-slate-400'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold tabular-nums ${
                    s.resolved ? 'bg-green-500/15 text-green-500' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  {s.text}
                  {s.resolved && (
                    <span className="ml-1 inline-flex text-green-400">
                      <Icon name="check" size={11} />
                    </span>
                  )}
                  {s.isNew && !s.resolved && (
                    <span className="ml-1 inline-flex text-amber-400">
                      <Icon name="bell" size={11} />
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
