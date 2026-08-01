/**
 * 结局结算界面
 * 根据结局类型展示:胜利(真相大白)/ 指认失败 / AP 耗尽 / 社交失败
 */

import { useGameStore, selectState } from '../store'
import { renderAiText } from './renderText'

export function Ending() {
  const state = useGameStore(selectState)
  const init = useGameStore((s) => s.init)
  const e = state.ending
  if (!e) return null

  const config = {
    win: { icon: '🏆', color: 'text-amber-300', title: '真相大白', desc: '你以严密的推理击穿了迷雾' },
    lose: { icon: '🌑', color: 'text-red-300', title: '指认失败', desc: '错误的指控让真凶就此脱身' },
    'ap-exhausted': { icon: '⏳', color: 'text-slate-300', title: '行动点耗尽', desc: '时间用尽,谜团仍未解开' },
    'social-fail': { icon: '🚪', color: 'text-slate-300', title: '社交失败', desc: '所有门都对你关上了' },
  }[e.result]

  return (
    <div className="mx-auto max-w-2xl rounded-2xl border border-slate-700 bg-slate-900/70 p-8 text-center backdrop-blur">
      <div className="mb-3 text-6xl">{config.icon}</div>
      <h2 className={`mb-1 text-2xl font-bold ${config.color}`}>{e.title}</h2>
      <p className="mb-1 text-sm text-slate-500">{config.desc}</p>
      <p className="mb-6 leading-relaxed text-slate-300">{renderAiText(e.summary)}</p>

      <div className="mb-8 flex justify-center gap-8 text-sm text-slate-400">
        <div>
          <div className="text-2xl font-bold text-slate-200">{e.stats.turnCount}</div>
          <div className="text-xs">回合数</div>
        </div>
        <div>
          <div className="text-2xl font-bold text-slate-200">{e.stats.cluesFound}</div>
          <div className="text-xs">线索</div>
        </div>
        <div>
          <div className="text-2xl font-bold text-amber-300">{e.stats.keyCluesFound}</div>
          <div className="text-xs">关键线索</div>
        </div>
      </div>

      <button
        onClick={() => void init()}
        className="rounded-lg bg-violet-600 px-8 py-3 font-semibold text-white transition hover:bg-violet-500"
      >
        🔄 再来一局
      </button>
    </div>
  )
}
