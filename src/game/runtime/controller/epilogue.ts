/**
 * 游戏控制器 · 结局归档与后日谈（写作、重写、接受结局摘要）。
 * 从 game-controller.ts 原样拆出。
 */

import type { EndingOutcome, GameState } from '../../domain/state'
import { validateEpilogueOutput } from '../../engine/format-contracts'
import { FormatRepairNeededError } from '../../engine/format-repair'
import { toNarratorStaticView } from '../../engine/projection'
import { buildHistoryMessages, fillPromptVariables, renderNarratorStatic } from '../../engine/prompt-builder'
import {
  appendTranscript,
  checkpoint,
  cloneState,
  logFlow,
  persistStep,
  promptText,
  recordJournalTurn,
  reportStage,
  reportValidation,
} from './session'
import { attachStageResume, runStageValidation } from './stage-validation'
import type { GameCallbacks, GameSession, PendingVerdict } from './types'

export function branchStatusOfOutcome(outcome: EndingOutcome): 'win' | 'lose' | 'social_fail' {
  if (outcome === 'win') return 'win'
  if (outcome === 'social_fail') return 'social_fail'
  return 'lose'
}

function npcAttitudeLabel(attitude: string): string {
  if (attitude === 'cooperative') return '配合'
  if (attitude === 'guarded') return '戒备'
  if (attitude === 'hostile') return '敌对'
  if (attitude === 'fled') return '已离开'
  return attitude
}

function buildEpilogueRuntimeSummary(
  session: GameSession,
  ending: { outcome: string; summary: string },
  verdict: PendingVerdict | null,
): string {
  const discovered = Object.values(session.state.discoveredEvidence ?? []).map((item) => item.title)
  const metNpcs: string[] = []
  for (const npc of session.blueprint?.npcs ?? []) {
    const runtime = session.state.npcStates?.[npc.id]
    if (!runtime?.met) continue
    metNpcs.push(npc.name + '（' + npcAttitudeLabel(runtime.attitude) + '）')
  }
  return [
    '【本局运行时事实】',
    '结局：' + ending.outcome,
    '结局摘要：' + ending.summary,
    '玩家指认对象：' + (verdict?.targetText || verdict?.conclusionText || '（无）'),
    '已发现证据标题：' + (discovered.length > 0 ? discovered.join('；') : '（无）'),
    '已出场 NPC 与最终态度：' + (metNpcs.length > 0 ? metNpcs.join('；') : '（无）'),
    '只可使用以上已发生事实与静态蓝图；不得新增未出场人物，不得改写真相。',
  ].join('\n')
}

export async function writeEpilogue(
  session: GameSession,
  callbacks: GameCallbacks = {},
  verdict: PendingVerdict | null = null,
): Promise<void> {
  if (!session.blueprint || !session.state.ending) return
  const ending = session.state.ending
  if (ending.epilogueText.trim()) return
  const beforeEpilogue = cloneState(session.state)
  const epilogueTurnId = session.runId + ':epilogue:' + (session.turnSeq + 1)
  const staticView = toNarratorStaticView(session.blueprint)
  const prompt = fillPromptVariables(promptText('epilogue-prompt'), {
    '{{outcome}}': ending.outcome,
    '{{endingSummary}}': ending.summary,
  })
  const runtimeSummary = buildEpilogueRuntimeSummary(session, ending, verdict)
  // 后日谈要回收细节，必须拿到完整正文：玩家原文 -> AI 正文，和叙事回合同一份干净历史，不裁剪。
  const history = buildHistoryMessages(session.transcript)
  const messages = [
    // 后日谈不需要回合规则；用世界观规则 + 人类可读静态蓝图 + 完整历史 + 运行时事实收尾。
    { role: 'system' as const, content: promptText('gm-rules') + '\n\n' + renderNarratorStatic(staticView) },
    ...history,
    { role: 'user' as const, content: prompt + '\n\n' + runtimeSummary },
  ]
  const commit = (text: string, active: GameCallbacks): void => {
    reportValidation(active, { stage: 'epilogue', label: '后日谈正文', ok: true, detail: '非空纯正文' })
    commitEpilogue(session, text, epilogueTurnId, beforeEpilogue)
  }
  try {
    const run = await runStageValidation<string>({
      session,
      stage: 'epilogue',
      promptId: 'epilogue-prompt',
      turnId: epilogueTurnId,
      messages,
      tools: [],
      callbacks,
      validate: validateEpilogueOutput,
    })
    commit(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'epilogue', { status: 'failed', note: '后日谈格式未通过，等待玩家选择重试、重新生成或使用摘要' })
      callbacks.onWarning?.('后日谈格式未通过：可以再修复一次、重新生成后日谈，或使用结局摘要结束。')
      attachStageResume<string>(error, callbacks, commit)
      throw error
    }
    reportValidation(callbacks, { stage: 'epilogue', label: '后日谈生成', ok: false, errors: [error instanceof Error ? error.message : String(error)] })
    reportStage(callbacks, 'epilogue', { status: 'failed', note: '后日谈生成失败，等待玩家选择重试或使用摘要' })
    callbacks.onWarning?.('后日谈生成失败：可以重新生成后日谈，或使用结局摘要结束。')
    throw error
  }
}

/** 把后日谈正文写进结局、transcript、checkpoint 与运行记录；成功/玩家接受摘要共用。 */
function commitEpilogue(
  session: GameSession,
  text: string,
  epilogueTurnId: string,
  beforeEpilogue: GameState,
): void {
  session.state = {
    ...session.state,
    ending: {
      ...session.state.ending!,
      epilogueText: text,
    },
  }
  const epilogueEntry = appendTranscript(session, 'epilogue', '', text, epilogueTurnId)
  persistStep(session, epilogueEntry, checkpoint(session, 'accuse', session.state.turnCount, '结局后日谈', epilogueTurnId))
  recordJournalTurn(session, {
    turnId: epilogueTurnId,
    turnNumber: session.state.turnCount,
    stepType: 'epilogue',
    action: '结局后日谈',
    body: text,
    options: [],
    stateBefore: beforeEpilogue,
    stateAfter: session.state,
    ending: session.state.ending?.outcome ?? null,
  })
}

/** 后日谈失败后只重试后日谈；不重开裁决，也不要求 pending 仍存在（刷新后也能用）。 */
export async function regenerateEpilogue(session: GameSession, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint || !session.state.ending) throw new Error('本局还没有结局')
  await writeEpilogue(session, callbacks, session.pendingVerdict)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
  }
  logFlow(session, 'accuse', 'done', { outcome: session.state.ending.outcome })
  return session.state
}

/** 玩家选择“使用结局摘要”时，不调用模型，直接把摘要落成后日谈。 */
export function acceptEndingSummary(session: GameSession): GameState {
  const ending = session.state.ending
  if (!ending) throw new Error('本局还没有结局')
  if (ending.epilogueText.trim()) return session.state
  const before = cloneState(session.state)
  const epilogueTurnId = session.runId + ':epilogue:' + (session.turnSeq + 1)
  commitEpilogue(session, ending.summary, epilogueTurnId, before)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(ending.outcome))
  }
  logFlow(session, 'accuse', 'done', { outcome: ending.outcome })
  return session.state
}
