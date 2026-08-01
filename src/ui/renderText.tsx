/**
 * AI 描述文本渲染器
 * 把 AI 正文中的标记转换成 UI 样式:
 * 💬 "..." → 引用(NPC 对话) | 💭 [...] → 内心/直觉 | 🔍 观察 | ⚠️ 警告 | 🎯 关键发现
 */
import type { ReactNode } from 'react'

/** 行内解析 💬 "..." 与 💭 [...] */
function inlineParse(line: string): ReactNode[] {
  // 按标记切分,保留分隔符
  const parts = line.split(/(💬\s*"[^"]*"|💭\s*\[[^\]]*\])/g)
  return parts.map((part, i) => {
    if (part.startsWith('💬')) {
      return (
        <span key={i} className="text-sky-300 italic">
          {part}
        </span>
      )
    }
    if (part.startsWith('💭')) {
      return (
        <span key={i} className="text-slate-400 italic">
          {part}
        </span>
      )
    }
    return <span key={i}>{part}</span>
  })
}

/** 渲染整段 AI 文本(按行 + 行内标记) */
export function renderAiText(text: string): ReactNode[] {
  return text.split('\n').map((line, i) => {
    const trimmed = line.trimStart()
    // 整行前缀 → 专用样式
    if (trimmed.startsWith('🎯')) {
      return (
        <p key={i} className="text-amber-400 font-bold">
          {line}
        </p>
      )
    }
    if (trimmed.startsWith('⚠️')) {
      return (
        <p key={i} className="text-red-400">
          {line}
        </p>
      )
    }
    if (trimmed.startsWith('🔍')) {
      return (
        <p key={i} className="text-yellow-200 font-semibold">
          {line}
        </p>
      )
    }
    return (
      <p key={i} className="leading-relaxed">
        {inlineParse(line)}
      </p>
    )
  })
}
