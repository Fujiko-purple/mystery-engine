/**
 * AI 描述文本渲染器
 * 把 AI 正文中的标记转换成 UI 样式:
 * 💬 "..." → 引用(NPC 对话) | 💭 [...] → 内心/直觉 | 🔍 观察 | ⚠️ 警告 | 🎯 关键发现
 */
import type { ReactNode } from 'react'

/** 行内粗体解析 **xxx** → <strong> */
function renderBold(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-bold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return <span key={i}>{part}</span>
  })
}

/**
 * 行内解析:
 * 💬 "..."  → 对话(蓝)
 * "..." / "..." /「...」 → 对话(蓝)——即使 AI 没写 💬 前缀也识别
 * 💭 [...]  → 内心(灰)
 * **粗体**  → 加粗
 */
function inlineParse(line: string): ReactNode[] {
  // 先按对话/内心/普通引号切分,保留分隔符
  const parts = line.split(/(💬\s*"[^"]*"|💭\s*\[[^\]]*\]|[""][^""]*[""]|「[^」]*」)/g)
  return parts.map((part, i) => {
    if (part.startsWith('💬')) {
      return (
        <span key={i} className="text-sky-300 italic">
          {renderBold(part)}
        </span>
      )
    }
    if (part.startsWith('💭')) {
      return (
        <span key={i} className="text-slate-400 italic">
          {renderBold(part)}
        </span>
      )
    }
    // 普通引号包裹的内容(无 💬 前缀)→ 对话色
    if (
      (part.startsWith('"') && part.endsWith('"')) ||
      (part.startsWith('"') && part.endsWith('"')) ||
      (part.startsWith('「') && part.endsWith('」'))
    ) {
      return (
        <span key={i} className="text-sky-300 italic">
          {renderBold(part)}
        </span>
      )
    }
    return <span key={i}>{renderBold(part)}</span>
  })
}

/** 渲染整段 AI 文本(按行 + 行内标记) */
export function renderAiText(text: string): ReactNode[] {
  return text.split('\n').map((line, i) => {
    const trimmed = line.trimStart()
    // 整行前缀 → 专用样式(行内仍解析粗体)
    if (trimmed.startsWith('🎯')) {
      return (
        <p key={i} className="text-amber-400 font-bold">
          {inlineParse(line)}
        </p>
      )
    }
    if (trimmed.startsWith('⚠️')) {
      return (
        <p key={i} className="text-red-400">
          {inlineParse(line)}
        </p>
      )
    }
    if (trimmed.startsWith('🔍')) {
      return (
        <p key={i} className="text-yellow-200 font-semibold">
          {inlineParse(line)}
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
