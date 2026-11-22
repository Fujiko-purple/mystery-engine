/**
 * 游戏控制器 · 开局筹备：场景生成 / 选择，真相生成 → 审查 → 修正 → 锁定。
 * 从 game-controller.ts 原样拆出。
 */

import { type CaseBlueprint, type Difficulty, riskBandText } from '../../domain/blueprint'
import type { RunManifest } from '../../domain/checkpoint'
import { renderConstraintPlan, sampleSceneConstraints } from '../../domain/constraint-pack'
import { createInitialGameState, type GameState } from '../../domain/state'
import {
  normalizeReviewOutput,
  type ReviewOutputValue,
  type SceneOutputValue,
  validateBlueprintOutput,
  validateReviewOutput,
  validateSceneOutput,
} from '../../engine/format-contracts'
import { FormatRepairNeededError, type FormatValidation, type StageOutput } from '../../engine/format-repair'
import { fillPromptVariables } from '../../engine/prompt-builder'
import { TOOL_DEFS } from '../../engine/tool-defs'
import { loadConstraintPackFromContent } from '../constraint-pack-store'
import { buildArchiveHistory, listFinishedCases } from '../history'
import { loadHistoryLimit } from '../history-settings'
import {
  hashText,
  id,
  logFlow,
  nowIso,
  promptText,
  recordJournalEvent,
  reportStage,
  reportValidation,
  stageTools,
} from './session'
import { attachStageResume, runStageValidation } from './stage-validation'
import type { GameCallbacks, GameSession } from './types'

/* ------------------------------------------------------------------ */
/* 场景生成 / 选择                                                     */
/* ------------------------------------------------------------------ */

/** 从档案库刷新紧凑历史摘要；当前案件不重复计入历史。 */
function refreshArchiveHistory(session: GameSession): void {
  try {
    const cases = session.store.listCases()
      .filter((ref) => ref.caseInstanceId !== session.caseInstanceId)
      .map((ref) => session.store.getCase(ref.caseInstanceId))
      .filter((item): item is NonNullable<typeof item> => !!item)
    // 只统计玩到结局的案件：未结束的局不参与避重，每案一条。
    const summary = buildArchiveHistory(listFinishedCases(cases), loadHistoryLimit())
    session.historyTopics = summary.historyTopics
    session.tropeHistory = summary.tropeHistory
  } catch (error) {
    console.warn('[game] 档案历史读取失败：', error instanceof Error ? error.message : String(error))
    session.historyTopics = ''
    session.tropeHistory = []
  }
}

