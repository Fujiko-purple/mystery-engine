/**
 * 难度选择界面
 * 三档难度文案由引擎固定(与提示词一致),AI 不参与。
 */

import { useGameStore, selectState } from '../store'
import type { Difficulty } from '../engine/types'

const OPTIONS: Array<{ d: Difficulty; dot: string; bar: string; desc: string; style: string }> = [
  {
    d: '简单',
    dot: 'bg-green-500',
    bar: 'border-l-green-500/70',
    desc: '线索明显,逻辑链短,NPC 合作,提示主动',
    style: 'border-green-500/40 hover:border-green-400 hover:shadow-[0_0_20px_rgba(34,197,94,0.15)]',
  },
  {
    d: '标准',
    dot: 'bg-yellow-500',
    bar: 'border-l-yellow-500/70',
    desc: '线索需探寻联系,NPC 有所保留,提示偶尔且隐晦',
    style: 'border-yellow-500/40 hover:border-yellow-400 hover:shadow-[0_0_20px_rgba(234,179,8,0.15)]',
  },
  {
    d: '困难',
    dot: 'bg-red-500',
    bar: 'border-l-red-500/70',
    desc: '线索隐蔽,包含误导,NPC 警惕,极少提示',
    style: 'border-red-500/40 hover:border-red-400 hover:shadow-[0_0_20px_rgba(239,68,68,0.15)]',
  },
]

export function DifficultySelect() {
  const state = useGameStore(selectState)
  const busy = useGameStore((s) => s.busy)
  const chooseDifficulty = useGameStore((s) => s.chooseDifficulty)
  const backToSceneSelect = useGameStore((s) => s.backToSceneSelect)

  return (
    <div className="space-y-6">
      {/* 标题:左右金线装饰 */}
      <div className="flex items-center justify-center gap-3">
        <span className="h-px w-10 bg-gradient-to-r from-transparent to-slate-600" />
        <h2 className="text-xl font-semibold tracking-wide text-slate-200">选择调查的难度</h2>
        <span className="h-px w-10 bg-gradient-to-l from-transparent to-slate-600" />
      </div>
      <p className="text-center text-sm text-slate-400">
        已选案件:<span className="text-slate-200">《{state.sceneName}》</span>
      </p>
      <div className="mx-auto max-w-md space-y-3">
        {OPTIONS.map((o) => (
          <button
            key={o.d}
            disabled={busy}
            onClick={() => void chooseDifficulty(o.d)}
            className={`w-full rounded-xl border border-slate-700 border-l-4 bg-slate-900/70 p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-900 disabled:opacity-50 ${o.bar} ${o.style}`}
          >
            <div className="mb-1 flex items-center gap-2 text-lg font-bold text-slate-100">
              <span className={`h-2.5 w-2.5 rounded-full ${o.dot}`} />
              {o.d}
            </div>
            <div className="text-sm text-slate-400">{o.desc}</div>
          </button>
        ))}
      </div>
      {/* 返回重选剧情(纯流程切换,无 AI 调用) */}
      <div className="text-center">
        <button
          onClick={backToSceneSelect}
          disabled={busy}
          className="rounded-lg border border-slate-700 bg-slate-900/60 px-5 py-2 text-sm text-slate-400 transition hover:border-violet-500 hover:text-slate-200 disabled:opacity-50"
        >
          ← 返回重选剧情
        </button>
      </div>
    </div>
  )
}
