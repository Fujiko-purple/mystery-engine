/**
 * store 的会话快照：把 GameSession 投影成 store 里的 view / history / checkpoints / journal 等字段。
 * 从 store.ts 原样拆出。
 */

import { type GameSession, playerView, truthRevealView } from './runtime/game-controller'
import { journalOf, understandingOf } from './store-process'

export function safeSnapshot(session: GameSession) {
  try {
    return snapshot(session)
  } catch (error) {
    return {
      session,
      view: null,
      history: [...session.transcript],
      checkpoints: [...session.checkpoints],
      pendingUnderstanding: understandingOf(session.pendingVerdict),
      truthView: null,
      journal: journalOf(session),
      pendingTurn: null,
    }
  }
}

export function snapshot(session: GameSession) {
  return {
    session,
    view: playerView(session),
    history: [...session.transcript],
    checkpoints: [...session.checkpoints],
    pendingUnderstanding: understandingOf(session.pendingVerdict),
    truthView: truthRevealView(session),
    journal: journalOf(session),
    // 乐观回显只存在于内存；任何一次快照（加载/成功/切分支）都由 transcript 接替。
    pendingTurn: null,
  }
}
