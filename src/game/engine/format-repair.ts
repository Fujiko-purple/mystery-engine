/**
 * 格式校验与修复执行器（纯逻辑，不直接调网络）。
 *
 * 职责边界：
 * - 只处理「格式错误」：JSON/工具调用缺失、字段缺失/类型错、枚举非法、候选数量不对、
 *   补丁结构不对、结构化字段里正文为空；
 * - 不处理「模型什么都没返回」：空返回是生成失败（EmptyGenerationError），
 *   修复模型没有可搬运的正文，让它「补齐」等于让它代写正文；
 * - 不处理语义错误（真相是否成立、NPC 是否全知、文风）——那仍归 truth-review / truth-revise；
 * - 修复调用由 runtime 注入（callRepair），本文件不 import runtime，方便纯 Node 测试。
 *
 * 自动修复只允许 autoRepairLimit 次（默认 1）；之后抛出 FormatRepairNeededError，
 * 由 UI 让玩家选择「再修复一次 / 重新生成这一阶段 / 取消·返回」。
 * 玩家手动再修复不设硬性次数上限，每次都是一次新的、可记录的模型调用。
 */

import type { PromptMessage } from './prompt-builder'
import type { GameToolDef, ToolName } from './tool-defs'
import { stripInlineThinking, stripInlineThinkingDeep } from './inline-thinking'

/** 修复失败后的统一选项；顺序也是 UI 展示顺序。 */
export type FailureOption = 'retry_repair' | 'regenerate' | 'cancel'

/** 一条结构化格式错误；code 稳定、message 是人话。 */
export interface FormatIssue {
  code: string
  field?: string
  message: string
  hint?: string
}

/** 阶段格式校验结果；ok=false 时 value 不应被使用。 */
export interface FormatValidation<T> {
  ok: boolean
  value?: T
  issues: FormatIssue[]
  warnings?: string[]
}

/** 一次阶段模型输出的最小结构，与厂商无关。 */
export interface StageOutput {
  content: string
  reasoning?: string
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>
}

export function stageOutputOf(result: {
  content: string | null
  reasoning?: string | null
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>
}): StageOutput {
  return {
    content: String(result.content ?? ''),
    reasoning: result.reasoning ?? undefined,
    toolCalls: result.toolCalls.map((call) => ({ name: call.name, args: call.args })),
  }
}

/**
 * 统一清洗阶段输出：内联思考既不能留在 content，也不能藏在工具参数的任何字符串字段里。
 * 正常输出没有标签时原样返回；发现标签才复制修改，不污染调用方对象。
 */
export function sanitizeStageOutput(output: StageOutput): StageOutput {
  const content = stripInlineThinking(output.content)
  let changed = content !== output.content
  const toolCalls = output.toolCalls.map((call) => {
    const args = stripInlineThinkingDeep(call.args)
    if (args === call.args) return call
    changed = true
    return { ...call, args }
  })
  return changed ? { ...output, content, toolCalls } : output
}

/**
 * 没有任何可交付内容：正文为空，且没有工具调用。
 *
 * 只有思考、没有正文也没有工具调用时同样算空——叙事正文只能来自 content 或工具参数，
 * 这类返回没有任何可搬运的素材，属于生成失败，不是格式错误。
 */
export function isEmptyStageOutput(output: StageOutput): boolean {
  return stripInlineThinking(output.content).trim().length === 0 && output.toolCalls.length === 0
}

/** 空返回统一错误码，供过程面板与失败提示复用。 */
export function emptyOutputIssue(stage: string): FormatIssue {
  return {
    code: stage + '.empty_output',
    message: '模型没有返回正文，也没有调用工具：这一阶段没有生成结果',
    hint: '这是生成失败，不是格式错误；重新生成这一阶段，不要让修复模型代写正文',
  }
}

