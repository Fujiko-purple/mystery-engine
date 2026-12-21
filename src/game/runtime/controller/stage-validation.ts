/**
 * 游戏控制器 · 阶段输出校验与格式修复的统一入口（runStageValidation 及其恢复包装）。
 * 从 game-controller.ts 原样拆出。
 */

import { contractOf } from '../../engine/format-contracts'
import {
  type FormatIssue,
  FormatRepairNeededError,
  type FormatRepairRequest,
  type FormatValidation,
  runWithFormatRepair,
  type StageOutput,
  stageOutputOf,
} from '../../engine/format-repair'
import type { PromptMessage } from '../../engine/prompt-builder'
import type { GameToolDef } from '../../engine/tool-defs'
import { callStage } from '../llm-client'
import { promptText, reportValidation } from './session'
import type { GameCallbacks, GameSession } from './types'

interface StageValidationRun<T> {
  status: 'valid' | 'repaired'
  value: T
  attempts: number
}

interface RunStageInput<T> {
  session: GameSession
  stage: string
  promptId: string
  turnId: string
  messages: PromptMessage[]
  tools: GameToolDef[]
  callbacks: GameCallbacks
  validate: (output: StageOutput) => FormatValidation<T>
  /** 主调用已提前完成时传入，避免重复请求模型。 */
  primary?: () => Promise<StageOutput>
  /** 覆盖契约里的保留字段（可选）。 */
  preserveFields?: string[]
}

/**
 * 阶段格式契约的执行入口：主调用 -> 校验 -> 自动修复 1 次 -> 再校验。
 * 修复调用仍使用原阶段工具与 promptId=format-repair，不新增第七个工具。
 * 自动修复用尽仍非法时抛 FormatRepairNeededError，由阶段接线补 resume（手动再修复）。
 */
export async function runStageValidation<T>(input: RunStageInput<T>): Promise<StageValidationRun<T>> {
  const contract = contractOf(input.stage)
  const active: { callbacks: GameCallbacks } = { callbacks: input.callbacks }
  const request: FormatRepairRequest<T> = {
    stage: input.stage,
    label: contract?.validator ?? input.stage + ' 格式校验',
    title: contract?.title ?? input.stage,
    tools: input.tools,
    messages: input.messages,
    systemPrompt: promptText('format-repair'),
    preserveFields: input.preserveFields ?? contract?.preserveFields ?? [],
    autoRepairLimit: contract?.autoRepairLimit ?? 1,
    failureOptions: contract?.failureOptions ?? ['retry_repair', 'regenerate', 'cancel'],
    primary: input.primary ?? (async () => stageOutputOf(await callStage(input.messages, input.tools, {
      stage: input.stage,
      promptId: input.promptId,
      runId: input.session.runId,
      turnId: input.turnId,
      callbacks: active.callbacks,
    }))),
    callRepair: async (messages, tools, attempt, issues) => stageOutputOf(await callStage(messages, tools, {
      stage: input.stage,
      routeStage: 'format_repair',
      promptId: 'format-repair',
      runId: input.session.runId,
      turnId: input.turnId,
      callbacks: active.callbacks,
      kind: 'format-repair',
      repairOfTurnId: input.turnId,
      repairAttempt: attempt,
      validationCodes: issues.map((issue: FormatIssue) => issue.code),
    })),
    validate: input.validate,
    onValidation: (report) => reportValidation(active.callbacks, {
      stage: input.stage,
      label: report.label,
      ok: report.ok,
      errors: report.errors,
      warnings: report.warnings,
      detail: report.detail,
    }),
    signal: input.callbacks.signal,
  }
  try {
    const run = await runWithFormatRepair(request)
    return { status: run.status, value: run.value, attempts: run.repairAttempts }
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      // 手动再修复发生在下一轮 run 里：把过程记录与取消信号切到新的 callbacks。
      error.bindCallbacks = (callbacks) => {
        if (!callbacks) return
        active.callbacks = callbacks as GameCallbacks
        request.signal = active.callbacks.signal
      }
    }
    throw error
  }
}

/**
 * 把「玩家再修复一次」的续跑入口挂到错误上。
 * 手动再修复仍失败时，新错误会继承同一个入口，玩家可以不限次数继续点。
 */
export function attachStageResume<T>(
  error: FormatRepairNeededError,
  fallbackCallbacks: GameCallbacks,
  apply: (value: T, callbacks: GameCallbacks) => unknown | Promise<unknown>,
): void {
  const make = (target: FormatRepairNeededError): ((next?: unknown) => Promise<void>) => async (next) => {
    const active = (next as GameCallbacks | undefined) ?? fallbackCallbacks
    target.bindCallbacks?.(active)
    try {
      const value = await target.retry!() as T
      await apply(value, active)
    } catch (retryError) {
      // 仅接管同一阶段再次格式失败；嵌套的其他阶段错误保留它自己的 resume。
      if (retryError instanceof FormatRepairNeededError && retryError.stage === target.stage) {
        retryError.bindCallbacks = target.bindCallbacks
        retryError.resume = make(retryError)
      }
      throw retryError
    }
  }
  error.resume = make(error)
}

/** State-Sync 是 fail-open：修复用尽也不阻塞回合，只把错误交给调用方记警告。 */
export async function runStageValidationSafe<T>(input: RunStageInput<T>): Promise<{ ok: true; value: T } | { ok: false; issues: FormatIssue[] }> {
  try {
    const run = await runStageValidation(input)
    return { ok: true, value: run.value }
  } catch (error) {
    if (error instanceof FormatRepairNeededError) return { ok: false, issues: error.issues }
    throw error
  }
}
