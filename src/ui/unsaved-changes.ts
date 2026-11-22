/**
 * 「有没有没保存的修改」登记处（设置里的提示词 / 约束包 / 模型提供商编辑器）。
 *
 * 各面板在 dirty 时登记一句人话（例如「提示词「行动协议」」），卸载或保存后自动撤销；
 * 设置弹窗在关窗、切页签前读一下，有登记就先弹确认，不再静默丢掉玩家改了半天的内容。
 */
import { useEffect } from 'react'

const entries = new Map<string, string>()

/** 登记（label 非空）或撤销（label 为 null / 空串）一处未保存的修改。 */
export function setUnsavedChange(key: string, label: string | null): void {
  if (label) entries.set(key, label)
  else entries.delete(key)
}

/** 当前所有未保存修改的说明（按登记顺序）。 */
export function unsavedChangeLabels(): string[] {
  return [...entries.values()]
}

/** 面板用：dirty 时登记，变干净 / 卸载时撤销。 */
export function useUnsavedChange(key: string, dirty: boolean, label: string): void {
  useEffect(() => {
    setUnsavedChange(key, dirty ? label : null)
    return () => setUnsavedChange(key, null)
  }, [key, dirty, label])
}

/** 「放弃未保存修改」确认框的正文。 */
export function unsavedLeaveMessage(labels: readonly string[], action: string): string {
  const list = labels.length > 0 ? labels.join('、') : '当前页面'
  return list + '还有没保存的修改。' + action + '会丢掉这些修改，确定吗？'
}
