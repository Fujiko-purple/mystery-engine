/**
 * 一次模型调用的字符统计：只用于治理/过程面板展示，不进入上下文。
 *
 * 运行记录落盘时单条消息会被截断（journal-store 的 MAX_TEXT=6000），
 * 所以调用发生时就把真实字数写进 JournalCall.charStats；这里优先用存下来的数字，
 * 保证「刷新前后 / 跨分支继承前后」的数字可比，并如实标出记录是否被截断。
 */

import type { JournalCall } from '../governance/journal'
import { TOOL_DEFS } from '../engine/tool-defs'
import { JOURNAL_MAX_TEXT } from '../runtime/journal-store'

export interface CallCharStats {
  request: number
  tools: number
  response: number
  total: number
  /** true = 记录里的文字已被落盘截断，真实字数见上面统计 */
  truncated: boolean
}

/** 从一次调用的载荷现算字数（旧记录没有 charStats 时的兜底）。 */
export function recountCallChars(call: JournalCall): { request: number; tools: number; response: number } {
  const count = (value: unknown): number => (typeof value === 'string' ? value.length : 0)
  const request = (call.request?.messages ?? []).reduce((sum, message) => sum + count(message.content), 0)
  // 优先用这次调用真正下发的 Schema：同名工具在不同阶段契约不同（submit_turn）。
  const tools = call.toolSchema
    ? call.toolSchema.length
    : (call.tools ?? []).reduce((sum, name) => {
        const def = TOOL_DEFS.find((item) => item.function.name === name)
        return sum + (def ? JSON.stringify(def.function).length : 0)
      }, 0)
  const response = count(call.response?.content) + count(call.response?.reasoning)
    + (call.response?.toolCalls?.length ? JSON.stringify(call.response.toolCalls).length : 0)
  return { request, tools, response }
}

/** 落盘截断的标记，journal-store 的 text() 会加在末尾。 */
const TRUNCATED_MARK = '…[truncated]'

/** 旧记录没有 charStats，只能靠标记判断这条记录是否被截断过。 */
function hasTruncationMark(call: JournalCall): boolean {
  const marked = (value: unknown): boolean => typeof value === 'string' && value.includes(TRUNCATED_MARK)
  if ((call.request?.messages ?? []).some((message) => marked(message.content))) return true
  return marked(call.response?.content) || marked(call.response?.reasoning)
}

export function callCharStats(call: JournalCall): CallCharStats {
  const actual = recountCallChars(call)
  const stored = call.charStats
  // 记录里存的是调用当时的真实字数；现算值只会因为落盘截断而偏小，两者取大。
  const request = Math.max(stored?.request ?? 0, actual.request)
  const tools = Math.max(stored?.tools ?? 0, actual.tools)
  const response = Math.max(stored?.response ?? 0, actual.response)
  return {
    request,
    tools,
    response,
    total: request + tools + response,
    truncated: actual.request < request || actual.response < response || hasTruncationMark(call),
  }
}

export function callCharsLabel(call: JournalCall): string {
  const stats = callCharStats(call)
  const label = '消息 ' + stats.request + ' / 工具Schema ' + stats.tools + ' / 输出 ' + stats.response + ' 字符'
  // 新记录存了真实字数，数字是对的；只有旧记录（没存字数、又被截断过）需要提醒数字偏小。
  return stats.truncated && !call.charStats ? label + '（旧记录·已截断，字数偏小）' : label
}

/** 记录被落盘截断时给详情面板用的说明；没截断返回 undefined。 */
export function truncatedNotice(call: JournalCall): string | undefined {
  if (!callCharStats(call).truncated) return undefined
  const cap = JOURNAL_MAX_TEXT
  return call.charStats
    ? '这条记录落盘时把超长内容截到了 ' + cap + ' 字：上面的字数是调用当时的真实值，展开的原文不完整。'
    : '这条记录来自更早的版本（当时上限 6000 字、也不存真实字数）：显示的字数偏小，展开的原文也不完整。'
}
