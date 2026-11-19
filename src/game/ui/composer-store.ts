import { create } from 'zustand'

/**
 * 输入框草稿（UI 私有状态，不进游戏存档）。
 *
 * 证据卡「引用」、人物「询问」、选项「✎」都要把一句话塞进同一个输入框，
 * 所以草稿不能再留在 Dock 组件内部。focusSignal 只用来让输入框抢焦点。
 */
interface ComposerStore {
  draft: string
  focusSignal: number
  setDraft(text: string): void
  fill(text: string): void
  clear(): void
}

export const useComposerStore = create<ComposerStore>((set) => ({
  draft: '',
  focusSignal: 0,
  setDraft(draft) {
    set({ draft })
  },
  fill(text) {
    set((state) => ({ draft: text, focusSignal: state.focusSignal + 1 }))
  },
  clear() {
    set({ draft: '' })
  },
}))
