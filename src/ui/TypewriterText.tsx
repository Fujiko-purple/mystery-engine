/**
 * 打字机正文组件
 * 新正文到达时逐字展开(带闪烁光标),点击立即显示全文。
 *
 * 实现纪律(与引擎解耦的关键):
 * - 只做「显示层动画」:state.lastText 消息源不动,回放/存档/日志读的是引擎消息
 * - 打字机期间的截断只影响本轮视觉,点击后完整渲染,复制粘贴可得全文
 * - 尊重 prefers-reduced-motion:减弱动效用户直接显示全文
 */

import { useEffect, useRef, useState } from 'react'
import { renderAiText } from './renderText'

/** 打字速度:每 tick 步进的字符数(中文叙事,~30 字/秒,点击可跳过) */
const STEP = 2
const TICK_MS = 30

/** 用户系统是否设置了「减弱动效」(一次计算,运行时不变化) */
const prefersReducedMotion =
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function TypewriterText({ text, className }: { text: string; className?: string }) {
  /** 已显示的字符数 */
  const [visible, setVisible] = useState(0)
  /** 全文已显示/用户点击跳过 */
  const [done, setDone] = useState(false)
  const timerRef = useRef<number | null>(null)

  // 新正文到达:重置打字进度
  useEffect(() => {
    setVisible(0)
    setDone(false)
  }, [text])

  // 打字推进
  useEffect(() => {
    if (done || prefersReducedMotion) return
    if (visible >= text.length) {
      setDone(true)
      return
    }
    timerRef.current = window.setTimeout(() => setVisible((v) => v + STEP), TICK_MS)
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [visible, done, text])

  // 卸载时清理定时器
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const full = done || prefersReducedMotion || visible >= text.length
  return (
    <div
      className={className}
      onClick={() => setDone(true)}
      title={full ? undefined : '点击显示全部'}
    >
      {renderAiText(full ? text : text.slice(0, visible))}
      {!full && <span className="inline-block animate-pulse text-amber-400">▌</span>}
    </div>
  )
}
