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
