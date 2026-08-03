/**
 * 剧情回放弹窗
 * 按时间顺序(最新在上)展示全部历史轮次:玩家动作 + AI 正文 + 奖励/警告。
 * 数据来自 store.history(引擎快照不含,不占上下文)。
 */

import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useGameStore } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'

export function HistoryModal({ onClose }: { onClose: () => void }) {
  const history = useGameStore((s) => s.history)
  const sceneName = useGameStore((s) => s.session.state.sceneName)
  const sceneDesc = useGameStore((s) => s.session.state.sceneDesc)
  const bottomRef = useRef<HTMLDivElement>(null)

  // 打开时滚动到底部(最新)
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'instant' })
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="flex h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <h3 className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
            <Icon name="scroll" size={16} />
            剧情回放({history.length} 轮)
          </h3>
          <button onClick={onClose} className="rounded px-2 py-1 text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={14} className="mr-1 inline-block" />
            关闭
          </button>
        </div>

        {/* 回放列表(时间正序:开场在最上,最新在最下) */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {history.length === 0 && <p className="py-10 text-center text-sm text-slate-600">还没有剧情记录</p>}
          {history.map((h, i) => (
            <div
              key={i}
              className={`rounded-xl border p-4 ${
                h.action ? 'border-slate-800 bg-slate-950/60' : 'border-violet-500/20 bg-violet-500/5'
              }`}
            >
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className={`inline-flex items-center gap-1 ${h.turn > 0 ? 'text-slate-500' : 'text-violet-400'}`}>
                  {h.turn > 0 ? (
                    <>
                      <Icon name="gamepad" size={12} />
                      第 {h.turn} 回合
                      {h.action ? ` · ${h.action.slice(0, 40)}${h.action.length > 40 ? '…' : ''}` : '(动作未记录)'}
                    </>
                  ) : (
                    <>
                      <Icon name="sunrise" size={12} />
                      开场{sceneName ? `:《${sceneName}》` : ''}
                    </>
                  )}
                </span>
                <span className="text-slate-600">#{i + 1}</span>
              </div>
              {/* 开场条目附带你选择的剧情描述(AI 生成的剧情简介) */}
              {h.turn === 0 && sceneDesc && (
                <div className="mb-2 flex gap-1.5 rounded-lg border border-violet-500/20 bg-violet-500/5 px-3 py-2 text-xs leading-relaxed text-slate-400">
                  <Icon name="book-open" size={12} className="mt-0.5 shrink-0 text-violet-400" />
                  <span>{sceneDesc}</span>
                </div>
              )}
              <div className="prose-indent text-sm leading-relaxed text-slate-300">{renderAiText(h.text)}</div>
              {h.reward && <div className="mt-2 text-xs text-amber-400">{h.reward}</div>}
              {h.warning && <div className="mt-1 text-xs text-red-400">{h.warning}</div>}
            </div>
          ))}
          <div ref={bottomRef} />
        </div>
      </div>
    </div>,
    document.body,
  )
}
