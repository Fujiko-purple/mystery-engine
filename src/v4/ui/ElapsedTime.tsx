import { useEffect, useState } from 'react'

function formatElapsed(seconds: number): string {
  if (seconds < 60) return seconds.toFixed(1) + 's'
  const total = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return minutes + ':' + String(rest).padStart(2, '0')
}

/** 生成过程计时器：只跟当前 running 阶段，不写状态。 */
export function ElapsedTime({ startedAt, className }: { startedAt?: number; className?: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (startedAt == null) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 200)
    return () => window.clearInterval(timer)
  }, [startedAt])
  if (startedAt == null) return null
  return <span className={(className ?? '') + ' tabular-nums'} title="从当前阶段开始计时">{formatElapsed(Math.max(0, (now - startedAt) / 1000))}</span>
}
