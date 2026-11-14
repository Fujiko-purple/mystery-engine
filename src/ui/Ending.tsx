/**
 * 结局卡片(弹窗式):结算后停留在原剧情界面,点开看结局、可关闭复盘
 * 根据结局类型展示:胜利(真相大白)/ 指认失败 / AP 耗尽 / 社交失败
 */

import { createPortal } from 'react-dom'
import { useGameStore, selectState } from '../store'
import { Icon, type IconName } from './Icon'
import { renderAiText } from './renderText'

export function Ending({ onClose }: { onClose: () => void }) {
  const state = useGameStore(selectState)
  const init = useGameStore((s) => s.init)
  const e = state.ending
  if (!e) return null

  const config = {
    win: { icon: 'trophy' as IconName, color: 'text-amber-300', title: '真相大白', desc: '你以严密的推理击穿了迷雾' },
    lose: { icon: 'moon' as IconName, color: 'text-red-300', title: '指认失败', desc: '错误的指控让真凶就此脱身' },
    'ap-exhausted': { icon: 'clock' as IconName, color: 'text-slate-300', title: '行动点耗尽', desc: '时间用尽,谜团仍未解开' },
    'social-fail': { icon: 'door' as IconName, color: 'text-slate-300', title: '社交失败', desc: '所有门都对你关上了' },
  }[e.result]

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700 bg-slate-900 p-8 text-center shadow-2xl">
        <div className="mb-2 flex justify-end">
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} className="mr-1 inline-block" />
            关闭
          </button>
        </div>
        <div className={`mb-3 ${config.color}`}>
          <Icon name={config.icon} size={52} strokeWidth={1.4} />
        </div>
        <h2 className={`mb-1 text-2xl font-bold ${config.color}`}>{e.title}</h2>
        <p className="mb-1 text-sm text-slate-500">{config.desc}</p>
        <div className="mb-6 leading-relaxed text-slate-300">{renderAiText(e.summary)}</div>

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

        <div className="flex justify-center gap-3">
          <button
            onClick={() => void init()}
            className="rounded-lg bg-violet-600 px-8 py-3 font-semibold text-white transition hover:bg-violet-500"
          >
            <Icon name="refresh" size={15} className="mr-1.5 inline-block" />
            再来一局
          </button>
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-6 py-3 font-semibold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
          >
            <Icon name="book-open" size={15} className="mr-1.5 inline-block" />
            回到正文
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
