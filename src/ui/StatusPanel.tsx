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
          <ul className="space-y-1.5">
            {state.clues.map((c) => (
              <li
                key={c.id}
                className={`rise-in rounded border-l-2 px-2 py-1 text-sm leading-relaxed ${
                  c.category === '关键发现'
                    ? 'border-amber-500/70 bg-amber-500/15 font-medium text-amber-200'
                    : c.isKey
                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-200'
                      : 'border-slate-700/60 text-slate-400'
                }`}
              >
                {CLUE_ICONS[c.category]} {c.text}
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
          <ul className="space-y-1.5">
            {state.suspicions.map((s) => (
              <li
                key={s.id}
                className={`rise-in rounded border-l-2 px-2 py-1 text-sm leading-relaxed ${
                  s.resolved
                    ? 'border-green-500/40 text-slate-600 line-through'
                    : 'border-slate-700/60 text-slate-400'
                }`}
              >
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
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