/** 恰好一个指定工具调用才返回参数；没有或多个都返回 null。 */
export function singleToolArgs(output: StageOutput, name: ToolName): Record<string, unknown> | null {
  const calls = output.toolCalls.filter((call) => call.name === name)
  if (calls.length !== 1) return null
  // 适配层/自建适配器可能给出 null、数组等非对象 args：归一为 {}，让校验器报可修复的字段缺失，
  // 而不是 falsy 被误当成“没有工具调用”并在格式化 issue 时崩掉。
  const args: unknown = stripInlineThinkingDeep(calls[0].args)
  return args !== null && typeof args === 'object' && !Array.isArray(args) ? args as Record<string, unknown> : {}
}

/** 工具调用缺失/重复时的统一错误；ok=true 表示恰好一个。 */
export function toolCallIssue(output: StageOutput, name: ToolName, stage: string): FormatIssue | null {
  const calls = output.toolCalls.filter((call) => call.name === name)
  if (calls.length === 1) return null
  if (calls.length === 0) {
    if (output.toolCalls.length > 0) {
      return {
        code: stage + '.wrong_tool',
        message: stage + ' 调用了错误的工具（' + output.toolCalls.map((call) => call.name).join(', ') + '），本阶段只允许 ' + name,
        hint: '只调用一次 ' + name,
      }
    }
    return {
      code: stage + '.missing_tool',
      message: stage + ' 没有调用 ' + name,
      hint: '必须调用一次 ' + name + '，把完整结果放进参数',
    }
  }
  return {
    code: stage + '.multiple_tool_calls',
    message: stage + ' 返回了多个 ' + name + ' 调用，期望恰好一个',
    hint: '只调用一次 ' + name,
  }
}

/** 校验器返回的错误文本；过程面板与修复提示共用。 */
export function issueLines(issues: readonly FormatIssue[]): string[] {
  return issues.map((issue) => {
    const field = issue.field ? '（' + issue.field + '）' : ''
    return '[' + issue.code + '] ' + issue.message + field
  })
}

export function issueSummary(issues: readonly FormatIssue[], max = 3): string {
  const lines = issueLines(issues)
  if (lines.length <= max) return lines.join('；')
  return lines.slice(0, max).join('；') + '；另有 ' + (lines.length - max) + ' 条'
}

export interface FormatValidationReport {
  label: string
  ok: boolean
  errors: string[]
  warnings?: string[]
  detail?: string
}

export interface FormatRepairRequest<T> {
  /** 原阶段 id，例如 truth_revise；修复调用仍记在原阶段名下。 */
  stage: string
  /** 人话校验名，例如「修正蓝图结构校验」。 */
  label: string
  /** 阶段人话标题，例如「行动回合」；空返回时用于失败提示。 */
  title?: string
  /** 当前阶段允许的工具；无工具阶段为空。 */
  tools: GameToolDef[]
  /** 原阶段的 system/user 消息；修复调用不改写这些上下文。 */
  messages: PromptMessage[]
  /** 共享 format-repair system 文本（来自提示词治理层）。 */
  systemPrompt: string
  /** 必须原样保留的字段清单，只用于修复提示与记录。 */
  preserveFields: string[]
  /** 自动修复次数上限；0 表示只校验不自动修。 */
  autoRepairLimit: number
  /** 失败后可选的玩家操作；默认三项全给。 */
  failureOptions?: FailureOption[]
  /** 主调用：真实模型调用或测试替身。 */
  primary: () => Promise<StageOutput>
  /** 修复调用：给定修复消息、工具、第几次修复与触发错误码，返回新的原始输出。 */
  callRepair: (messages: PromptMessage[], tools: GameToolDef[], attempt: number, issues: readonly FormatIssue[]) => Promise<StageOutput>
  /** 阶段校验器：合法返回 value，非法返回结构化 issues。 */
  validate: (output: StageOutput) => FormatValidation<T>
  /** 每次校验（主调用、自动修复、手动修复）都上报，过程面板据此显示。 */
  onValidation?: (report: FormatValidationReport) => void
  /** 取消信号；取消不当作格式失败，直接向上抛。 */
  signal?: AbortSignal
}

