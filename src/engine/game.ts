/**
 * 回合控制器 —— 引擎的「大脑」
 * 职责:组装消息(规则+快照+历史)、驱动 AI 工具调用循环、维护会话。
 * 每个玩家动作 = 一次 runTurn:请求 → 执行工具 → 再请求 → ... → 直到 AI 给出最终文本。
 */

import { applyTool, clearTurnFlags, createInitialState } from './state'
import { buildSystemPrompt } from './prompt'
import { TOOLS } from './tools'
import { chatCompletion, type LlmMessage } from './llm'
import type { GameState, Difficulty, ToolCall } from './types'
import { CLUE_ICONS } from './types'

/** 单回合内工具调用循环上限(防死循环) */
const MAX_TOOL_ROUNDS = 5
/** 发送给 AI 的历史条数上限(滑动窗口,控制上下文) */
const HISTORY_LIMIT = 12

/** 会话:引擎状态 + 消息历史 */
export interface GameSession {
  state: GameState
  messages: LlmMessage[]
}

/** 新建会话 */
export function newSession(): GameSession {
  return { state: createInitialState(), messages: [] }
}

/**
 * 状态快照 → 紧凑文本(给 AI 的只读权威数据)
 * 线索/疑点带编号 [N],供 add_link / resolve_suspicion 引用
 */
function buildSnapshot(state: GameState): string {
  const lines: string[] = []
  lines.push('【当前游戏状态】(只读权威数据,编号供工具引用)')
  lines.push(
    `场景: ${state.sceneName || '未定'}${state.difficulty ? ` | 难度: ${state.difficulty}` : ''} | 回合: ${state.turnCount}`,
  )
  lines.push(`行动点: ${state.ap}/${state.maxAp} | 负面影响: ${state.negativeImpacts}/${state.maxNegativeImpacts}`)

  if (state.clues.length) {
    lines.push('已发现线索:')
    for (const [i, c] of state.clues.entries()) {
      lines.push(`[${i + 1}] ${CLUE_ICONS[c.category]} ${c.category}: ${c.text}${c.isKey ? ' (关键)' : ''}`)
    }
  }
  if (state.suspicions.length) {
    lines.push('待解疑点:')
    for (const [i, s] of state.suspicions.entries()) {
      lines.push(`[${i + 1}] ❓ ${s.text}${s.resolved ? ' (已解决)' : ''}`)
    }
  }
  if (state.clueLinks.length) {
    lines.push('已知线索关系:')
    const byId = new Map(state.clues.map((c) => [c.id, c]))
    for (const l of state.clueLinks) {
      const a = byId.get(l.fromId)
      const b = byId.get(l.toId)
      if (!a || !b) continue
      lines.push(`[${state.clues.indexOf(a) + 1}] ${l.relation} [${state.clues.indexOf(b) + 1}]${l.note ? ` (${l.note})` : ''}`)
    }
  }
  return lines.join('\n')
}

/**
 * 历史裁剪(滑动窗口)
 * 关键:tool 消息必须紧跟其前导 assistant(tool_calls) 消息,裁剪不能把链截断,
 * 否则会产生「孤儿 tool 消息」,API 会拒绝(400)。
 */
function trimHistory(session: GameSession): void {
  const msgs = session.messages
  let cut = Math.max(0, msgs.length - HISTORY_LIMIT)
  for (;;) {
    const at = msgs[cut]
    if (!at) break
    if (at.role === 'tool') {
      // 切割点落在 tool 消息上:向前找到其前导 assistant(tool_calls) 并整体保留
      let j = cut - 1
      while (j >= 0 && msgs[j].role !== 'assistant') j--
      if (j >= 0 && msgs[j].tool_calls) {
        cut = j
        continue
      }
      cut++ // 数据异常:找不到前导,丢弃该孤儿消息
      continue
    }
    break // 普通消息或 assistant(无 tool_calls):安全切割点
  }
  session.messages = msgs.slice(cut)
}

/** 组装发送给 AI 的消息:规则 + 快照 + 滑动窗口历史 */
function buildMessages(session: GameSession): LlmMessage[] {
  trimHistory(session)
  return [
    { role: 'system', content: buildSystemPrompt() },
    { role: 'user', content: buildSnapshot(session.state) },
    ...session.messages,
  ]
}

