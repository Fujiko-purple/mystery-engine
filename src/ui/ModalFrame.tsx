/**
 * 弹窗通用外壳:打开丝滑弹出(弹性 overshoot)、关闭丝滑收回(动画播完再卸载)
 * 父级用 open 受控渲染(不再 {open && <X/>} 条件挂载),关闭时内部延迟卸载避免动画被截断。
 * 统一走 createPortal 到 body,规避 sticky HUD 裁半的坑。
 */

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

export function ModalFrame({
  open,
  cardClass,
  onClose,
  children,
  zClass = 'z-50',
}: {
  /** 是否显示(受控);true→弹出,false→收回动画后卸载 */
  open: boolean
  /** 卡片样式(含宽度/圆角/背景,调用方决定) */
  cardClass: string
  /** 点击卡片外区域(backdrop)关闭 */
  onClose: () => void
  children: React.ReactNode
  /** 层级(嵌套弹窗用):默认 z-50 */
  zClass?: string
}) {
  const [rendered, setRendered] = useState(open)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (open) {
      setRendered(true)
      setClosing(false)
    } else if (rendered) {
      setClosing(true)
      const t = setTimeout(() => {
        setRendered(false)
        setClosing(false)
      }, 190) // 与 CSS 动画时长匹配:播完再卸载
      return () => clearTimeout(t)
    }
  }, [open, rendered])

  if (!rendered) return null
  return createPortal(
    <div
      className={`modal-bg ${closing ? 'modal-bg-out' : ''} fixed inset-0 ${zClass} flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm`}
      onClick={onClose}
      title="点击外部关闭"
    >
      <div className={`modal-card ${closing ? 'modal-card-out' : ''} ${cardClass}`} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  )
}
