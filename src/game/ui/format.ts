/**
 * UI 展示用格式化：时间、日期、耗时。
 *
 * 之前时间格式散在 ProcessPanel（clockOf）、TimelineParts、ArchiveModal、SettingsPanels，
 * 各写一遍 toLocaleString，语言与精度还容易不一致。
 */
export { formatDuration } from '../governance/journal'

function toDate(value: string | number): Date {
  return new Date(value)
}

/** 时:分:秒 —— 过程条目「开始 12:03:44」用。 */
export function formatClock(value: string | number): string {
  const date = toDate(value)
  if (Number.isNaN(date.getTime())) return String(value)
  const pad = (part: number) => String(part).padStart(2, '0')
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}

/** 时:分 —— 时间线快照等窄位置用。 */
export function formatTimeOfDay(value: string | number): string {
  const date = toDate(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

/** 本地日期+时间 —— 案件列表、悬浮说明用。 */
export function formatDateTime(value: string | number): string {
  const date = toDate(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN')
}

/** 文件名安全化：导出 JSON / Markdown 时统一过滤非法字符。 */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_')
}
