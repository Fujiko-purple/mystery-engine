/**
 * 档案库弹窗:查看所有已归档结局(只含走到结局的故事)
 * 列表 → 点击展开详情(真相 + 完整剧情回放)
 */

import { useState } from 'react'
import { useGameStore } from '../store'
import { renderAiText } from './renderText'
import type { ArchiveEntry } from '../archive'

/** 结局类型配色 */
const RESULT_STYLE: Record<string, { icon: string; color: string }> = {
  win: { icon: '🏆', color: 'text-amber-300' },
  lose: { icon: '🌑', color: 'text-red-300' },
  'ap-exhausted': { icon: '⏳', color: 'text-slate-300' },
  'social-fail': { icon: '🚪', color: 'text-slate-300' },
}

export function ArchiveModal({ onClose }: { onClose: () => void }) {
  const archive = useGameStore((s) => s.archive)
  const [selected, setSelected] = useState<ArchiveEntry | null>(null)

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h3 className="font-semibold text-slate-200">📚 档案库({archive.length} 个完结案件)</h3>
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            ✕ 关闭
          </button>
        </div>

        {selected ? (
          /* 详情视图 */
          <div className="flex-1 overflow-y-auto px-5 py-4">
            <button onClick={() => setSelected(null)} className="mb-3 text-xs text-violet-400 hover:underline">
              ← 返回列表
            </button>
            <div className="mb-2 flex items-center gap-3">
              <span className="text-3xl">{RESULT_STYLE[selected.result]?.icon ?? '📜'}</span>
              <div>
                <div className="text-lg font-bold text-slate-100">《{selected.sceneName}》</div>
                <div className="text-xs text-slate-500">
                  {selected.date} · {selected.difficulty} · {selected.turns} 回合 · 线索 {selected.clues}(关键 {selected.keyClues})
                </div>
              </div>
            </div>
            <div className="mb-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-300">
              <div className={`mb-2 font-semibold ${RESULT_STYLE[selected.result]?.color ?? ''}`}>
                {RESULT_STYLE[selected.result]?.icon} {selected.title}
              </div>
              {renderAiText(selected.summary)}
            </div>
            <div className="mb-2 text-sm font-semibold text-slate-400">📜 剧情回放</div>
            <div className="space-y-3">
              {selected.history.map((h, i) => (
                <div key={i} className={`rounded-lg border p-3 ${h.action ? 'border-slate-800 bg-slate-950/40' : 'border-violet-500/20 bg-violet-500/5'}`}>
                  <div className="mb-1 text-xs text-slate-500">
                    {h.action ? `第 ${h.turn} 回合 · ${h.action.slice(0, 40)}` : '开场'}
                  </div>
                  <div className="text-sm leading-relaxed text-slate-300">{renderAiText(h.text)}</div>
                  {h.reward && <div className="mt-1 text-xs text-amber-400">{h.reward}</div>}
                  {h.warning && <div className="mt-1 text-xs text-red-400">{h.warning}</div>}
                </div>
              ))}
            </div>
          </div>
        ) : (
          /* 列表视图 */
          <div className="flex-1 space-y-2 overflow-y-auto px-5 py-4">
            {archive.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-600">
                还没有完结的案件。去玩一局,走到结局后故事会自动归档到这里。
              </p>
            )}
            {archive.map((a) => (
              <button
                key={a.id}
                onClick={() => setSelected(a)}
                className="w-full rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-left transition hover:border-violet-500/50"
              >
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-slate-100">
                    {RESULT_STYLE[a.result]?.icon} 《{a.sceneName}》
                  </div>
                  <span className="text-xs text-slate-500">{a.date}</span>
                </div>
                <div className="mt-1 flex gap-4 text-xs text-slate-500">
                  <span>{a.difficulty}</span>
                  <span className={RESULT_STYLE[a.result]?.color}>{a.title}</span>
                  <span>{a.turns} 回合</span>
                  <span>线索 {a.clues}</span>
                </div>
                <div className="mt-2 line-clamp-2 text-xs text-slate-500">{a.summary}</div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
