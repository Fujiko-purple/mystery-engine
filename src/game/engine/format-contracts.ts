/**
 * 阶段格式契约：每个阶段自己的校验器、工具、保留字段、失败选项。
 *
 * 共享的是 format-repair 提示词；这里只放「这一阶段合法长什么样」，
 * 不复制提示词，也不改现有 validator 的归属：
 * - validateCaseBlueprint 仍在 blueprint-validation.ts；
 * - parseStateSyncResult 仍在 state-sync.ts；
 * - 本文件只做薄适配，把错误统一成 FormatIssue。
 */

import type { CaseBlueprint, Difficulty } from '../domain/blueprint'
import { isRiskInBand, riskBandForDifficulty, riskBandText } from '../domain/blueprint'
import { containsLikelySpoiler, validateCaseBlueprint } from './blueprint-validation'
import { stripInlineThinking } from './inline-thinking'
import { parseStateSyncResult, type StateSyncAllowed, type StateSyncPatch } from './state-sync'
import { sanitizeStageOutput, singleToolArgs, toolCallIssue, type FailureOption, type FormatIssue, type FormatValidation, type StageOutput } from './format-repair'
import type { ToolName } from './tool-defs'
import type { StageId } from '../domain/stage-meta'

/**
 * 有格式契约的阶段：等于 StageId 去掉共享的 format_repair。
 * 阶段 id 的唯一来源是 domain/stage-meta.ts，这里只做差集，不再手写列表。
 */
export type FormatStage = Exclude<StageId, 'format_repair'>

export interface StageFormatContract {
  stage: FormatStage
  /** 拓扑/失败卡上的人话标题。 */
  title: string
  /** 该阶段允许的工具；纯文本阶段没有。 */
  tool?: ToolName
  /** 校验器名称（拓扑图上展示）。 */
  validator: string
  /** 修复时不允许改写的字段/内容。 */
  preserveFields: string[]
  /** 自动修复次数；State-Sync 等 fail-open 阶段仍只 1 次。 */
  autoRepairLimit: number
  /** 失败后给玩家的选项。 */
  failureOptions: FailureOption[]
  /** 「重新生成这一阶段」在 UI 上的具体说法。 */
  regenerateLabel: string
  /** 「取消 / 返回」在 UI 上的具体说法。 */
  cancelLabel: string
  /** 失败时是否 fail-open（只有 State-Sync）。 */
  failOpen?: boolean
}