export async function requestSceneOptions(
  session: GameSession,
  callbacks: GameCallbacks = {},
  requestOptions: { reroll?: boolean } = {},
): Promise<GameState> {
  refreshArchiveHistory(session)
  // 抽卷宗 = 走随机候选路线：清掉可能残留的自定义场景原文，
  // 否则难度页会把它当成「自定义场景 · …」显示。
  session.customPremise = null
  if (requestOptions.reroll) {
    const previous = session.state.sceneOptions.map((item) => item.caseName + '｜' + item.sceneName + '｜' + (item.genreHint || '未标注'))
    session.sceneRejects = [...new Set([...(session.sceneRejects ?? []), ...previous])].slice(-12)
    session.sceneConstraintText = undefined
  }
  if (session.sceneConstraintText === undefined) {
    const pack = await loadConstraintPackFromContent()
    session.sceneConstraintText = pack.enabled
      ? renderConstraintPlan(sampleSceneConstraints(pack, 3), pack.exclusions)
      : ''
  }
  // 场景生成是内容候选阶段，不需要 GM 正文骨架；只发场景协议本身。
  // 约束包与历史案件标签在 user message 里。
  const system = promptText('scene-protocol')
  const userParts: string[] = []
  if (session.historyTopics) userParts.push('历史案件（只用于避重，不要照抄）：\n' + session.historyTopics)
  if (session.sceneConstraintText) userParts.push(session.sceneConstraintText)
  if ((session.sceneRejects ?? []).length > 0) userParts.push('【本次会话已丢弃的候选（只用于避重，不要复用）】\n' + (session.sceneRejects ?? []).join('\n'))
  if (userParts.length === 0) userParts.push('请生成三份完全不同的卷宗候选。')
  const messages = [
    { role: 'system' as const, content: system },
    { role: 'user' as const, content: userParts.join('\n\n') },
  ]
  const tools = stageTools('scene_generate')
  const turnId = session.runId + ':scene_generate'
  const applyScenes = (value: SceneOutputValue, active: GameCallbacks): void => {
    reportValidation(active, { stage: 'scene_generate', label: '场景候选数量', ok: true, detail: '3 份' })
    reportValidation(active, {
      stage: 'scene_generate',
      label: '场景候选玩家入口',
      ok: true,
      detail: '3 份',
      ...(value.warnings.length > 0 ? { warnings: value.warnings } : {}),
    })
    reportStage(active, 'scene_generate', { status: 'done', note: '候选 ' + value.scenes.length + ' 份' })
    logFlow(session, 'scene_generate', 'done', { count: value.scenes.length })
    session.state = {
      ...session.state,
      phase: 'scene-select',
      sceneOptions: value.scenes,
      lastText: value.intro,
      lastAction: '',
    }
  }
  try {
    const run = await runStageValidation<SceneOutputValue>({
      session,
      stage: 'scene_generate',
      promptId: 'scene-protocol',
      turnId,
      messages,
      tools,
      callbacks,
      validate: validateSceneOutput,
    })
    applyScenes(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'scene_generate', { status: 'failed', error: error.message })
      attachStageResume<SceneOutputValue>(error, callbacks, applyScenes)
    }
    throw error
  }
  return session.state
}

export function chooseScene(session: GameSession, index: number): GameState {
  const option = session.state.sceneOptions[index]
  if (!option) throw new Error('场景下标越界')
  // 选中后 lastText 会变成场景描述；先存一份导语，难度页「返回候选」时还原
  if (session.state.phase === 'scene-select') session.sceneIntroText = session.state.lastText
  session.selectedCaseName = option.caseName
  session.selectedGenreHint = option.genreHint || null
  session.selectedPlayerHook = option.playerHook || null
  session.customPremise = null
  logFlow(session, 'scene_select', 'done', { caseName: option.caseName, sceneName: option.sceneName })
  session.state = {
    ...session.state,
    phase: 'difficulty-select',
    sceneName: option.sceneName,
    sceneDesc: option.sceneDesc,
    lastText: option.sceneDesc,
    lastAction: '',
  }
  recordJournalEvent(session, 'scene_select', option.caseName, {
    sceneName: option.sceneName,
    genreHint: option.genreHint,
    playerHook: option.playerHook ?? '',
    // 场景候选在进入难度选择后会被初始状态覆盖，这里留一份原文供「案件回顾」展示。
    sceneDesc: option.sceneDesc,
  })
  return session.state
}

/**
 * 从难度页退回场景候选：候选列表、导语、已丢弃记录都还在，选中的场景清空。
 *
 * 只是「换一份卷宗」，不重新调用模型；自定义场景没有候选，不允许退回。
 */
export function backToSceneSelect(session: GameSession): GameState {
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能返回场景候选')
  if (session.state.sceneOptions.length === 0) throw new Error('这一轮没有场景候选（自定义场景），请回大厅重新开始')
  session.selectedCaseName = null
  session.selectedGenreHint = null
  session.selectedPlayerHook = null
  session.customPremise = null
  session.state = {
    ...session.state,
    phase: 'scene-select',
    difficulty: null,
    sceneName: '',
    sceneDesc: '',
    lastText: session.sceneIntroText ?? '',
    lastAction: '',
  }
  return session.state
}

