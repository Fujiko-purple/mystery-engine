/**
 * 剧情回放左抽屉
 * 按时间顺序(最新在上)展示全部历史轮次:玩家动作 + AI 正文 + 奖励/警告。
 * fixed 浮层固定在页面左侧,不遮挡全局——可一边看历史一边看现有剧情/线索/关系。
 * 数据来自 store.history(引擎快照不含,不占上下文)。
 */

import { useEffect, useRef } from 'react'
import { useSmoothScroll } from './useSmoothScroll'
import { createPortal } from 'react-dom'
import { useGameStore } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'

export function HistoryModal({ onClose }: { onClose: () => void }) {
  const history = useGameStore((s) => s.history)
  const caseName = useGameStore((s) => s.session.state.caseName || s.session.state.sceneName)
  const sceneDesc = useGameStore((s) => s.session.state.sceneDesc)
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollLenis = useSmoothScroll(scrollRef)

  // 打开时滚动到底部(最新);用 lenis.scrollTo(scrollIntoView 会被 lenis 每帧拉回顶部)
  useEffect(() => {
    const lenis = scrollLenis.current
    if (lenis) lenis.scrollTo(scrollRef.current?.scrollHeight ?? 0)
    else scrollRef.current?.scrollIntoView({ behavior: 'instant' })
  }, [scrollLenis])

  return createPortal(
    <div className="fixed bottom-24 left-4 top-20 z-30 w-80 max-w-[calc(100vw-2rem)]">
      <div className="paper-frame surface-strong flex h-full flex-col rounded-xl border border-slate-700 shadow-2xl backdrop-blur">
        {/* 头部 */}
        <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2.5">
          <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Icon name="scroll" size={13} />
            剧情回放({history.length} 轮)
          </h3>
          <button onClick={onClose} className="rounded px-1.5 py-0.5 text-xs text-slate-500 transition hover:text-slate-300">
            <Icon name="x" size={13} className="mr-0.5 inline-block" />
            关闭
          </button>
        </div>

        {/* 回放列表(时间正序:开场在最上,最新在最下);overflow-x-hidden 去水平滑块 */}
        <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-3 py-3">
          {history.length === 0 && <p className="py-10 text-center text-sm text-slate-400">还没有剧情记录</p>}
          {history.map((h, i) => (
            <div
              key={i}
              className={`rounded-lg border p-3 ${
                h.action ? 'border-slate-800' : 'border-violet-500/20 bg-violet-500/5'
              }`}
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className={`inline-flex items-center gap-1 ${h.turn > 0 ? 'text-slate-500' : 'text-violet-400'}`}>
                  {h.turn > 0 ? (
                    <>
                      <Icon name="gamepad" size={11} />
                      第 {h.turn} 回合
                      {h.action ? ` · ${h.action.slice(0, 24)}${h.action.length > 24 ? '…' : ''}` : '(动作未记录)'}
                    </>
                  ) : (
                    <>
                      <Icon name="sunrise" size={11} />
                      开场{caseName ? `:《${caseName}》` : ''}
                    </>
                  )}
                </span>
                <span className="text-slate-600">#{i + 1}</span>
              </div>
              {/* 开场条目附带你选择的剧情描述(AI 生成的剧情简介) */}
              {h.turn === 0 && sceneDesc && (
                <div className="mb-1.5 flex gap-1.5 rounded-lg border border-violet-500/20 bg-violet-500/5 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-400">
                  <Icon name="book-open" size={11} className="mt-0.5 shrink-0 text-violet-400" />
                  <span>{sceneDesc}</span>
                </div>
              )}
              <div className="prose-indent text-xs leading-relaxed text-slate-300">{renderAiText(h.text)}</div>
              {h.reward && <div className="mt-1.5 text-[11px] text-amber-400">{h.reward}</div>}
              {h.warning && <div className="mt-1 text-[11px] text-red-400">{h.warning}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  )
}