export interface FormatRepairRun<T> {
  status: 'valid' | 'repaired'
  value: T
  /** 一共调用了几次修复（0 表示主调用直接合法）。 */
  repairAttempts: number
  /** 主调用校验结果，便于记录。 */
  primary: FormatValidation<T>
  /** 最终校验结果。 */
  final: FormatValidation<T>
}

/** 自动修复也用尽、仍需玩家决定时抛出；UI 据此显示统一失败卡。 */
export class FormatRepairNeededError<T = unknown> extends Error {
  readonly stage: string
  readonly label: string
  readonly issues: FormatIssue[]
  readonly attempts: number
  readonly failureOptions: FailureOption[]
  readonly validation: FormatValidation<T>
  /** 玩家点「再修复一次」：成功返回值；仍失败抛新的同类错误（attempts+1）。 */
  retry?: () => Promise<T>
  /** 由阶段接线注入：拿到修复值后继续把该阶段跑完。 */
  resume?: (callbacks?: unknown) => Promise<void>
  /** 由执行器注入：手动再修复时把过程记录/取消信号切到新一轮 run。 */
  bindCallbacks?: (callbacks: unknown) => void

  constructor(input: {
    stage: string
    label: string
    issues: FormatIssue[]
    attempts: number
    failureOptions: FailureOption[]
    validation: FormatValidation<T>
  }) {
    super(input.label + '未通过：' + issueSummary(input.issues))
    this.name = 'FormatRepairNeededError'
    this.stage = input.stage
    this.label = input.label
    this.issues = input.issues
    this.attempts = input.attempts
    this.failureOptions = input.failureOptions
    this.validation = input.validation
  }
}

/**
 * 模型没有交付任何内容（正文为空且没有工具调用）。
 *
 * 这是生成失败，不是格式错误：格式修复只能搬运已有正文，输入为空时它只会替作者新写正文。
 * 所以这里直接放弃修复，把「重新生成」的决定权交回玩家。
 */
export class EmptyGenerationError extends Error {
  /** 原阶段 id，例如 turn。 */
  readonly stage: string
  /** 阶段人话标题，例如「行动回合」。 */
  readonly title: string

  constructor(input: { stage: string; title: string }) {
    super(input.title + '：模型没有返回正文，也没有调用工具，这一阶段没有生成结果。这是生成失败，不是格式错误；请重新生成。')
    this.name = 'EmptyGenerationError'
    this.stage = input.stage
    this.title = input.title
  }
}

const REPAIR_IMPOSSIBLE = /(^|\n)\s*REPAIR_IMPOSSIBLE\b/i

/** 修复模型明确表示无法在保持事实不变的前提下修复。 */
export function repairImpossible(output: StageOutput): { impossible: boolean; reason: string } {
  const text = String(output.content ?? '')
  if (!REPAIR_IMPOSSIBLE.test(text)) return { impossible: false, reason: '' }
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const index = lines.findIndex((line) => /^REPAIR_IMPOSSIBLE\b/i.test(line))
  const reason = lines.slice(index + 1).join(' ').trim()
  return { impossible: true, reason }
}

/** 把共享修复规则追加到原阶段 system 末尾；原 system 不改写。 */
export function withRepairSystem(messages: readonly PromptMessage[], systemPrompt: string): PromptMessage[] {
  const copy = messages.map((message) => ({ ...message }))
  const rules = String(systemPrompt ?? '').trim()
  if (!rules) return copy
  const index = copy.findIndex((message) => message.role === 'system')
  if (index >= 0) {
    copy[index] = { role: 'system', content: copy[index].content + '\n\n' + rules }
  } else {
    copy.unshift({ role: 'system', content: rules })
  }
  return copy
}

function illegalOutputText(output: StageOutput): string {
  const parts: string[] = []
  for (const call of output.toolCalls) {
    parts.push('工具调用：' + call.name)
    parts.push(JSON.stringify(call.args, null, 2))
  }
  if (output.content.trim()) {
    if (parts.length > 0) parts.push('')
    parts.push(output.content.trim())
  }
  return parts.join('\n').trim() || '（空输出）'
}

