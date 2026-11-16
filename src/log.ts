/**
 * 游玩记录持久化(经本地 dev server 写入 logs/latest-game.jsonl)
 * 每回合自动追加一条,新开局时清空。
 * 用途:随时可把记录交给开发者/AI 排查剧情流程问题。
 */

/** 清空当前局的记录(新开局时调用) */
export async function logClear(): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear' }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 追加一条回合记录(失败静默,不影响游戏) */
export async function logAppend(entry: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/**
 * 记录增量对话流(像聊天记录):每条消息只记一次,含思维链,无冗余
 * 写到 logs/prompts/chat.jsonl,新开局自动清空
 */
export async function logChat(entry: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-chat', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 全流程事件(非 LLM 阶段):写入 logs/flow.jsonl */
export async function flowAppend(entry: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-flow', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 治理中心:追加一条结构化调用记录 */
export async function traceAppend(entry: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-trace', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}

/** 治理中心:清空调用记录(新开局面时由 logClear 一起清) */
export async function traceClear(): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear' }),
    })
  } catch {
    /* 忽略 */
  }
}

/** 治理中心:追加一条回合记录(玩家行动/选项/AP/线索变化) */
export async function turnAppend(entry: Record<string, unknown>): Promise<void> {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'append-turn', entry }),
    })
  } catch {
    /* 记录失败不影响游戏 */
  }
}