/**
 * 玩家自定义场景：跳过 scene_generate，直接进难度选择。
 * 案件名 / 场景名 / 玩家身份都留给 truth_generate 设计；这里只把一段原文记进事件与 session。
 */
export function startCustomCase(session: GameSession, premise: string): GameState {
  const text = String(premise ?? '').trim()
  if (!text) throw new Error('场景描述不能为空')
  session.customPremise = text
  session.selectedCaseName = ''
  session.selectedGenreHint = null
  session.selectedPlayerHook = null
  session.state = {
    ...session.state,
    phase: 'difficulty-select',
    sceneName: '',
    sceneDesc: '',
    lastText: '',
    lastAction: '',
  }
  recordJournalEvent(session, 'scene_select', '自定义场景', {
    sceneName: '',
    genreHint: '',
    playerHook: '',
    sceneDesc: text,
  })
  return session.state
}

/* ------------------------------------------------------------------ */
/* 真相生成 / 审查 / 修正                                              */
/* ------------------------------------------------------------------ */

function buildGenerationMessages(session: GameSession, difficulty: Difficulty, extraError = ''): { role: 'system' | 'user'; content: string }[] {
  refreshArchiveHistory(session)
  const protocol = fillPromptVariables(promptText('truth-protocol'), {
    '{{difficulty}}': difficulty,
    '{{riskBand}}': riskBandText(difficulty),
    '{{tropeHistory}}': session.tropeHistory.join('\n') || '（无历史案件）',
  })
  const hardReminder = '【硬提醒】玩家可见字段零剧透；NPC 数量由剧本需要决定，不得为套模板硬加人，0 NPC 也合法；每条证据必须有可达 accessPath；minEvidenceFloor 不得高于最短合法路径。'
  const errorBlock = extraError ? '\n【上次提交的错误】\n' + extraError : ''
  // 自定义案件：玩家只给一段场景，案件名/人物/手法全部由真相阶段设计，不再走选场景。
  const user = session.customPremise
    ? [
        '【玩家给定的场景（硬约束，必须遵守）】',
        session.customPremise,
        '',
        '【要求】',
        '- 案件名、场景名、玩家身份：玩家没有指定，由你命名与设计。',
        '- 视角必须落在这段场景里，不得改成别的时代、地点或世界观。',
        '- 手法、真相、人物、证据、反转，全部由你设计。',
        '难度：' + difficulty,
        '',
        hardReminder,
        errorBlock,
      ].join('\n')
    : [
        '【玩家选择】',
        '案件名：' + (session.selectedCaseName ?? session.blueprint?.caseName ?? ''),
        '场景：' + session.state.sceneName,
        '场景描述：' + session.state.sceneDesc,
        '题材基调：' + (session.selectedGenreHint || '（未标注）'),
        '玩家入口（playerHook）：' + (session.selectedPlayerHook || '（未记录，按场景与描述自行设计调查入口）'),
        '难度：' + difficulty,
        '',
        hardReminder,
        errorBlock,
      ].join('\n')
  return [
    // 让写蓝图和演蓝图遵循同一套现实逻辑/人物尺度，避免 truth_generate 单独漂移。
    { role: 'system', content: promptText('gm-rules') + '\n\n' + protocol },
    { role: 'user', content: user },
  ]
}

async function generateBlueprintOnce(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
  extraError = '',
): Promise<CaseBlueprint> {
  const messages = buildGenerationMessages(session, difficulty, extraError)
  const run = await runStageValidation<CaseBlueprint>({
    session,
    stage: 'truth_generate',
    promptId: 'truth-protocol',
    turnId: session.runId + ':truth_generate',
    messages,
    tools: stageTools('truth_generate'),
    callbacks,
    validate: (output) => validateBlueprintOutput(output, difficulty, 'truth_generate'),
  })
  return run.value
}

