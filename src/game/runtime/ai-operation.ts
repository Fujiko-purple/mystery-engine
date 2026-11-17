/**
 * V4 AI 操作记录。
 *
 * 一次可重放的操作 = 标签 + 阶段 + 当前分支的重试入口 +（可选）分叉重生成入口。
 * 真正的“调用”仍由 game-controller 执行；这里只保存 UI/失败恢复所需的最小元数据。
 */
export interface V4AiOperation {
  id: string
  label: string
  stage: string
  /** 当前分支重试：失败时调用，不新建分支。 */
  retry: () => Promise<void>
  /** 从行动前检查点分叉重生成：成功后旧分支保留。 */
  regenerate?: () => Promise<void>
}

let operationSeq = 0

export function createV4AiOperation(input: {
  label: string
  stage: string
  retry: () => Promise<void>
  regenerate?: () => Promise<void>
}): V4AiOperation {
  operationSeq += 1
  return {
    id: 'op-' + Date.now().toString(36) + '-' + operationSeq,
    label: input.label,
    stage: input.stage,
    retry: input.retry,
    regenerate: input.regenerate,
  }
}