export const FORMAT_CONTRACTS: Readonly<Record<FormatStage, StageFormatContract>> = {
  scene_generate: {
    stage: 'scene_generate',
    title: '场景候选',
    tool: 'set_scene_options',
    validator: '场景候选校验',
    preserveFields: ['caseName', 'sceneName', 'sceneDesc', 'genreHint', '已有的 playerHook'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '换一批场景候选',
    cancelLabel: '返回大厅',
  },
  truth_generate: {
    stage: 'truth_generate',
    title: '真相生成',
    tool: 'save_case_outline',
    validator: '蓝图结构校验',
    preserveFields: ['场景', 'caseName', '已定核心设定'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新生成真相',
    cancelLabel: '返回难度选择',
  },
  truth_review: {
    stage: 'truth_review',
    title: '真相审查',
    validator: '审查输出解析',
    preserveFields: ['原审查结论（PASS/FAIL）', '原修改意见'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新审查这份蓝图',
    cancelLabel: '返回难度选择',
  },
  truth_revise: {
    stage: 'truth_revise',
    title: '真相修正',
    tool: 'save_case_outline',
    validator: '修正蓝图结构校验',
    preserveFields: ['原蓝图', '审查意见', '场景入口'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新生成真相',
    cancelLabel: '返回难度选择',
  },
  opening: {
    stage: 'opening',
    title: '开场',
    tool: 'start_game',
    validator: '开场结构校验',
    preserveFields: ['已写好的开场正文 body', '玩家身份'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重写开场（新分支）',
    cancelLabel: '返回难度选择',
  },
  turn: {
    stage: 'turn',
    title: '行动回合',
    tool: 'submit_turn',
    validator: '行动输出格式校验',
    preserveFields: ['正文 body', '玩家输入'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '从上一检查点重跑本回合（新分支）',
    cancelLabel: '取消本回合',
  },
  state_sync: {
    stage: 'state_sync',
    title: '状态补全',
    validator: '补丁解析与字段校验',
    preserveFields: ['原正文', '玩家输入 playerInput'],
    autoRepairLimit: 1,
    failureOptions: [],
    regenerateLabel: '重新补全本回合状态',
    cancelLabel: '保留中性选项继续',
    failOpen: true,
  },
  reasoning: {
    stage: 'reasoning',
    title: '思维殿堂',
    tool: 'feedback_mind_palace',
    validator: '复盘字段校验',
    preserveFields: ['原 feedback 复盘文本'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新执行这次复盘',
    cancelLabel: '关闭复盘',
  },
  accuse: {
    stage: 'accuse',
    title: '终局裁决',
    tool: 'submit_verdict',
    validator: '裁决字段校验',
    preserveFields: ['玩家主张', '已发现证据'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新执行裁决',
    cancelLabel: '返回修改主张',
  },
  accusation_rebound: {
    stage: 'accusation_rebound',
    title: '指认回弹',
    tool: 'submit_turn',
    validator: '回弹字段与 Risk 一致性校验',
    preserveFields: ['正文 body', '裁决结果', '玩家主张', '当前 Risk'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新生成这次回弹',
    // 主张已经确认：不能「返回修改」（那等于零代价撤回），只能先收起，稍后在输入框上方补写
    cancelLabel: '稍后再补写',
  },
  epilogue: {
    stage: 'epilogue',
    title: '后日谈',
    validator: '后日谈正文校验',
    preserveFields: ['结局摘要允许披露的事实'],
    autoRepairLimit: 1,
    failureOptions: ['retry_repair', 'regenerate', 'cancel'],
    regenerateLabel: '重新生成后日谈',
    cancelLabel: '使用结局摘要结束',
  },
}

export const FORMAT_CONTRACT_LIST: readonly StageFormatContract[] = Object.values(FORMAT_CONTRACTS)

export function contractOf(stage: string): StageFormatContract | null {
  return (FORMAT_CONTRACTS as Record<string, StageFormatContract>)[stage] ?? null
}

/* ------------------------------------------------------------------ */
/* 场景候选                                                            */
/* ------------------------------------------------------------------ */

export const PLAYER_HOOK_MIN_LENGTH = 10
export const PLAYER_HOOK_MAX_LENGTH = 80

export interface SceneOptionDraft {
  caseName: string
  sceneName: string
  sceneDesc: string
  genreHint: string
  playerHook: string
}

export interface SceneOutputValue {
  intro: string
  scenes: SceneOptionDraft[]
  warnings: string[]
}

/** 场景候选：恰好 3 份、五个字段、playerHook 必填；长度/剧透只 warning。 */
export function validateSceneOutput(output: StageOutput): FormatValidation<SceneOutputValue> {
  const toolIssue = toolCallIssue(output, 'set_scene_options', 'scene_generate')
  if (toolIssue) return { ok: false, issues: [toolIssue] }
  const args = singleToolArgs(output, 'set_scene_options')!
  const issues: FormatIssue[] = []
  if (!Array.isArray(args.options)) {
    return {
      ok: false,
      issues: [{ code: 'scene.invalid_options', field: 'options', message: 'set_scene_options.options 必须是数组', hint: '返回 3 个候选对象' }],
    }
  }
  const scenes: SceneOptionDraft[] = []
  args.options.forEach((item, index) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : null
    if (!raw) {
      issues.push({ code: 'scene.invalid_candidate', field: 'options[' + index + ']', message: '第 ' + (index + 1) + ' 个候选不是对象' })
      return
    }
    const scene = {
      caseName: String(raw.caseName ?? '').trim(),
      sceneName: String(raw.sceneName ?? '').trim(),
      sceneDesc: String(raw.sceneDesc ?? '').trim(),
      genreHint: String(raw.genreHint ?? '').trim(),
      playerHook: String(raw.playerHook ?? '').trim(),
    }
    if (!scene.caseName || !scene.sceneName || !scene.sceneDesc) {
      issues.push({ code: 'scene.incomplete_candidate', field: 'options[' + index + ']', message: '第 ' + (index + 1) + ' 个候选缺少 caseName / sceneName / sceneDesc' })
      return
    }
    scenes.push(scene)
  })
  if (scenes.length !== 3) {
    issues.push({
      code: 'scene.candidate_count',
      field: 'options',
      message: '场景生成必须恰好返回 3 个有效候选（实际 ' + scenes.length + ' 份）',
      hint: '补齐或合并成 3 个完整候选',
    })
  }
  const missingHook = scenes.filter((item) => !item.playerHook).length
  if (missingHook > 0) {
    issues.push({ code: 'scene.missing_player_hook', field: 'playerHook', message: '每个候选都必须提供 playerHook（玩家入口），缺少 ' + missingHook + ' 份' })
  }
  if (issues.length > 0) return { ok: false, issues }
  const warnings = scenes.flatMap((scene, index) => {
    const label = '候选 ' + (index + 1) + ' 的 playerHook'
    const length = [...scene.playerHook].length
    const list: string[] = []
    if (length < PLAYER_HOOK_MIN_LENGTH || length > PLAYER_HOOK_MAX_LENGTH) {
      list.push(label + ' 建议 ' + PLAYER_HOOK_MIN_LENGTH + '-' + PLAYER_HOOK_MAX_LENGTH + ' 字（当前 ' + length + ' 字）')
    }
    if (containsLikelySpoiler(scene.playerHook)) list.push(label + ' 可能剧透: ' + scene.playerHook)
    return list
  })
  return { ok: true, value: { intro: String(args.intro ?? '').trim(), scenes, warnings }, issues: [], warnings }
}

/* ------------------------------------------------------------------ */
/* 案件蓝图                                                            */
/* ------------------------------------------------------------------ */

export function difficultyRiskMax(difficulty: Difficulty): number {
  return riskBandForDifficulty(difficulty).min
}

export function normalizeBlueprintForDifficulty(raw: CaseBlueprint, difficulty: Difficulty): CaseBlueprint {
  return {
    ...raw,
    riskRules: { ...raw.riskRules, maxRisk: raw.riskRules.maxRisk || difficultyRiskMax(difficulty) },
  }
}

/** 蓝图结构 + 难度风险带；truth_generate / truth_revise 共用。 */
export function validateBlueprintOutput(
  output: StageOutput,
  difficulty: Difficulty,
  stage: 'truth_generate' | 'truth_revise',
): FormatValidation<CaseBlueprint> {
  const args = singleToolArgs(output, 'save_case_outline') ?? parseJsonObject(stripInlineThinking(output.content))
  if (!args) {
    return {
      ok: false,
      issues: [{
        code: stage + '.missing_outline',
        message: stage + (stage === 'truth_revise' ? ' 没有提交修正后的 CaseBlueprint' : ' 没有提交 CaseBlueprint') + '（既没有调用 save_case_outline，也没有可解析的 JSON）',
        hint: '只调用一次 save_case_outline，提交完整蓝图对象',
      }],
    }
  }
  const checked = validateCaseBlueprint(args)
  if (!checked.ok || !checked.blueprint) {
    const issues: FormatIssue[] = checked.errors.slice(0, 12).map((error) => ({
      code: stage + '.invalid_blueprint',
      message: error,
    }))
    if (checked.errors.length > 12) {
      issues.push({ code: stage + '.invalid_blueprint', message: '另有 ' + (checked.errors.length - 12) + ' 条结构错误未列出' })
    }
    return { ok: false, issues, warnings: checked.warnings }
  }
  const normalized = normalizeBlueprintForDifficulty(checked.blueprint, difficulty)
  if (!isRiskInBand(normalized.riskRules.maxRisk, difficulty)) {
    return {
      ok: false,
      issues: [{
        code: stage + '.risk_band',
        field: 'riskRules.maxRisk',
        message: (stage === 'truth_revise' ? '修正后的 ' : '') + 'riskRules.maxRisk=' + normalized.riskRules.maxRisk + ' 不在本局难度风险带 ' + riskBandText(difficulty) + ' 内',
        hint: '把 maxRisk 调整到风险带内，不要改案件规模',
      }],
    }
  }
  return { ok: true, value: normalized, issues: [], warnings: checked.warnings }
}

/** 旧路径兼容：save_case_outline 参数或 content 里的 JSON。 */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : raw
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ */
/* 真相审查                                                            */
/* ------------------------------------------------------------------ */

export interface ReviewOutputValue {
  pass: boolean
  advice: string
}

const REVIEW_ADVICE_FALLBACK = '审查未通过，请按八条契约逐项修正。'

export function normalizeReviewOutput(raw: string): string {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\*\*/g, '')
    .replace(/\uFF1A/g, ':')
    .replace(/\uFF1B/g, ';')
}

/**
 * 审查只允许两行：审查结论:PASS|FAIL + 修改意见:；修复只能重排，不能重新判案。
 * 先剥掉内联思考（`<think>` 草稿里的「审查结论」不能决定 PASS/FAIL），再取第一个结论。
 */
export function validateReviewOutput(output: StageOutput): FormatValidation<ReviewOutputValue> {
  const content = normalizeReviewOutput(stripInlineThinking(output.content))
  const verdict = content.match(/审查结论\s*:\s*(PASS|FAIL)/i)
  if (!verdict) {
    return {
      ok: false,
      issues: [{
        code: 'truth_review.missing_verdict',
        message: '审查输出里找不到「审查结论:PASS|FAIL」',
        hint: '只重排成两行，保持原结论不变；不要重新判案',
      }],
    }
  }
  const pass = verdict[1].toUpperCase() === 'PASS'
  const adviceMatch = content.match(/修改意见\s*:\s*([\s\S]*)/)
  const advice = String(adviceMatch?.[1] ?? '').trim()
  if (!pass && !advice) {
    return {
      ok: false,
      issues: [{
        code: 'truth_review.missing_advice',
        message: '审查结论是 FAIL，但没有给出修改意见',
        hint: '只补一行「修改意见:」，写清字段路径与修正方向；不要改结论',
      }],
    }
  }
  return { ok: true, value: { pass, advice: advice || (pass ? '' : REVIEW_ADVICE_FALLBACK) }, issues: [] }
}

/* ------------------------------------------------------------------ */
/* 开场                                                                */
/* ------------------------------------------------------------------ */

export interface StartGameValue {
  body: string
  options: string[]
  args: Record<string, unknown>
}

export function validateStartGameOutput(output: StageOutput): FormatValidation<StartGameValue> {
  const args = singleToolArgs(output, 'start_game')
  if (!args) {
    return { ok: false, issues: [toolCallIssue(output, 'start_game', 'opening')!] }
  }
  const body = String(args.body ?? '').trim()
  const issues: FormatIssue[] = []
  if (!body) {
    issues.push({ code: 'opening.missing_body', field: 'body', message: 'start_game.body 不能为空；正文必须原样放进 body' })
  }
  const options = Array.isArray(args.options)
    ? args.options.map((item) => String(item ?? '').trim()).filter(Boolean)
    : []
  if (options.length === 0) {
    issues.push({ code: 'opening.missing_options', field: 'options', message: 'start_game.options 至少要有 1 条可执行选项' })
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, value: { body, options, args }, issues: [] }
}

/* ------------------------------------------------------------------ */
/* 行动回合                                                            */
/* ------------------------------------------------------------------ */

export interface SubmitTurnValue {
  args: Record<string, unknown>
  body: string
  /** false = 正文来自 content，没有 submit_turn；结构化字段交给 State-Sync。 */
  usedTool: boolean
  warnings: string[]
}

/** submit_turn 参数里会出现的字段；content 整段是 JSON 且含其中之一，才当作「写进正文的工具调用」。 */
const SUBMIT_TURN_ARG_KEYS = [
  'body',
  'options',
  'unlockedEvidenceIds',
  'notes',
  'suspicions',
  'resolvedSuspicions',
  'links',
  'npcDeltas',
  'riskDelta',
  'sceneLocationId',
  'sceneImage',
] as const

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    return isPlainRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** {"name":"submit_turn","arguments":{…}} / {"function":{…}} / {"tool_calls":[…]} 这类包装里取出参数本体。 */
function unwrapToolEnvelope(value: Record<string, unknown>): Record<string, unknown> {
  const toolCalls = value.tool_calls
  if (Array.isArray(toolCalls) && toolCalls.length === 1 && isPlainRecord(toolCalls[0])) {
    return unwrapToolEnvelope(toolCalls[0])
  }
  if (isPlainRecord(value.function)) return unwrapToolEnvelope(value.function)
  const args = value.arguments ?? value.args ?? value.parameters
  if (isPlainRecord(args)) return args
  if (typeof args === 'string') return parseRecord(args.trim()) ?? value
  return value
}

/**
 * 模型没有发起 submit_turn，而是把工具参数整段写进了 content（裸 JSON 或 ```json 代码块）。
 * 识别出来就按工具参数解析，绝不把这段 JSON 当正文落盘——否则玩家先看到一屏 JSON，
 * 之后这条分支每一回合都会因 history 里有协议 JSON 而报「Prompt 上下文被污染」。
 * 只认「整段就是一个 JSON 对象、且含 submit_turn 字段」：正文里引用一两句 JSON 不算。
 */
export function parseContentTurnArgs(content: string | null | undefined): Record<string, unknown> | null {
  const raw = stripInlineThinking(String(content ?? '')).trim()
  if (!raw) return null
  const fenced = raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const candidate = (fenced ? fenced[1] : raw).trim()
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return null
  const parsed = parseRecord(candidate)
  if (!parsed) return null
  const args = unwrapToolEnvelope(parsed)
  return SUBMIT_TURN_ARG_KEYS.some((key) => key in args) ? args : null
}

export function validateSubmitTurnOutput(output: StageOutput): FormatValidation<SubmitTurnValue> {
  const cleanOutput = sanitizeStageOutput(output)
  const toolCalls = cleanOutput.toolCalls.filter((call) => call.name === 'submit_turn')
  // 没有工具调用、但 content 整段是 submit_turn 参数 JSON：按工具参数解析
  const contentArgs = toolCalls.length === 0 ? parseContentTurnArgs(cleanOutput.content) : null
  const args = toolCalls.length === 1 ? toolCalls[0].args : contentArgs
  // 兜底：适配层已分流内联思考，这里再剥一次，思考段绝不能成为本回合正文
  const contentBody = contentArgs ? '' : stripInlineThinking(cleanOutput.content).trim()
  const toolBody = args ? String(args.body ?? '').trim() : ''
  const body = toolBody || contentBody
  const issues: FormatIssue[] = []
  const warnings: string[] = []
  if (toolCalls.length > 1) {
    issues.push({ code: 'turn.multiple_tool_calls', message: '返回了多个 submit_turn 调用，期望恰好一个', hint: '只调用一次 submit_turn' })
  }
  if (!body) {
    // 两种「没有正文」性质完全不同：什么都没生成 vs 生成了但没放进 body。
    if (contentArgs) {
      issues.push({
        code: 'turn.protocol_json_without_body',
        field: 'body',
        message: 'content 是一段 submit_turn 参数 JSON，但里面没有 body 正文',
        hint: '这是生成失败，不是格式错误：重新生成这一回合，不要让修复模型代写正文',
      })
    } else if (toolCalls.length === 0) {
      issues.push({
        code: 'turn.empty_output',
        field: 'body',
        message: '本回合什么都没生成：content 为空，也没有 submit_turn 调用',
        hint: '这是生成失败，不是格式错误：重新生成这一回合，不要让修复模型代写正文',
      })
    } else {
      issues.push({
        code: 'turn.missing_body',
        field: 'body',
        message: 'submit_turn 已调用，但 body 与 content 都为空',
        hint: '如果正文已经写过，原样放进 submit_turn.body；不要新写正文',
      })
    }
  }
  if (issues.length > 0) return { ok: false, issues }
  if (contentArgs) {
    warnings.push('模型把 submit_turn 参数写进了正文 content，已按工具参数解析（正文取其中的 body）')
    return { ok: true, value: { args: { ...contentArgs, body }, body, usedTool: true, warnings }, issues: [], warnings }
  }
  if (!args) {
    warnings.push('没有 submit_turn，正文来自 content；结构化字段由 State-Sync 补全')
    return { ok: true, value: { args: { body, options: [] }, body, usedTool: false, warnings }, issues: [], warnings }
  }
  return { ok: true, value: { args: { ...args, body }, body, usedTool: true, warnings }, issues: [], warnings: warnings.length ? warnings : undefined }
}

/* ------------------------------------------------------------------ */
/* State-Sync                                                          */
/* ------------------------------------------------------------------ */

export function validateStateSyncOutput(output: StageOutput, allowed: StateSyncAllowed): FormatValidation<StateSyncPatch> {
  const patch = parseStateSyncResult(stripInlineThinking(output.content), allowed)
  if (!patch) {
    return {
      ok: false,
      issues: [{
        code: 'state_sync.invalid_patch',
        message: '模型没有返回可解析的有效补丁（需要 JSON 对象，且至少包含 unlockedEvidenceIds / options / npcDeltas / riskDelta / sceneLocationId 之一）',
        hint: '只补 JSON 结构；不要重新读正文，不要新增事实',
      }],
    }
  }
  return { ok: true, value: patch, issues: [] }
}

/* ------------------------------------------------------------------ */
/* 推理复盘                                                            */
/* ------------------------------------------------------------------ */

export interface ReasoningValue {
  mode: 'guide' | 'correct' | 'complete'
  feedback: string
}

export function validateReasoningOutput(output: StageOutput): FormatValidation<ReasoningValue> {
  const args = singleToolArgs(output, 'feedback_mind_palace')
  if (!args) return { ok: false, issues: [toolCallIssue(output, 'feedback_mind_palace', 'reasoning')!] }
  const issues: FormatIssue[] = []
  const mode = String(args.mode ?? '')
  if (mode !== 'guide' && mode !== 'correct' && mode !== 'complete') {
    issues.push({ code: 'reasoning.invalid_mode', field: 'mode', message: 'feedback_mind_palace.mode 只能是 guide / correct / complete（当前：' + (mode || '空') + '）' })
  }
  const feedback = String(args.feedback ?? '').trim()
  if (!feedback) {
    issues.push({ code: 'reasoning.missing_feedback', field: 'feedback', message: 'feedback_mind_palace.feedback 不能为空；保留原来的复盘文本' })
  }
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, value: { mode: mode as ReasoningValue['mode'], feedback }, issues: [] }
}

/* ------------------------------------------------------------------ */
/* 终局裁决                                                            */
/* ------------------------------------------------------------------ */

export interface VerdictValue {
  args: Record<string, unknown>
  targetText: string
  conclusionText: string
  verdict: 'win' | 'lose'
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  reason: string
}

const LOSE_REASONS = ['wrong_target', 'wrong_mechanism', 'insufficient_evidence'] as const

export function validateVerdictOutput(output: StageOutput): FormatValidation<VerdictValue> {
  const args = singleToolArgs(output, 'submit_verdict')
  if (!args) return { ok: false, issues: [toolCallIssue(output, 'submit_verdict', 'accuse')!] }
  const issues: FormatIssue[] = []
  const targetText = String(args.targetText ?? '').trim()
  const conclusionText = String(args.conclusionText ?? '').trim()
  const reason = String(args.reason ?? '').trim()
  const verdict = args.verdict === 'win' || args.verdict === 'lose' ? args.verdict : null
  if (!targetText) issues.push({ code: 'accuse.missing_target', field: 'targetText', message: 'submit_verdict.targetText 不能为空；这是玩家指认的对象或核心症结' })
  if (!conclusionText) issues.push({ code: 'accuse.missing_conclusion', field: 'conclusionText', message: 'submit_verdict.conclusionText 不能为空；这是玩家给出的核心机制/真相阐述' })
  if (!verdict) issues.push({ code: 'accuse.invalid_verdict', field: 'verdict', message: 'submit_verdict.verdict 只能是 win 或 lose' })
  if (!reason) issues.push({ code: 'accuse.missing_reason', field: 'reason', message: 'submit_verdict.reason 不能为空；写明对照 verdictSpec 的判定说明' })
  const loseReasonType = args.loseReasonType
  const normalizedLose = typeof loseReasonType === 'string' && (LOSE_REASONS as readonly string[]).includes(loseReasonType)
    ? loseReasonType as VerdictValue['loseReasonType']
    : undefined
  if (verdict === 'lose' && !normalizedLose) {
    issues.push({ code: 'accuse.missing_lose_reason', field: 'loseReasonType', message: '判 lose 时 loseReasonType 必须是 wrong_target / wrong_mechanism / insufficient_evidence 之一' })
  }
  if (args.citedEvidenceIds !== undefined && !Array.isArray(args.citedEvidenceIds)) {
    issues.push({ code: 'accuse.invalid_cited', field: 'citedEvidenceIds', message: 'submit_verdict.citedEvidenceIds 必须是数组' })
  }
  if (issues.length > 0) return { ok: false, issues }
  return {
    ok: true,
    value: {
      args,
      targetText,
      conclusionText,
      verdict: verdict!,
      ...(normalizedLose ? { loseReasonType: normalizedLose } : {}),
      reason,
    },
    issues: [],
  }
}


/* ------------------------------------------------------------------ */
/* 指认回弹                                                            */
/* ------------------------------------------------------------------ */

export const CONSEQUENCE_TYPES = ['reaction', 'case_closed', 'social_fail'] as const
export type ConsequenceType = (typeof CONSEQUENCE_TYPES)[number]

export function isConsequenceType(value: unknown): value is ConsequenceType {
  return typeof value === 'string' && (CONSEQUENCE_TYPES as readonly string[]).includes(value)
}

export interface ReboundValue {
  args: Record<string, unknown>
  body: string
  options: string[]
  consequenceType: ConsequenceType
  riskDelta: number
  riskReason: string
  warnings: string[]
}

export interface ReboundValidationContext {
  /** 当前 Risk（尚未应用本次 delta） */
  risk: number
  maxRisk: number
}

/**
 * 指认回弹专属校验：字段、Risk 边界、consequenceType 与 Risk 的一致性、NPC 白名单。
 *
 * 不一致不静默夹值：reaction/case_closed 不允许把 Risk 加到上限，social_fail 必须触顶；
 * 冲突时打回 format-repair，让模型自己改 consequenceType 或 delta。
 */
export function validateReboundOutput(
  output: StageOutput,
  context: ReboundValidationContext,
): FormatValidation<ReboundValue> {
  const args = singleToolArgs(output, 'submit_turn')
  if (!args) {
    return { ok: false, issues: [toolCallIssue(output, 'submit_turn', 'accusation_rebound')!] }
  }
  const issues: FormatIssue[] = []
  const warnings: string[] = []

  const body = String(args.body ?? '').trim()
  if (!body) {
    issues.push({
      code: 'rebound.missing_body',
      field: 'body',
      message: '回弹正文不能为空；把已经写好的现场反应原样放进 body',
      hint: '不要新写正文',
    })
  }

  const forbiddenEvidence = Array.isArray(args.unlockedEvidenceIds)
    ? args.unlockedEvidenceIds.map(String).filter((item) => item.trim().length > 0)
    : []
  if (forbiddenEvidence.length > 0) {
    issues.push({
      code: 'rebound.evidence_forbidden',
      field: 'unlockedEvidenceIds',
      message: '回弹阶段不能解锁任何核心证据（收到 ' + forbiddenEvidence.join(',') + '）',
      hint: '删除 unlockedEvidenceIds；证据只能由后续正常回合获得',
    })
  }
  if (args.sceneLocationId !== undefined && String(args.sceneLocationId).trim().length > 0) {
    issues.push({
      code: 'rebound.move_forbidden',
      field: 'sceneLocationId',
      message: '回弹阶段玩家不能移动地点；请删除 sceneLocationId',
      hint: '玩家留在原地面对现场反应',
    })
  }

  let consequenceType: ConsequenceType | null = isConsequenceType(args.consequenceType) ? args.consequenceType : null
  if (!consequenceType) {
    issues.push({
      code: 'rebound.invalid_consequence',
      field: 'consequenceType',
      message: 'consequenceType 必须是 reaction / case_closed / social_fail，当前：' + String(args.consequenceType ?? '空'),
    })
  }

  let delta: number | null = null
  let riskReason = ''
  const rawRisk = args.riskDelta
  if (!rawRisk || typeof rawRisk !== 'object' || Array.isArray(rawRisk)) {
    issues.push({
      code: 'rebound.missing_risk',
      field: 'riskDelta',
      message: '必须提交 riskDelta: { delta, reason }',
      hint: 'delta 是 0..maxRisk 的整数，reason 说明档位理由',
    })
  } else {
    const record = rawRisk as { delta?: unknown; reason?: unknown }
    const parsed = Number(record.delta)
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > context.maxRisk) {
      issues.push({
        code: 'rebound.invalid_risk_delta',
        field: 'riskDelta.delta',
        message: 'riskDelta.delta 必须是 0..' + context.maxRisk + ' 的整数（Risk 不可降），当前：' + String(record.delta),
      })
    } else {
      delta = parsed
    }
    riskReason = String(record.reason ?? '').trim()
    if (!riskReason) {
      issues.push({
        code: 'rebound.missing_risk_reason',
        field: 'riskDelta.reason',
        message: 'riskDelta.reason 不能为空；即使填 0 也要写清为什么不升温',
      })
    }
  }

  if (consequenceType && delta !== null) {
    const next = Math.min(context.maxRisk, context.risk + delta)
    // case_closed 与 social_fail 都是「本局到此为止」：Risk 顶到上限时不必打回让模型重写
    // consequenceType（那只会多跑一次修复），直接按 social_fail 收口。
    if (consequenceType === 'case_closed' && next >= context.maxRisk) {
      consequenceType = 'social_fail'
      warnings.push('case_closed 已把 Risk 顶到上限：按 social_fail 收口（同样是本局结束，不需要重写 consequenceType）')
    }
    if (consequenceType === 'social_fail' && next < context.maxRisk) {
      issues.push({
        code: 'rebound.social_not_maxed',
        field: 'consequenceType',
        message: '选 social_fail 时 Risk 必须触顶（' + context.risk + ' + ' + delta + ' = ' + next + ' / ' + context.maxRisk + '）',
        hint: '若还能继续请改 reaction；若确实社会性死亡请调高 delta 到触顶',
      })
    }
    if (consequenceType !== 'social_fail' && next >= context.maxRisk) {
      issues.push({
        code: 'rebound.reaction_maxed',
        field: 'consequenceType',
        message: '选 ' + consequenceType + ' 时 Risk 不能触顶（' + context.risk + ' + ' + delta + ' 会到 ' + next + ' / ' + context.maxRisk + '）',
        hint: '若确实失控请改 social_fail，否则调低 delta',
      })
    }
  }

  const npcDeltas = Array.isArray(args.npcDeltas) ? args.npcDeltas : []
  npcDeltas.forEach((item, index) => {
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    if (!record) {
      issues.push({ code: 'rebound.invalid_npc_delta', field: 'npcDeltas[' + index + ']', message: 'npcDeltas[' + index + '] 不是对象' })
      return
    }
    if (record.attitude === 'fled') {
      issues.push({
        code: 'rebound.npc_fled',
        field: 'npcDeltas[' + index + '].attitude',
        message: '回弹阶段不允许让 NPC fled（会让关键 NPC 消失、造成软锁）',
        hint: '最坏只能写 hostile',
      })
    } else if (record.attitude !== 'cooperative' && record.attitude !== 'guarded' && record.attitude !== 'hostile') {
      issues.push({
        code: 'rebound.incomplete_npc_delta',
        field: 'npcDeltas[' + index + '].attitude',
        message: 'npcDeltas 填写时必须给出合法态度：cooperative / guarded / hostile',
      })
    }
    if (String(record.reason ?? '').trim().length === 0) {
      issues.push({
        code: 'rebound.incomplete_npc_delta',
        field: 'npcDeltas[' + index + '].reason',
        message: 'npcDeltas 填写时必须说明态度变化原因',
      })
    }
    if (record.locationId !== undefined && String(record.locationId).trim().length > 0) {
      issues.push({
        code: 'rebound.npc_move',
        field: 'npcDeltas[' + index + '].locationId',
        message: '回弹阶段 NPC 不能移动；请删除 locationId',
      })
    }
  })

  const options = Array.isArray(args.options)
    ? args.options.map((item) => String(item ?? '').trim()).filter(Boolean)
    : []
  if (options.length === 0) warnings.push('缺少 options，将使用确定性兜底选项')
  if (options.length > 4) {
    issues.push({ code: 'rebound.too_many_options', field: 'options', message: 'options 最多 4 条，当前 ' + options.length + ' 条' })
  }

  if (issues.length > 0) return { ok: false, issues, warnings }
  return {
    ok: true,
    value: {
      args,
      body,
      options,
      consequenceType: consequenceType!,
      riskDelta: delta!,
      riskReason,
      warnings,
    },
    issues: [],
    warnings: warnings.length > 0 ? warnings : undefined,
  }
}

/* ------------------------------------------------------------------ */
/* 后日谈                                                              */
/* ------------------------------------------------------------------ */

export function validateEpilogueOutput(output: StageOutput): FormatValidation<string> {
  // 兜底剥内联思考：后日谈是纯文本阶段，思考段会原样成为结局正文
  const text = stripInlineThinking(output.content).trim()
  if (!text) {
    return {
      ok: false,
      issues: [{ code: 'epilogue.empty_text', message: '后日谈正文为空', hint: '只输出纯正文；不要工具调用、Markdown 或状态栏' }],
    }
  }
  if ((text.startsWith('{') || text.startsWith('[')) && (() => { try { JSON.parse(text); return true } catch { return false } })()) {
    return {
      ok: false,
      issues: [{ code: 'epilogue.json_instead_of_text', message: '后日谈输出了 JSON，不是纯正文', hint: '只输出纯正文' }],
    }
  }
  return { ok: true, value: text, issues: [] }
}