async function reviewBlueprint(
  session: GameSession,
  blueprint: CaseBlueprint,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
): Promise<ReviewOutputValue> {
  const protocol = fillPromptVariables(promptText('truth-review'), {
    '{{blueprintJson}}': JSON.stringify(blueprint, null, 2),
    '{{playerHook}}': session.selectedPlayerHook || '（未记录）',
    '{{tropeHistory}}': session.tropeHistory.join('\n') || '（无历史案件）',
    '{{riskBand}}': riskBandText(difficulty),
  })
  const messages = [
    { role: 'system' as const, content: protocol },
    { role: 'user' as const, content: '请按八条契约审查这份蓝图。' },
  ]
  // 修复只能重排格式，不能把 PASS 改成 FAIL（或反过来）；用第一次能解析出的结论做基线。
  let baseline: boolean | null = null
  const validateReview = (output: StageOutput): FormatValidation<ReviewOutputValue> => {
    if (baseline === null) {
      const match = normalizeReviewOutput(output.content).match(/审查结论\s*:\s*(PASS|FAIL)/i)
      if (match) baseline = match[1].toUpperCase() === 'PASS'
    }
    const result = validateReviewOutput(output)
    if (!result.ok || !result.value) return result
    if (result.value.pass !== baseline) {
      return {
        ok: false,
        issues: [{
          code: 'truth_review.verdict_changed',
          message: '修复后的审查结论与原文不一致：原文 ' + (baseline ? 'PASS' : 'FAIL') + '，修复后 ' + (result.value.pass ? 'PASS' : 'FAIL') + '；修复只能重排格式，不能重新判案',
          hint: '保持原审查结论，只补齐两行格式与修改意见',
        }],
      }
    }
    return result
  }
  const run = await runStageValidation<ReviewOutputValue>({
    session,
    stage: 'truth_review',
    promptId: 'truth-review',
    turnId: session.runId + ':truth_review',
    messages,
    tools: [],
    callbacks,
    validate: validateReview,
  })
  return run.value
}

async function reviseBlueprint(
  session: GameSession,
  blueprint: CaseBlueprint,
  advice: string,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
): Promise<CaseBlueprint> {
  const protocol = fillPromptVariables(promptText('truth-revise'), {
    '{{blueprintJson}}': JSON.stringify(blueprint, null, 2),
    '{{playerHook}}': session.selectedPlayerHook || '（未记录）',
    '{{reviewAdvice}}': advice,
    '{{riskBand}}': riskBandText(difficulty),
  })
  const messages = [
    { role: 'system' as const, content: protocol },
    { role: 'user' as const, content: '请提交完整修正版蓝图。' },
  ]
  const run = await runStageValidation<CaseBlueprint>({
    session,
    stage: 'truth_revise',
    promptId: 'truth-revise',
    turnId: session.runId + ':truth_revise',
    messages,
    tools: stageTools('truth_revise'),
    callbacks,
    validate: (output) => validateBlueprintOutput(output, difficulty, 'truth_revise'),
  })
  return run.value
}

/** 把审查通过的蓝图锁定成案件实例；只在真相锁定前调用。 */
function lockTruthBlueprint(session: GameSession, blueprint: CaseBlueprint, difficulty: Difficulty): CaseBlueprint {
  session.blueprint = blueprint
  const caseInstanceId = id('case')
  const branchId = id('branch')
  const manifest: RunManifest = {
    runId: session.runId,
    caseInstanceId,
    engineVersion: 'game',
    provider: 'configured',
    model: 'configured',
    routingSnapshot: {},
    promptHashes: { blueprint: hashText(JSON.stringify(blueprint)) },
    schemaHashes: { tools: hashText(JSON.stringify(TOOL_DEFS)) },
    topologyHash: hashText('default'),
    blueprintHash: hashText(JSON.stringify(blueprint)),
    createdAt: nowIso(),
    // 难度跟着案件存下来：开场写成之前没有检查点，补写开场 / 重写开场靠它拿回玩家选的难度
    difficulty,
  }
  const instance = session.store.createCaseInstance(blueprint, {
    manifest,
    runId: session.runId,
    caseInstanceId,
    branchId,
  })
  session.caseInstanceId = instance.caseInstanceId
  session.branchId = instance.activeBranchId
  session.manifest = manifest
  session.state = createInitialGameState(blueprint, difficulty)
  session.state.phase = 'difficulty-select'
  logFlow(session, 'truth_locked', 'done', { caseId: caseInstanceId, blueprintHash: hashText(JSON.stringify(blueprint)) })
  return blueprint
}

