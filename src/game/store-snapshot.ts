/**
 * store 的会话快照：把 GameSession 投影成 store 里的 view / history / checkpoints / journal 等字段。
 * 从 store.ts 原样拆出。
 */

import { type GameSession, playerView, truthRevealView } from './runtime/game-controller'
import { journalOf, understandingOf } from './store-process'

/** 「主张已确认、现场反应待补写」：只给界面一个是否存在 + 玩家自己写的对象，不带裁决内容。 */
function reboundPendingOf(session: GameSession): { targetText: string } | null {
  return session.pendingRebound ? { targetText: session.pendingRebound.pending.targetText } : null
}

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
      reboundPending: reboundPendingOf(session),
      truthView: null,
      journal: journalOf(session),
      pendingTurn: null,
    }
  }
}

export function snapshot(session: GameSession) {
  return {
    ...liveSnapshot(session),
    // 乐观回显只存在于内存；任何一次快照（加载/成功/切分支）都由 transcript 接替。
    pendingTurn: null,
  }
}

/**
 * 不碰乐观回显（pendingTurn）的快照：给「当前这局没换、只是同步刷新一下界面」的动作用
 * （改案件名、收起理解卡、揭晓真相……）。用 snapshot 会把刚发出 / 已失败的那条玩家消息抹掉，
 * 生成中改名时气泡会消失、失败后改名「重新生成」入口也没了。
 */
export function liveSnapshot(session: GameSession) {
  return {
    session,
    view: playerView(session),
    history: [...session.transcript],
    checkpoints: [...session.checkpoints],
    pendingUnderstanding: understandingOf(session.pendingVerdict),
    reboundPending: reboundPendingOf(session),
    truthView: truthRevealView(session),
    journal: journalOf(session),
  }
}