/**
 * 核心回合循环:发送 → 执行工具 → 回传结果 → 再发送,直到无工具调用
 */
async function runTurn(session: GameSession, userContent: string): Promise<GameState> {
  session.messages.push({ role: 'user', content: userContent })
  let finalText = ''

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const { content, toolCalls } = await chatCompletion(buildMessages(session), TOOLS)

    if (toolCalls.length > 0) {
      // 1. 回传 assistant 消息(含原始 tool_calls,API 要求)
      session.messages.push({ role: 'assistant', content, tool_calls: toolCalls.map((t) => t.raw) })
      // 2. 逐个执行工具,结果作为 tool 消息回传
      for (const call of toolCalls) {
        const { state, result } = applyTool(session.state, call)
        session.state = state
        session.messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: result.ok ? (result.feedback ?? '已执行') : `执行失败: ${result.error}`,
        })
      }
      continue // 进入下一轮请求(AI 看到工具结果后继续)
    }

    // 3. 无工具调用 → 这是最终回复
    finalText = content ?? ''
    session.messages.push({ role: 'assistant', content: finalText })
    session.state = clearTurnFlags({ ...session.state, lastText: finalText })
    return session.state
  }

  // 超限保护:兜底用最后一次正文
  session.state = clearTurnFlags({ ...session.state, lastText: finalText || '(AI 未产生有效回复,请重试)' })
  return session.state
}

/* ---------------- 对外入口 ---------------- */

/** 开局:请求三个场景选项 */
export function requestSceneOptions(session: GameSession): Promise<GameState> {
  return runTurn(session, '【开局】请调用 set_scene_options 提供三个类型各异、时代/文化/地点/玩家身份显著不同的场景选项。')
}

/** 玩家选定场景 */
export function selectScene(session: GameSession, sceneIndex: number): Promise<GameState> {
  const scene = session.state.sceneOptions[sceneIndex - 1]
  return runTurn(
    session,
    `【选择场景】玩家选择了场景 ${sceneIndex}:「${scene?.name ?? ''}」。请生成一段氛围感强的开场描述,并做好开局准备。`,
  )
}

/** 玩家选定难度后正式开局 */
export function startGame(session: GameSession, difficulty: Difficulty): Promise<GameState> {
  return runTurn(
    session,
    `【开局】玩家选择了难度:${difficulty}。请调用 start_game 开始游戏,并生成开场:初始环境描写(含第一个可观察的线索)、1-2 个主要疑点、第一组行动选项。`,
  )
}

/** 常规回合:玩家选择选项或自由行动 */
export function playerAction(session: GameSession, actionText: string): Promise<GameState> {
  return runTurn(session, `【行动】玩家:${actionText}`)
}

/** 进入思维殿堂(AI 列出矛盾并询问假说) */
export function mindPalaceOpen(session: GameSession): Promise<GameState> {
  return runTurn(session, '【思维殿堂】玩家进入思维殿堂整理思路。请列出当前 2-3 个核心矛盾或断裂的逻辑链,并询问玩家的核心假说。')
}

/** 思维殿堂:玩家提交推理 */
export function mindPalaceSubmit(session: GameSession, hypothesis: string): Promise<GameState> {
  return runTurn(session, `【思维殿堂】玩家的推理:${hypothesis}。请评估并调用 feedback_mind_palace 反馈。`)
}

/** 最终指控 */
export function accuse(session: GameSession, accusation: string): Promise<GameState> {
  return runTurn(session, `【最终指控】玩家指认:${accusation}。请按凶手/手法/决定性证据三要素判定,调用 accuse。`)
}

/** 切换场景 */
export function switchScene(session: GameSession): Promise<GameState> {
  return runTurn(session, '【切换场景】玩家请求切换场景。请调用 set_scene_options 提供三个全新的场景选项(游戏状态将自动重置)。')
}

/** 发送内部提示(如 AI 需要玩家配合的元动作),导出供调试 */
export { buildSnapshot, runTurn }
export type { ToolCall }
