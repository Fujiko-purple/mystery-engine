/**
 * AI 操作记录。
 *
 * 一次可重放的操作 = 标签 + 阶段 + 当前分支的重试入口 +（可选）分叉重生成入口。
 * 真正的“调用”仍由 game-controller 执行；这里只保存 UI/失败恢复所需的最小元数据。
 */
export interface AiOperation {
  id: string
  label: string
  stage: string
  /** 过程面板短标签（换一批 / 重写开场 / 重新生成）；普通调用缺省。 */
  tag?: string
  /** 过程条目的颜色类别：换一批 / 重新生成；普通调用缺省。 */
  mode?: 'reroll' | 'regenerate' | 'rewrite'
  /** 当前分支重试：失败时调用，不新建分支。 */
  retry: () => Promise<void>
  /** 从行动前检查点分叉重生成：成功后旧分支保留。 */
  regenerate?: () => Promise<void>
}

let operationSeq = 0

export function createAiOperation(input: {
  label: string
  stage: string
  tag?: string
  mode?: 'reroll' | 'regenerate' | 'rewrite'
  retry: () => Promise<void>
  regenerate?: () => Promise<void>
}): AiOperation {
  operationSeq += 1
  return {
    id: 'op-' + Date.now().toString(36) + '-' + operationSeq,
    label: input.label,
    stage: input.stage,
    ...(input.tag ? { tag: input.tag } : {}),
    ...(input.mode ? { mode: input.mode } : {}),
    retry: input.retry,
    regenerate: input.regenerate,
  }
}