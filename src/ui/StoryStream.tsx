/**
 * v2 故事流(中栏)
 * - 按时间顺序展示全部回放(history)+ 当前流式正文,正文是主角
 * - 新内容自动贴底;玩家上翻后停止跟随,出现「回到最新」
 * - 复用 store.history / lastText / streamText / sceneImage,不新增状态
 * - 移动端由 GameShell 折叠为单栏
 */

import { useEffect, useRef, useState } from 'react'
import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { renderAiText } from './renderText'
import { SceneImage } from './SceneImage'
import { cx } from './cx'

export function StoryStream() {
  const state = useGameStore(selectState)
  const history = useGameStore((s) => s.history)
  const busy = useGameStore((s) => s.busy)
  const streamText = useGameStore((s) => s.streamText)
  const endingOpen = useGameStore((s) => s.endingOpen)
  const setEndingOpen = useGameStore((s) => s.setEndingOpen)
  const sceneImage = useGameStore((s) => s.sceneImage)
  const requestSceneImage = useGameStore((s) => s.requestSceneImage)
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const [follow, setFollow] = useState(true)

  const ended = state.phase === 'ended'
  const lastHistory = history[history.length - 1]
  /** 历史里还没有的当前正文(正常流程下 history 已含上回合,只有边界情况才渲染) */
  const tailText = state.lastText && lastHistory?.text !== state.lastText ? state.lastText : ''
  const tailAction = tailText ? state.lastAction : ''

  function scrollToBottom(smooth: boolean) {
    const el = scrollRef.current
    if (!el) return
    stickRef.current = true
    setFollow(true)
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
  }

  function handleScroll() {
    const el = scrollRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 96
    stickRef.current = atBottom
    setFollow(atBottom)
  }

  // 新回合 / 流式增量:仅在玩家本来就在底部时跟随,避免抢走阅读位置
  useEffect(() => {
    if (!stickRef.current) return
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [history.length, state.lastText, streamText])

  // 首次进入 v2 / 从移动端其他页签切回时贴底
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold tracking-[0.16em] text-amber-200/90">
            <Icon name="scroll" size={13} className="text-amber-400/80" />
            故事流
          </h2>
          <span className="truncate text-[10px] text-slate-500">{state.sceneName || state.caseName}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2 text-[10px] text-slate-500">
          {state.easterEggs.length > 0 && <span title="剧情彩蛋">🍀</span>}
          {ended ? <span className="text-amber-300">已完结</span> : <span className="tabular-nums">第 {state.turnCount} 回合</span>}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <div
          ref={scrollRef}
          onScroll={handleScroll}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6"
          style={{ scrollBehavior: 'auto' }}
        >
          {ended && !endingOpen && (
            <button
              type="button"
              onClick={() => setEndingOpen(true)}
              className="mb-4 w-full rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm font-semibold text-amber-300 transition hover:bg-amber-500/20"
            >
              <Icon name="scroll" size={16} className="mr-2 inline-block" />
              查看结局(本局已完结,仅可重开新局)
            </button>
          )}

          {state.sceneDesc && (
            <div className="mb-5 rounded-xl border border-amber-500/15 bg-amber-500/5 px-3 py-2 text-[11px] italic leading-relaxed text-amber-100/70">
              <span className="mr-1.5 text-amber-400/70">◆</span>
              {state.sceneDesc}
            </div>
          )}

          {sceneImage.status !== 'idle' && (
            <div className="mb-4">
              <SceneImage img={sceneImage} onRetry={() => void requestSceneImage(sceneImage.scene, sceneImage.prompt, true)} />
            </div>
          )}

          <div className="space-y-6">
            {history.map((entry, index) => (
              <article key={index} className="relative pl-5">
                <span
                  className={cx(
                    'absolute left-0 top-1.5 h-2 w-2 rounded-full ring-2 ring-slate-950',
                    entry.turn === 0 ? 'bg-violet-400/80' : 'bg-amber-400/70',
                  )}
                />
                <div className="mb-1.5 flex min-w-0 items-center gap-2 text-[10px] text-slate-500">
                  <span className={cx('shrink-0 font-semibold', entry.turn === 0 ? 'text-violet-300/80' : 'text-amber-300/70')}>
                    {entry.turn === 0 ? '序章' : '第 ' + entry.turn + ' 回合'}
                  </span>
                  {entry.action && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="truncate text-slate-500">{entry.action}</span>
                    </>
                  )}
                </div>
                <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(entry.text)}</div>
                {entry.reward && <div className="mt-1.5 text-[11px] text-amber-400">{entry.reward}</div>}
                {entry.warning && <div className="mt-1 text-[11px] text-red-400">{entry.warning}</div>}
              </article>
            ))}

            {tailText && (
              <article className="relative pl-5">
                <span className="absolute left-0 top-1.5 h-2 w-2 rounded-full bg-amber-400/70 ring-2 ring-slate-950" />
                <div className="mb-1.5 flex min-w-0 items-center gap-2 text-[10px] text-slate-500">
                  <span className="shrink-0 font-semibold text-amber-300/70">
                    {state.turnCount === 0 ? '序章' : '第 ' + state.turnCount + ' 回合'}
                  </span>
                  {tailAction && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="truncate text-slate-500">{tailAction}</span>
                    </>
                  )}
                </div>
                <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">{renderAiText(tailText)}</div>
              </article>
            )}

            {busy && (
              <article className="relative pl-5">
                <span className="absolute left-0 top-1.5 h-2 w-2 animate-pulse rounded-full bg-violet-400 ring-2 ring-slate-950" />
                <div className="mb-1.5 flex items-center gap-2 text-[10px] text-violet-300/80">
                  <Icon name="brain" size={11} />
                  {streamText ? '正在书写…' : '正在推演…'}
                </div>
                {streamText ? (
                  <div className="cinema-story prose-indent text-[15px] leading-8 text-slate-200">
                    {renderAiText(streamText)}
                    <span className="stream-cursor" aria-hidden="true" />
                  </div>
                ) : (
                  <div className="space-y-2 py-1">
                    <div className="h-3 w-11/12 animate-pulse rounded bg-slate-800/70" />
                    <div className="h-3 w-4/5 animate-pulse rounded bg-slate-800/50" />
                    <div className="h-3 w-2/3 animate-pulse rounded bg-slate-800/40" />
                  </div>
                )}
              </article>
            )}

            {!busy && !tailText && history.length === 0 && (
              <p className="py-10 text-center text-sm text-slate-500">故事尚未开始。</p>
            )}
          </div>
        </div>

        {!follow && (
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="absolute bottom-3 right-3 z-10 rounded-full border border-amber-400/40 bg-slate-950/90 px-3 py-1.5 text-[11px] text-amber-200 shadow-lg backdrop-blur transition hover:bg-amber-500/10"
          >
            ↓ 回到最新
          </button>
        )}
      </div>
    </div>
  )
}
