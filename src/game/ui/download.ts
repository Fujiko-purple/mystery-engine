/**
 * 浏览器下载统一的入口。
 *
 * 导出案件 JSON、分支 JSON、运行记录、Markdown 回顾都走这里，
 * 不再每个面板各写一遍 Blob + a.click()。
 */
import { safeFileName } from './format'

export function downloadText(filename: string, content: string, mime = 'application/json;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = safeFileName(filename)
  a.click()
  URL.revokeObjectURL(url)
}
