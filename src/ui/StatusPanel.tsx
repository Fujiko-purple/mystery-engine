/**
 * 档案侧栏:已发现线索 + 待解疑点
 * 侧栏紧凑列表:单列、细分隔线、文本两行截断、各自滚动收纳——
 * 线索再多也不挤占主界面;无方框包裹,消除「挖空感」。
 */

import { useEffect, useRef, type ReactNode } from 'react'
import { useSmoothScroll } from './useSmoothScroll'
import { useGameStore, selectState } from '../store'
import { CLUE_ICONS } from '../engine/types'
import { Icon } from './Icon'

export function StatusPanel({ actions }: { actions?: ReactNode }) {
  const state = useGameStore(selectState)
  /** 新线索出现时自动滚动到底部(直观看到更新) */
  const clueListRef = useRef<HTMLUListElement>(null)
  const suspicionListRef = useRef<HTMLUListElement>(null)
  /** 线索/疑点列表惯性滚动(各自独立 lenis) */
  const clueLenis = useSmoothScroll(clueListRef)
  const suspicionLenis = useSmoothScroll(suspicionListRef)

  useEffect(() => {
    const lenis = clueLenis.current
    if (state.clues.some((c) => c.isNew)) {
      if (lenis) lenis.scrollTo(clueListRef.current?.scrollHeight ?? 0)
      else clueListRef.current?.scrollTo({ top: clueListRef.current.scrollHeight })
    }
  }, [state.clues])
  useEffect(() => {
    const lenis = suspicionLenis.current
    if (state.suspicions.some((s) => s.isNew)) {
      if (lenis) lenis.scrollTo(suspicionListRef.current?.scrollHeight ?? 0)
      else suspicionListRef.current?.scrollTo({ top: suspicionListRef.current.scrollHeight })
    }
  }, [state.suspicions])

  return (
    <div className="space-y-4">
      {/* 线索 */}
      <section>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-slate-300">
            <Icon name="key" size={13} className="text-slate-400" />
            已发现线索
            <span className="text-slate-500">({state.clues.length})</span>
          </span>
          {actions}
        </div>
        {state.clues.length === 0 ? (
          <p className="text-xs text-slate-400">尚未发现任何线索</p>
        ) : (
          <ul ref={clueListRef} className="max-h-72 overflow-y-auto pr-1">
            {state.clues.map((c, i) => (
              <li
                key={c.id}
                className={`rise-in flex items-start gap-2 border-b border-slate-800/70 py-1.5 text-xs leading-relaxed transition-transform duration-150 hover:z-10 hover:scale-[1.04] hover:rounded hover:bg-slate-800/40 ${
                  c.isNew
                    ? 'is-new-flash rounded bg-amber-500/15 font-medium text-amber-100'
                    : c.isKey
                      ? 'text-amber-200'
                      : 'text-slate-400'
                }`}
              >
                <span
                  className={`mt-0.5 shrink-0 text-[10px] font-bold tabular-nums ${
                    c.isKey ? 'text-amber-500' : 'text-slate-600'
                  }`}
                >
                  {i + 1}.
                </span>
                <span className="min-w-0">
                  <span className={c.isKey ? '' : 'text-slate-600'}>{CLUE_ICONS[c.category]}</span>{' '}
                  {/* 线索完整显示,不截断——核心信息宁可滚动也不能丢 */}
                  <span>{c.text}</span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    {c.isNew && (
                      <span className="rounded-sm bg-amber-500 px-1 text-[9px] font-bold leading-4 text-slate-900">
                        新
                      </span>
                    )}
                    {c.isKey && (
                      <span className="inline-flex items-center gap-0.5 text-[9px] text-amber-500">
                        <Icon name="target" size={9} />
                        {c.category === '关键发现' ? '关键突破' : '关键'}
                      </span>
                    )}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 疑点 */}
      <section>
        <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-300">
          <Icon name="help" size={13} className="text-slate-400" />
          待解疑点
          <span className="text-slate-500">({state.suspicions.filter((s) => !s.resolved).length})</span>
        </div>
        {state.suspicions.length === 0 ? (
          <p className="text-xs text-slate-400">暂无明确疑点</p>
        ) : (
          <ul ref={suspicionListRef} className="max-h-56 overflow-y-auto pr-1">
            {state.suspicions.map((s, i) => (
              <li
                key={s.id}
                className={`rise-in flex items-start gap-2 border-b border-slate-800/70 py-1.5 text-xs leading-relaxed transition-transform duration-150 hover:z-10 hover:scale-[1.04] hover:rounded hover:bg-slate-800/40 ${
                  s.isNew && !s.resolved
                    ? 'is-new-flash rounded bg-amber-500/15 font-medium text-amber-100'
                    : s.resolved
                      ? 'text-slate-600 line-through'
                      : 'text-slate-400'
                }`}
              >
                <span className="mt-0.5 shrink-0 text-[10px] font-bold tabular-nums text-slate-600">
                  {i + 1}.
                </span>
                <span className="min-w-0">
                  {/* 疑点完整显示,不截断 */}
                  <span>{s.text}</span>
                  <span className="mt-0.5 flex items-center gap-1.5">
                    {s.isNew && !s.resolved && (
                      <span className="rounded-sm bg-amber-500 px-1 text-[9px] font-bold leading-4 text-slate-900">
                        新
                      </span>
                    )}
                    {s.resolved && (
                      <span className="inline-flex text-green-400">
                        <Icon name="check" size={9} />
                      </span>
                    )}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
