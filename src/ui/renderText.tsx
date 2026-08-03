/**
 * AI 描述文本渲染器
 * 把 AI 正文中的标记转换成 UI 样式:
 * 💬 "..." → 引用(NPC 对话) | 💭 [...] → 内心/直觉 | 🔍 观察 | ⚠️ 警告 | 🎯 关键发现
 * **粗体** → 加粗 | *斜体* → 弱化/内心语气
 * 解析顺序:先切粗体(粗体块内继续解析引号),再切对话/内心/引号,最后斜体。
 * ——保证 `**「xxx」**` 星号不泄漏、引号仍变色(实测 bug:先切引号会把
 * ** 拆成孤立星号暴露出来)。
 */
import type { ReactNode } from 'react'

/** 行内斜体解析 *xxx* → <em>(弱化/内心语气;单星号,与 ** 粗体区分) */
function renderItalic(text: string, keyBase: number): ReactNode[] {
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

/**
 * 对话/内心/引号解析(粗体已切走,本层不再处理 **):
 * 💬 "..."  → 对话(蓝)
 * "..." / "..." /「...」 → 对话(蓝)——即使 AI 没写 💬 前缀也识别
 * 💭 [...]  → 内心(灰)
 */
function quoteParse(text: string): ReactNode[] {
  const parts = text.split(/(💬\s*"[^"]*"|💭\s*\[[^\]]*\]|[""][^""]*[""]|「[^」]*」)/g)
  return parts.map((part, i) => {
    if (part.startsWith('💬')) {
      return (
        <span key={i} className="text-sky-300 italic">
          {renderItalic(part, i)}
        </span>
      )
    }
    if (part.startsWith('💭')) {
      return (
        <span key={i} className="text-slate-400 italic">
          {renderItalic(part, i)}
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
          {renderItalic(part, i)}
        </span>
      )
    }
    return <span key={i}>{renderItalic(part, i)}</span>
  })
}

/** 行内解析:先切粗体块,粗体块内部继续解析引号/内心(星号不泄漏) */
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
    return quoteParse(part)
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