export interface RepairMessageInput {
  messages: readonly PromptMessage[]
  systemPrompt: string
  stage: string
  label: string
  tool?: ToolName
  preserveFields: readonly string[]
  issues: readonly FormatIssue[]
  attempt: number
  illegal: StageOutput
}

/** 构造一次修复调用的完整消息：原 system + 共享修复规则 + 原上下文 + 非法输出 + 修复指令。 */
export function buildFormatRepairMessages(input: RepairMessageInput): PromptMessage[] {
  const messages = withRepairSystem(input.messages, input.systemPrompt)
  messages.push({ role: 'assistant', content: illegalOutputText(input.illegal) })
  const lines: string[] = []
  lines.push('【格式修复】')
  lines.push('阶段：' + input.stage + '（' + input.label + '）')
  lines.push('这是第 ' + input.attempt + ' 次格式修复。')
  if (input.tool) {
    lines.push('输出方式：只调用一次 ' + input.tool + '，提交完整、合法的参数对象；不要输出解释。')
  } else {
    lines.push('输出方式：只输出该阶段要求的纯文本或纯 JSON；不要输出解释、Markdown 或工具调用。')
  }
  if (isEmptyStageOutput(input.illegal)) {
    lines.push('注意：上一条输出完全为空，没有正文，也没有工具调用；这里没有任何可以原样搬运的内容。')
    lines.push('禁止新写正文、选项、台词、证据或事实：只输出单独一行 REPAIR_IMPOSSIBLE，并在下一行写明缺少什么。')
  } else if (input.preserveFields.length > 0) {
    lines.push('必须原样保留：' + input.preserveFields.join('、') + '。不得改写这些字段指向的正文或事实。')
  }
  lines.push('校验错误：')
  for (const issue of input.issues) {
    lines.push('- ' + '[' + issue.code + '] ' + issue.message + (issue.field ? '（字段：' + issue.field + '）' : ''))
  }
  lines.push('只修结构；保持事实、正文与玩家输入不变。无法修复时输出 REPAIR_IMPOSSIBLE 并说明缺什么。')
  messages.push({ role: 'user', content: lines.join('\n') })
  return messages
}

function reportRaw(req: FormatRepairRequest<unknown>, input: FormatValidationReport): void {
  try {
    req.onValidation?.(input)
  } catch (error) {
    console.warn('[game] 格式校验回调失败：', error instanceof Error ? error.message : error)
  }
}

function report(req: FormatRepairRequest<unknown>, validation: FormatValidation<unknown>, suffix = ''): void {
  reportRaw(req, {
    label: req.label + suffix,
    ok: validation.ok,
    errors: issueLines(validation.issues),
    warnings: validation.warnings,
    detail: validation.ok ? '通过' : issueSummary(validation.issues),
  })
}

interface RepairAttempt<T> {
  validation: FormatValidation<T>
  output: StageOutput
}

async function repairOnce<T>(
  req: FormatRepairRequest<T>,
  attempt: number,
  issues: readonly FormatIssue[],
  illegal: StageOutput,
): Promise<RepairAttempt<T>> {
  // 兜底：空返回没有可搬运的内容。真调模型只会得到一篇新写的正文，直接判不可修复。
  if (isEmptyStageOutput(illegal)) {
    return {
      output: illegal,
      validation: {
        ok: false,
        issues: [{
          code: 'repair.empty_input',
          message: '没有可修复的内容：上一次调用没有返回正文或工具调用。格式修复不能替模型写正文',
          hint: '重新生成这一阶段，或更换模型后重试',
        }],
      },
    }
  }
  const messages = buildFormatRepairMessages({
    messages: req.messages,
    systemPrompt: req.systemPrompt,
    stage: req.stage,
    label: req.label,
    tool: req.tools.length === 1 ? (req.tools[0].function.name as ToolName) : undefined,
    preserveFields: req.preserveFields,
    issues,
    attempt,
    illegal,
  })
  const output = sanitizeStageOutput(await req.callRepair(messages, req.tools, attempt, issues))
  const impossible = repairImpossible(output)
  if (impossible.impossible) {
    return {
      output,
      validation: {
        ok: false,
        issues: [{
          code: 'repair.impossible',
          message: '修复模型表示无法在不改变事实的前提下修复' + (impossible.reason ? '：' + impossible.reason : ''),
          hint: '让玩家选择重新生成这一阶段，或更换模型后重试',
        }],
      },
    }
  }
  return { output, validation: req.validate(output) }
}