/**
 * 审查 -> 修正 -> 再审 的闭环；蓝图锁定前共用。
 * pendingReview 用于「审查输出格式修复后」从原结论继续，不重复调用审查模型。
 */
async function continueTruthPipeline(
  session: GameSession,
  blueprint: CaseBlueprint,
  difficulty: Difficulty,
  callbacks: GameCallbacks,
  pendingReview: ReviewOutputValue | null = null,
): Promise<CaseBlueprint> {
  let current = blueprint
  let review = pendingReview
  for (let revise = 0; revise < 3; revise++) {
    if (!review) {
      try {
        review = await reviewBlueprint(session, current, difficulty, callbacks)
      } catch (error) {
        if (error instanceof FormatRepairNeededError) {
          attachStageResume<ReviewOutputValue>(error, callbacks, (value, active) => continueTruthPipeline(session, current, difficulty, active, value))
        }
        throw error
      }
    }
    reportStage(callbacks, 'truth_review', {
      status: 'done',
      note: review.pass ? '审查通过' : '审查未通过，进入修正',
    })
    if (review.pass) return lockTruthBlueprint(session, current, difficulty)
    if (revise === 2) throw new Error('真相审查连续未通过：' + review.advice.slice(0, 500))
    try {
      current = await reviseBlueprint(session, current, review.advice, difficulty, callbacks)
      reportStage(callbacks, 'truth_revise', { status: 'done', note: '第 ' + (revise + 1) + ' 次修正完成' })
    } catch (error) {
      if (error instanceof FormatRepairNeededError) {
        // 修完蓝图必须重新走审查，不能直接锁定。
        attachStageResume<CaseBlueprint>(error, callbacks, (value, active) => continueTruthPipeline(session, value, difficulty, active))
      }
      throw error
    }
    review = null
  }
  return lockTruthBlueprint(session, current, difficulty)
}

/** 生成并审查一份完整蓝图；最多 3 次生成调用重试、2 次定向修正。 */
export async function generateBlueprint(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks = {},
): Promise<CaseBlueprint> {
  let errors = ''
  let blueprint: CaseBlueprint | null = null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      blueprint = await generateBlueprintOnce(session, difficulty, callbacks, errors)
      reportStage(callbacks, 'truth_generate', { status: 'done', note: '第 ' + (attempt + 1) + ' 次提交通过结构校验' })
      break
    } catch (error) {
      // 格式修复失败必须交给玩家选择，不能被「重试 3 次」静默吞掉。
      if (error instanceof FormatRepairNeededError) {
        attachStageResume<CaseBlueprint>(error, callbacks, (value, active) => continueTruthPipeline(session, value, difficulty, active))
        reportStage(callbacks, 'truth_generate', { status: 'failed', error: error.message })
        throw error
      }
      // 玩家主动取消不能被“重试 3 次”吞掉；否则点了取消还会继续烧三次生成。
      if (callbacks.signal?.aborted) throw error
      errors = error instanceof Error ? error.message : String(error)
      reportStage(callbacks, 'truth_generate', { status: 'failed', error: errors })
    }
  }
  if (!blueprint) throw new Error('真相生成连续失败：' + errors)
  return continueTruthPipeline(session, blueprint, difficulty, callbacks)
}
