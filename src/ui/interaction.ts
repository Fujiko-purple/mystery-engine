/**
 * 键盘 / 弹窗交互的通用小工具（纯函数为主，DOM 相关的都先判 document 是否存在）。
 *
 * - isComposingKey：输入法组字中按的 Enter / 数字键不算提交（macOS 与部分输入法组字时 key 仍是 Enter）。
 * - shouldCloseFromBackdrop：只有 mousedown 和 click 都落在遮罩本身上才关窗；
 *   在卡片里按下、拖到遮罩上松开（拖选文字）时 click 的目标是两者的公共祖先（遮罩），以前会误关窗。
 * - 弹窗层标记：ModalFrame / ConfirmDialog 的遮罩带 `data-modal-layer`，全局快捷键据此判断「有没有弹窗开着」
 *   以及「自己是不是最上层」。
 */

/** React 的 KeyboardEvent（有 nativeEvent）或原生 KeyboardEvent 都可以传进来。 */
export interface ComposingKeyLike {
  isComposing?: boolean
  keyCode?: number
  nativeEvent?: { isComposing?: boolean; keyCode?: number }
}

/** 输入法正在组字：这次按键属于输入法，不能当成提交 / 快捷键。 */
export function isComposingKey(event: ComposingKeyLike): boolean {
  if (event.isComposing || event.nativeEvent?.isComposing) return true
  return event.keyCode === 229 || event.nativeEvent?.keyCode === 229
}

/**
 * 遮罩点击是否应该关窗：按下时的目标与 click 的目标都必须是遮罩本身。
 * `downTarget` 是 mousedown 时记下的 event.target（没按在遮罩上就传 null）。
 */
export function shouldCloseFromBackdrop(downTarget: unknown, clickTarget: unknown, backdrop: unknown): boolean {
  return backdrop != null && downTarget === backdrop && clickTarget === backdrop
}

/** 所有弹窗遮罩都带这个属性；值是弹窗自己的标识（可为空字符串）。 */
export const MODAL_LAYER_ATTR = 'data-modal-layer'

function modalLayers(): Element[] {
  if (typeof document === 'undefined') return []
  return Array.from(document.querySelectorAll('[' + MODAL_LAYER_ATTR + ']'))
}

/** 当前是否有任何弹窗开着（含确认框、设置、核验面板）。 */
export function hasOpenModalLayer(): boolean {
  return modalLayers().length > 0
}

/**
 * 最上层弹窗的标识（没有弹窗返回 null）。
 * 弹窗都 portal 到 body 末尾，后打开的排在后面；确认框 z-index 最高，同样是最后挂上去的。
 */
export function topModalLayerId(): string | null {
  const layers = modalLayers()
  const top = layers[layers.length - 1]
  return top ? top.getAttribute(MODAL_LAYER_ATTR) ?? '' : null
}
