/**
 * 游戏控制器 · 开场：startGame 与选难度后的整条开局链路。
 * 从 game-controller.ts 原样拆出。
 */

import type { Difficulty } from '../../domain/blueprint'
import type { GameState } from '../../domain/state'
import { type StartGameValue, validateStartGameOutput } from '../../engine/format-contracts'
import { FormatRepairNeededError, singleToolArgs, stageOutputOf } from '../../engine/format-repair'
import { toNarratorStaticView } from '../../engine/projection'
import { fillPromptVariables, renderNarratorStatic } from '../../engine/prompt-builder'
import { applyStartGame } from '../../engine/state-reducer'
import { callStage } from '../llm-client'
import { runInTransaction } from '../transaction'
import { generateBlueprint } from './prep'
import {
  checkpoint,
  cloneState,
  logFlow,
  logTurn,
  noteInputs,
  nowIso,
  persistStep,
  promptText,
  recordJournalEvent,
  recordJournalTurn,
  reportStage,
  reportValidation,
  skeleton,
  stageTools,
  suspicionInputs,
} from './session'
import { attachStageResume, runStageValidation } from './stage-validation'
import type { GameCallbacks, GameSession } from './types'

/* ------------------------------------------------------------------ */
/* 开场                                                                */
/* ------------------------------------------------------------------ */

export async function startGame(
  session: GameSession,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能开局')
  const staticView = toNarratorStaticView(session.blueprint)
  const prompt = fillPromptVariables(promptText('start-game-prompt'), {
    '{{caseName}}': session.blueprint.caseName,
    '{{sceneDesc}}': session.blueprint.premise.sceneDesc,
    '{{difficulty}}': session.state.difficulty ?? '标准',
  })
  const messages = [
    { role: 'system' as const, content: skeleton() + '\n\n' + renderNarratorStatic(staticView) },
    { role: 'user' as const, content: prompt },
  ]
  const openingTurnId = session.runId + ':opening:1'
  const tools = stageTools('opening')
  let output = stageOutputOf(await callStage(messages, tools, {
    stage: 'opening',
    promptId: 'start-game-prompt',
    runId: session.runId,
    turnId: openingTurnId,
    callbacks,
  }))
  if (!singleToolArgs(output, 'start_game')) {
    reportValidation(callbacks, { stage: 'opening', label: '开场工具调用', ok: false, errors: ['第一次开场没有调用 start_game，已请求补调'] })
    // 正文已写但漏调工具：不丢正文，补一次只要求调用工具的回合；补调仍失败再进共享格式修复。
    const fallbackBody = String(output.content ?? '').trim()
    output = stageOutputOf(await callStage([
      ...messages,
      { role: 'assistant' as const, content: fallbackBody },
      { role: 'user' as const, content: '你还没有调用 start_game。请立即调用 start_game，把刚才的完整正文放进 body，并补全 options/首批证据/笔记/疑点。' },
    ], tools, {
      stage: 'opening',
      promptId: 'start-game-prompt',
      runId: session.runId,
      turnId: openingTurnId,
      callbacks,
      kind: 'tool-repair',
      repairOfTurnId: openingTurnId,
      repairAttempt: 1,
      validationCodes: ['opening.missing_tool'],
    }))
    if (!singleToolArgs(output, 'start_game')) {
      reportValidation(callbacks, { stage: 'opening', label: '开场工具补调', ok: false, errors: ['补调后仍没有调用 start_game；转入格式修复'] })
    }
  }
  // 修复不允许改写已经写好的开场正文：只要原输出里有正文，就强制沿用。
  const originalBody = (() => {
    const args = singleToolArgs(output, 'start_game')
    return String(args?.body ?? output.content ?? '').trim()
  })()
  const applyOpening = async (value: StartGameValue, active: GameCallbacks): Promise<void> => {
    const body = originalBody || value.body
    const options = [...value.options]
    const beforeOpening = cloneState(session.state)
    const openingTurnSeq = session.turnSeq + 1
    const draft = {
      state: session.state,
      transcript: session.transcript,
      checkpoint: null,
      turnId: openingTurnId,
      callCount: 0,
    }
    const committedOpening = await runInTransaction(draft, openingTurnId, () => {
      draft.state = applyStartGame(draft.state, session.blueprint!, {
        body,
        options,
        unlockedEvidenceIds: (Array.isArray(value.args.unlockedEvidenceIds) ? value.args.unlockedEvidenceIds.map(String) : []).filter((id) => session.blueprint!.keyEvidence.some((item) => item.id === id)),
        notes: noteInputs(value.args.notes),
        suspicions: suspicionInputs(value.args.suspicions),
        sceneLocationId: value.args.sceneLocationId && session.blueprint!.locations.some((item) => item.id === String(value.args.sceneLocationId)) ? String(value.args.sceneLocationId) : undefined,
        sceneImage: value.args.sceneImage ? String(value.args.sceneImage) : undefined,
      })
      draft.state = { ...draft.state, lastAction: '' }
      draft.transcript = [...draft.transcript, {
        turnId: openingTurnId,
        stepType: 'opening',
        turnSeq: openingTurnSeq,
        playerInput: '',
        narratorBody: body,
        timestamp: nowIso(),
      }]
      return { state: draft.state, transcript: draft.transcript }
    })
    session.state = committedOpening.state
    session.transcript = committedOpening.transcript
    session.turnSeq = openingTurnSeq
    const openingEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, openingEntry, checkpoint(session, 'opening', 0, '开场', openingTurnId))
    logTurn(session, beforeOpening, session.state, '开场', session.state.options)
    logFlow(session, 'opening', 'done')
    recordJournalTurn(session, {
      turnId: openingTurnId,
      turnNumber: 0,
      stepType: 'opening',
      action: '开场',
      body,
      options: session.state.options,
      stateBefore: beforeOpening,
      stateAfter: session.state,
    })
    reportStage(active, 'opening', { status: 'done' })
  }
  try {
    const run = await runStageValidation<StartGameValue>({
      session,
      stage: 'opening',
      promptId: 'start-game-prompt',
      turnId: openingTurnId,
      messages,
      tools,
      callbacks,
      validate: validateStartGameOutput,
      primary: async () => output,
    })
    await applyOpening(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'opening', { status: 'failed', error: error.message })
      attachStageResume<StartGameValue>(error, callbacks, applyOpening)
    }
    throw error
  }
  return session.state
}

/** 完整开局面:生成蓝图 + 原子开场。UI 的「选择难度」直接调它。 */
export async function chooseDifficulty(
  session: GameSession,
  difficulty: Difficulty,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (session.state.phase !== 'difficulty-select') throw new Error('当前阶段不能选择难度')
  session.state = { ...session.state, difficulty }
  recordJournalEvent(session, 'difficulty_select', difficulty, { difficulty })
  await generateBlueprint(session, difficulty, callbacks)
  session.state = { ...session.state, difficulty }
  return startGame(session, callbacks)
}
