/**
 * AI 描述文本渲染器
 * 把 AI 正文中的标记转换成 UI 样式:
 * 💬 "..." → 引用(NPC 对话) | 💭 [...] → 内心/直觉 | 🔍 观察 | ⚠️ 警告 | 🎯 关键发现
 * **粗体** → 加粗 | *斜体* → 弱化/内心语气
 * 解析顺序:先切粗体 → 再切斜体(斜体优先于引号,否则 *「存放」* 会被引号拆开星号不成对)
 * → 非斜体段切引号(引号段内部再只处理斜体,不递归切引号)。
 */
import type { ReactNode } from 'react'

/** 只处理斜体(用于引号段内部,不再切引号避免递归) */
function renderItalicOnly(text: string, keyBase: number): ReactNode[] {
  const parts = text.split(/(\*[^*\n]+\*)/g)
  return parts.map((part, j) => {
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={`${keyBase}-${j}`} className="italic text-slate-400">
          {part.slice(1, -1)}
        </em>
      )
    }
    return <span key={`${keyBase}-${j}`}>{part}</span>
  })
}

/** 引号/内心/对话解析(斜体已由上层 renderItalic 先处理,非引号段不再处理斜体) */
function quoteParse(text: string, keyBase = 0): ReactNode[] {
  const parts = text.split(/(💬\s*"[^"]*"|💭\s*\[[^\]]*\]|[""][^""]*[""]|「[^」]*」)/g)
  return parts.map((part, i) => {
    if (part.startsWith('💬')) {
      return (
        <span key={`q-${keyBase}-${i}`} className="text-sky-300 italic">
          {renderItalicOnly(part, keyBase + i)}
        </span>
      )
    }
    if (part.startsWith('💭')) {
      return (
        <span key={`q-${keyBase}-${i}`} className="text-slate-400 italic">
          {renderItalicOnly(part, keyBase + i)}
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
        <span key={`q-${keyBase}-${i}`} className="text-sky-300 italic">
          {renderItalicOnly(part, keyBase + i)}
        </span>
      )
    }
    return <span key={`q-${keyBase}-${i}`}>{part}</span>
  })
}

/** 斜体优先解析:斜体段整段弱化,非斜体段继续引号解析(保证 *「存放」* 不被引号拆开) */
function renderItalic(text: string, keyBase = 0): ReactNode[] {
  const parts = text.split(/(\*[^*\n]+\*)/g)
  return parts.map((part, j) => {
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={`i-${keyBase}-${j}`} className="italic text-slate-400">
          {part.slice(1, -1)}
        </em>
      )
    }
    return quoteParse(part, keyBase + j * 1000)
  })
}

/** 行内解析:先切粗体块,粗体块内部继续解析引号;非粗体段斜体优先(星号不泄漏) */
function inlineParse(line: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*\n]+\*\*)/g)
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-bold text-slate-100">
          {quoteParse(part.slice(2, -2))}
        </strong>
      )
    }
    return renderItalic(part, i)
  })
}

/**
 * 行级前缀 → 专用样式(行内仍解析标记)
 * no-indent:带标记的行不做首行缩进;对话/内心用左竖线分隔,观察/警告/关键发现用底色块
 */
function lineClass(trimmed: string): string {
  if (trimmed.startsWith('🎯')) return 'no-indent my-1 rounded-md bg-amber-500/10 px-2 py-1 font-bold text-amber-300'
  if (trimmed.startsWith('⚠️')) return 'no-indent my-1 rounded-md bg-red-500/10 px-2 py-1 text-red-300'
  if (trimmed.startsWith('🔍')) return 'no-indent my-1 border-l-2 border-yellow-500/60 pl-3 font-semibold text-yellow-200'
  /* 对话台词卡:浅蓝底纹 + 左侧粗竖线 + 圆角(阅读层次) */
  if (trimmed.startsWith('💬')) return 'no-indent my-1.5 rounded-r-lg border-l-[3px] border-sky-500/60 bg-sky-500/10 py-1.5 pl-3 pr-2 italic text-sky-300'
  if (trimmed.startsWith('💭')) return 'no-indent my-1 pl-3 italic text-slate-400'
  return 'leading-relaxed'
}

/** 渲染整段 AI 文本(按行 + 行内标记) */
export function renderAiText(text: string): ReactNode[] {
  return text.split('\n').map((line, i) => {
    const trimmed = line.trimStart()
    return (
      <p key={i} className={lineClass(trimmed)}>
        {inlineParse(line)}
      </p>
    )
  })
}