/**
 * 自动修复用尽后交给玩家的错误。
 *
 * 「再修复一次」永远基于**主调用的原始输出**和它的校验错误：以前喂的是上一次修复的输出，
 * 修复模型看到的「非法输出」是它自己写的 REPAIR_IMPOSSIBLE 或空输出，原始正文早已不在上下文里，
 * 结果要么继续 IMPOSSIBLE、要么开始代写；上一次修复是空输出时，按钮每点一次都直接短路失败，原地空转。
 */
function neededError<T>(
  req: FormatRepairRequest<T>,
  validation: FormatValidation<T>,
  attempts: number,
  original: StageOutput,
  originalIssues: readonly FormatIssue[],
): FormatRepairNeededError<T> {
  const options: FailureOption[] = req.failureOptions ?? ['retry_repair', 'regenerate', 'cancel']
  // 没有可修复的原始内容时，「再修复」只会原地失败：只留「重新生成 / 取消」
  const nothingToRepair = isEmptyStageOutput(original) || validation.issues.some((issue) => issue.code === 'repair.empty_input')
  const error = new FormatRepairNeededError<T>({
    stage: req.stage,
    label: req.label,
    issues: validation.issues,
    attempts,
    failureOptions: nothingToRepair ? options.filter((option) => option !== 'retry_repair') : options,
    validation,
  })
  error.retry = async () => {
    if (req.signal?.aborted) throw new Error('已取消')
    const attempt = attempts + 1
    const repaired = await repairOnce(req, attempt, originalIssues, original)
    report(req, repaired.validation, '（再修复）')
    if (repaired.validation.ok && repaired.validation.value !== undefined) return repaired.validation.value
    throw neededError(req, repaired.validation, attempt, original, originalIssues)
  }
  return error
}

/**
 * 跑一次阶段调用：主调用 -> 校验 -> 自动修复 -> 再校验。
 * 自动修复用尽仍非法时抛 FormatRepairNeededError（带 retry 闭包），由阶段接线补 resume。
 */
export async function runWithFormatRepair<T>(req: FormatRepairRequest<T>): Promise<FormatRepairRun<T>> {
  if (req.signal?.aborted) throw new Error('已取消')
  const primaryOutput = sanitizeStageOutput(await req.primary())
  // 空返回不进格式修复：修复模型没有可搬运的正文，只会替叙事模型新写一回合。
  if (isEmptyStageOutput(primaryOutput)) {
    const issue = emptyOutputIssue(req.stage)
    reportRaw(req, {
      label: '生成结果检查',
      ok: false,
      errors: issueLines([issue]),
      detail: '模型没有返回正文或工具调用；按生成失败处理，不进入格式修复',
    })
    throw new EmptyGenerationError({ stage: req.stage, title: req.title ?? req.label })
  }
  const primary = req.validate(primaryOutput)
  report(req, primary)
  if (primary.ok && primary.value !== undefined) {
    return { status: 'valid', value: primary.value, repairAttempts: 0, primary, final: primary }
  }
  let last = primary
  const limit = Math.max(0, Math.trunc(req.autoRepairLimit))
  for (let attempt = 1; attempt <= limit; attempt++) {
    if (req.signal?.aborted) throw new Error('已取消')
    // 每次修复都基于主调用的原始输出（不是上一次修复的输出），错误清单也用原始输出的
    const repaired = await repairOnce(req, attempt, primary.issues, primaryOutput)
    last = repaired.validation
    report(req, last, '（修复后）')
    if (last.ok && last.value !== undefined) {
      return { status: 'repaired', value: last.value, repairAttempts: attempt, primary, final: last }
    }
  }
  throw neededError(req, last, limit, primaryOutput, primary.issues)
}
