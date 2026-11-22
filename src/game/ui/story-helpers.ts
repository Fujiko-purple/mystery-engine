/**
 * 故事流 / 时间线 / 案件回顾共用的小规则（纯函数，便于单测）。
 */
import type { JournalEvent } from '../governance/journal'

/**
 * transcript 的 turnSeq 从开场开始计数（开场 = 1，第一条行动 = 2）；
 * 界面上的「第 N 回合」要显示玩家回合数。正文标题、右侧发言跳转条都走这里，不能各算各的。
 */
export function playerRoundOf(turnSeq: number): number {
  return Math.max(1, turnSeq - 1)
}

export type StoryScrollAction = 'top' | 'bottom' | 'none'

/**
 * 故事流这一次该滚到哪里。
 * - 没有回合在生成、且故事流最多只有开场一条：开场刚落地（条数变了）时回到开头——开场通常比一屏长，
 *   要从第一句读起；之后不再动；
 * - 其余（开场 / 第一回合正在流式输出也在内）：玩家停在底部附近就跟着滚到底，翻上去看旧内容时不打扰。
 *   以前只要 history ≤ 1 就 scrollTop = 0：第一回合生成时 history 仍是 1 条，每来一段流式文本都被拉回顶部，
 *   点「回到最新」也会立刻被拉回去。
 */
export function storyScrollAction(input: {
  historyLength: number
  previousHistoryLength: number
  generating: boolean
  stickToBottom: boolean
}): StoryScrollAction {
  if (input.historyLength <= 1 && !input.generating) {
    return input.previousHistoryLength !== input.historyLength ? 'top' : 'none'
  }
  return input.stickToBottom ? 'bottom' : 'none'
}

/** 结局（后日谈）那一步本身不提供「从这里分支」：分出来的仍是已结束的局。 */
export function canBranchFromStep(stepType: string): boolean {
  return stepType !== 'epilogue'
}

/** 从时间线快照分支时的分支名，与故事流里的命名一致（第 N 轮分支 / 开场分支 / 推理分支）。 */
export function timelineBranchTitle(stepType: string, turnNumber: number): string {
  if (stepType === 'opening') return '开场分支'
  if (stepType === 'reasoning') return '推理复盘分支'
  if (stepType === 'failed_accusation') return '指认之后分支'
  return '第 ' + Math.max(1, turnNumber) + ' 轮分支'
}

/**
 * 案件回顾里的「你选中的卷宗」：只在被回顾的这个案件自己的运行记录里找 scene_select 事件。
 * 先按场景名对上；对不上就取这些记录里最后一次选择（最后选中的那份才是建案用的）；一条都没有返回 null，
 * 由调用方退回蓝图里的场景描述。以前从「当前正在玩的那局」的记录里找、找不到还无条件取第一条，
 * 显示的是另一个案件的卷宗。
 */
export function pickSceneSelectEvent(events: readonly JournalEvent[], sceneName: string): JournalEvent | null {
  const selections = events.filter((event) => event.kind === 'scene_select')
  if (selections.length === 0) return null
  const byName = selections.find((event) => String(event.detail?.sceneName ?? '') === sceneName)
  return byName ?? selections[selections.length - 1]
}
