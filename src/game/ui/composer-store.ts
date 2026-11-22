import { create } from 'zustand'

/**
 * 输入框草稿（UI 私有状态，不进游戏存档）。
 *
 * 证据卡「引用」、人物「询问」、选项「✎」都要把一句话塞进同一个输入框，
 * 所以草稿不能再留在 Dock 组件内部。focusSignal 只用来让输入框抢焦点。
 *
 * 草稿按「案件:分支」分槽：切到别的案件或分支时，这边写了一半的话先收起来、换上那边的，
 * 切回来再还原——以前只在案件名变化时清空，同一案件里换分支，半句话会跟到另一条分支上。
 *
 * 填入（fill）不再整段覆盖玩家已经写好的草稿：见 mergeFill。
 */
interface ComposerStore {
  draft: string
  focusSignal: number
  /** 当前草稿属于哪一局（`caseInstanceId:branchId`）。 */
  scope: string
  /** 其它局收起来的草稿。 */
  parked: Record<string, string>
  /** 上一次由 fill 填进来的原文；草稿没被玩家改过时，再次 fill 直接替换。 */
  lastFilled: string
  setDraft(text: string): void
  fill(text: string): void
  clear(): void
  /** 换到另一局：收起当前草稿，换上那一局的草稿（没有就是空）。 */
  switchScope(scope: string): void
}

/**
 * 「填入输入框」的合并规则：
 * - 草稿为空，或草稿就是上一次填进来、玩家没改过的那句：直接换成新的（连按 1、2 选项是换选项，不是叠加）；
 * - 草稿里已经包含这句：不重复追加；
 * - 玩家自己写了内容：把新的一句追加在后面（用「；」隔开），不再整段覆盖。
 */
export function mergeFill(draft: string, lastFilled: string, text: string): string {
  const current = draft.trim()
  if (!current || (lastFilled && draft === lastFilled)) return text
  if (current.includes(text.trim())) return draft
  const separator = /[；;，,。.！!？?：:]$/.test(current) ? '' : '；'
  return current + separator + text
}

export const useComposerStore = create<ComposerStore>((set) => ({
  draft: '',
  focusSignal: 0,
  scope: '',
  parked: {},
  lastFilled: '',
  setDraft(draft) {
    set({ draft })
  },
  fill(text) {
    set((state) => {
      const draft = mergeFill(state.draft, state.lastFilled, text)
      return { draft, lastFilled: draft === text ? text : state.lastFilled, focusSignal: state.focusSignal + 1 }
    })
  },
  clear() {
    set({ draft: '', lastFilled: '' })
  },
  switchScope(scope) {
    set((state) => {
      if (state.scope === scope) return {}
      const parked = { ...state.parked }
      if (state.draft) parked[state.scope] = state.draft
      else delete parked[state.scope]
      const draft = parked[scope] ?? ''
      delete parked[scope]
      return { scope, parked, draft, lastFilled: '' }
    })
  },
}))
