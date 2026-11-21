/**
 * 游戏控制器 · 普通行动回合（含 State-Sync 补登）与思维殿堂（推理复盘）。
 * 从 game-controller.ts 原样拆出。
 */

import type { GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'
import {
  type ReasoningValue,
  type SubmitTurnValue,
  validateReasoningOutput,
  validateStateSyncOutput,
  validateSubmitTurnOutput,
} from '../../engine/format-contracts'
import { FormatRepairNeededError, singleToolArgs, stageOutputOf } from '../../engine/format-repair'
import { toNarratorStaticView, toNarratorTurnView, toPlayerView } from '../../engine/projection'
import {
  buildNarratorMessages,
  buildReasoningMessages,
  DEFAULT_REASONING_PROTOCOL,
} from '../../engine/prompt-builder'
import {
  applyMindPalace,
  applyTurnPatch,
  clearTurnFlags,
  isEvidenceUnlockable,
  StateReducerError,
  type TurnPatch,
} from '../../engine/state-reducer'
import { auditTurnSubmission, buildStateSyncMessages, type StateSyncPatch } from '../../engine/state-sync'
import { callStage } from '../llm-client'
import { runInTransaction } from '../transaction'
import { writeEpilogue } from './epilogue'
import { normalizeNpcDeltas, normalizeRiskDelta, normalizeSuspicionKey, visibleLinkIdsOf } from './normalize'
import {
  appendTranscript,
  checkpoint,
  cloneState,
  logFlow,
  logTurn,
  noteInputs,
  nowIso,
  persistStep,
  promptText,
  recordJournalTurn,
  reportStage,
  reportValidation,
  skeleton,
  stageTools,
  suspicionInputs,
} from './session'
import { attachStageResume, runStageValidation, runStageValidationSafe } from './stage-validation'
import type { GameCallbacks, GameSession } from './types'

/* ------------------------------------------------------------------ */
/* 普通行动                                                            */
/* ------------------------------------------------------------------ */

function evidenceCandidates(session: GameSession) {
  if (!session.blueprint) return []
  const discovered = new Set(Object.keys(session.state.discoveredEvidence))
  return session.blueprint.keyEvidence
    .filter((item) => !discovered.has(item.id))
    .map((item) => ({ id: item.id, title: item.title, evidence: item.evidence, accessPaths: item.accessPaths }))
}

function mergeSyncPatch(
  args: Record<string, unknown>,
  patch: StateSyncPatch,
  hasSubmitTurn: boolean,
): Record<string, unknown> {
  const next = { ...args }
  if (patch) {
    const existingEvidence = Array.isArray(next.unlockedEvidenceIds) ? next.unlockedEvidenceIds.map(String) : []
    // 证据 ID 做并集：主模型可能填了 ev-1 却漏了正文里的 ev-2；补丁的 ev-2 不能因为
    // 已有任意 ID 就被丢掉。合并后仍会走 isEvidenceUnlockable 的 accessPath gate。
    if (patch.unlockedEvidenceIds.length) {
      next.unlockedEvidenceIds = [...new Set([...existingEvidence, ...patch.unlockedEvidenceIds])]
    }
    if (patch.options.length && (!Array.isArray(next.options) || next.options.length === 0)) next.options = patch.options
    if (patch.npcDeltas.length) {
      const existing = normalizeNpcDeltas(next.npcDeltas)
      if (!hasSubmitTurn || existing.length === 0) {
        const byId = new Map(existing.map((item) => [item.npcId, item]))
        for (const item of patch.npcDeltas) byId.set(item.npcId, { ...(byId.get(item.npcId) ?? { npcId: item.npcId }), ...item })
        next.npcDeltas = [...byId.values()]
      }
    }
    if (patch.riskDelta && next.riskDelta === undefined) next.riskDelta = patch.riskDelta
    if (patch.sceneLocationId && !next.sceneLocationId) next.sceneLocationId = patch.sceneLocationId
  }
  return next
}

async function syncTurnPatch(
  session: GameSession,
  args: Record<string, unknown>,
  body: string,
  playerInput: string,
  hasSubmitTurn: boolean,
  callbacks: GameCallbacks,
): Promise<Record<string, unknown>> {
  if (!session.blueprint) return args
  const available = evidenceCandidates(session)
  const locations = session.blueprint.locations.map((location) => ({
    id: location.id,
    name: location.name,
    connectedIds: [...location.connectedIds],
  }))
  const npcCandidates = session.blueprint.npcs.map((npc) => {
    const runtime = session.state.npcStates?.[npc.id]
    return {
      id: npc.id,
      name: npc.name,
      attitude: runtime?.attitude ?? npc.initialAttitude,
      locationId: runtime?.locationId ?? npc.initialLocationId,
      fled: runtime?.attitude === 'fled',
    }
  })
  const issues = auditTurnSubmission({
    body,
    playerInput,
    protectedActions: session.blueprint.riskRules.protectedActions,
    hasSubmitTurn,
    submitTurn: hasSubmitTurn ? { body } : null,
    unlockedEvidenceIds: Array.isArray(args.unlockedEvidenceIds) ? args.unlockedEvidenceIds.map(String) : [],
    npcDeltas: normalizeNpcDeltas(args.npcDeltas),
    riskDelta: normalizeRiskDelta(args.riskDelta) as never,
    availableEvidence: available,
    npcs: npcCandidates,
    riskRules: session.blueprint.riskRules.triggers.map((text) => ({ text })),
    discoveredEvidenceIds: Object.keys(session.state.discoveredEvidence),
    currentLocationId: session.state.currentLocationId,
    locations,
  })
  if (issues.length === 0) {
    reportValidation(callbacks, { stage: 'turn', label: '行动字段完整性', ok: true, detail: '无需状态补全' })
    return args
  }
  reportValidation(callbacks, {
    stage: 'turn',
    label: '行动字段完整性',
    ok: false,
    errors: issues.map((item) => item.code + '：' + item.message),
    detail: '触发状态补全',
  })
  callbacks.onStateSync?.({ issues: issues.map((item) => item.code + ':' + item.message), used: true })
  const messages = buildStateSyncMessages({
    body,
    systemPrompt: promptText('state-sync'),
    playerInput,
    protectedActions: session.blueprint.riskRules.protectedActions,
    hasSubmitTurn,
    unlockedEvidenceIds: Array.isArray(args.unlockedEvidenceIds) ? args.unlockedEvidenceIds.map(String) : [],
    npcDeltas: normalizeNpcDeltas(args.npcDeltas),
    riskDelta: normalizeRiskDelta(args.riskDelta) as never,
    availableEvidence: available,
    npcs: npcCandidates,
    riskRules: session.blueprint.riskRules.triggers.map((text) => ({ text })),
    discoveredEvidenceIds: Object.keys(session.state.discoveredEvidence),
    currentLocationId: session.state.currentLocationId,
    locations,
  })
  try {
    // State-Sync 保留为独立的语义字段补全契约；这里只对「补丁 JSON 本身不合法」做结构修复。
    const allowed = {
      evidenceIds: session.blueprint.keyEvidence.map((item) => item.id),
      npcIds: session.blueprint.npcs.map((item) => item.id),
      locationIds: session.blueprint.locations.map((item) => item.id),
    }
    const outcome = await runStageValidationSafe<StateSyncPatch>({
      session,
      stage: 'state_sync',
      promptId: 'state-sync',
      turnId: session.runId + ':state_sync',
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      tools: [],
      callbacks,
      validate: (output) => validateStateSyncOutput(output, allowed),
    })
    if (outcome.ok) {
      return mergeSyncPatch(args, outcome.value, hasSubmitTurn)
    }
    callbacks.onWarning?.('状态补全失败，本回合已使用中性兜底选项；正文与已发现证据不受影响。')
  } catch (error) {
    // 用户取消时不得退化成“State-Sync 失败但照样提交”；那会让取消按钮看起来无效。
    if (callbacks.signal?.aborted) throw error
    // State-Sync 失败不阻塞，但必须让玩家知道这一回合的结构化字段用了兜底。
    const message = error instanceof Error ? error.message : String(error)
    reportValidation(callbacks, { stage: 'state_sync', label: '补丁调用', ok: false, errors: [message] })
    callbacks.onWarning?.('状态补全失败，本回合已使用中性兜底选项；正文与已发现证据不受影响。')
  }
  // 兜底只补「不带事实判断」的行动建议；证据解锁必须来自模型/补丁 + accessPaths 校验。
  // 也不复用上一回合 options：正文-only 时玩家可能已经移动/调查过，旧选项会把人钉在原地。
  const next = { ...args }
  if (!Array.isArray(next.options) || next.options.length === 0) {
    next.options = ['继续观察四周', '与在场人物交谈', '整理已有线索']
  }
  return next
}

export async function act(session: GameSession, playerInput: string, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能行动')
  session.pendingVerdict = null
  const clean = String(playerInput ?? '').trim()
  if (!clean) throw new Error('玩家行动不能为空')
  const beforeTurn = cloneState(session.state)
  const turnNumber = session.state.turnCount + 1
  const turnSeq = session.turnSeq + 1
  const turnId = session.runId + ':turn:' + turnSeq
  const staticView = toNarratorStaticView(session.blueprint)
  const turnView = toNarratorTurnView({ blueprint: session.blueprint, state: session.state })
  const messages = buildNarratorMessages({
    skeleton: skeleton(),
    staticView,
    systemSuffix: promptText('action-protocol'),
    turnView,
    transcript: session.transcript,
    playerInput: clean,
  })
  const tools = stageTools('turn')
  const output = stageOutputOf(await callStage(messages, tools, {
    stage: 'turn', promptId: 'action-protocol', runId: session.runId,
    turn: turnNumber, turnId, callbacks,
  }))
  // 格式修复只能把已有正文搬进 submit_turn.body，绝不能新写正文。
  const primaryArgs = singleToolArgs(output, 'submit_turn')
  const originalBody = String(primaryArgs?.body ?? output.content ?? '').trim()
  const commitTurn = async (value: SubmitTurnValue, active: GameCallbacks): Promise<void> => {
    const body = originalBody || value.body
    if (!body) throw new Error('本回合没有正文，无法提交')
    const synced = await syncTurnPatch(session, { ...value.args, body }, body, clean, value.usedTool, active)
    const options = Array.isArray(synced.options) ? synced.options.map(String).map((item) => item.trim()).filter(Boolean) : []
    if (options.length === 0) options.push('继续观察四周', '与在场人物交谈', '整理已有线索')
    const requestedEvidenceIds = (Array.isArray(synced.unlockedEvidenceIds) ? synced.unlockedEvidenceIds.map(String) : []).filter((id) => session.blueprint!.keyEvidence.some((item) => item.id === id))
    const gateLocationId = synced.sceneLocationId ? String(synced.sceneLocationId) : session.state.currentLocationId
    const unlockedEvidenceIds = requestedEvidenceIds.filter((id) => isEvidenceUnlockable(session.state, session.blueprint!, id, gateLocationId))
    if (unlockedEvidenceIds.length !== requestedEvidenceIds.length) {
      console.warn('[game] 丢弃 ' + (requestedEvidenceIds.length - unlockedEvidenceIds.length) + ' 个当前 gate 不满足的 evidence ID')
    }
    // links 是风味补充：模型偶尔会链到 NPC/地点等非证据 ID，直接在 controller 丢弃，
    // 不因此毁掉整回合正文。真正的 schema 校验仍在 reducer。
    const visibleLinkIds = visibleLinkIdsOf(session.state, unlockedEvidenceIds)
    const links = (Array.isArray(synced.links) ? synced.links as Array<Record<string, unknown> | null> : [])
      .filter((link): link is Record<string, unknown> => !!link && typeof link === 'object')
      .filter((link) => visibleLinkIds.has(String(link.fromId)) && visibleLinkIds.has(String(link.toId)))
    if (Array.isArray(synced.links) && links.length !== synced.links.length) {
      console.warn('[game] 丢弃 ' + (synced.links.length - links.length) + ' 条指向非证据/非笔记的 links')
    }
    const visibleSuspicionKeys = new Set<string>([
      ...session.state.suspicions.flatMap((item) => [item.id, normalizeSuspicionKey(item.text)]),
      ...(suspicionInputs(synced.suspicions) as Array<{ text: string }>).map((item) => normalizeSuspicionKey(item.text)),
    ])
    const resolvedSuspicions = (Array.isArray(synced.resolvedSuspicions) ? synced.resolvedSuspicions as Array<Record<string, unknown> | null> : [])
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .filter((item) => visibleSuspicionKeys.has(normalizeSuspicionKey(item.idOrText)))
    if (Array.isArray(synced.resolvedSuspicions) && resolvedSuspicions.length !== synced.resolvedSuspicions.length) {
      console.warn('[game] 丢弃 ' + (synced.resolvedSuspicions.length - resolvedSuspicions.length) + ' 条找不到目标的 resolvedSuspicions')
    }
    const patch: TurnPatch = {
      body,
      options,
      unlockedEvidenceIds,
      notes: noteInputs(synced.notes) as TurnPatch['notes'],
      suspicions: suspicionInputs(synced.suspicions) as TurnPatch['suspicions'],
      resolvedSuspicions: resolvedSuspicions as unknown as TurnPatch['resolvedSuspicions'],
      links: links as unknown as TurnPatch['links'],
      npcDeltas: normalizeNpcDeltas(synced.npcDeltas).filter((item) => session.blueprint!.npcs.some((npc) => npc.id === item.npcId)),
      riskDelta: normalizeRiskDelta(synced.riskDelta),
      sceneLocationId: synced.sceneLocationId ? String(synced.sceneLocationId) : undefined,
      sceneImage: synced.sceneImage ? String(synced.sceneImage) : undefined,
    }
    // 提交段事务：LLM 已返回，apply + transcript 在草稿上完成；失败不碰真实 session。
    // 不把 LLM 调用包进事务，避免几分钟持锁。
    const draft = {
      state: cloneState(session.state),
      transcript: [...session.transcript],
      checkpoint: null,
      turnId,
      callCount: 0,
    }
    let committed: { state: GameState; transcript: TranscriptEntry[] }
    try {
      committed = await runInTransaction(draft, turnId, () => {
        draft.state = applyTurnPatch(clearTurnFlags(draft.state), session.blueprint!, patch, {
          turnId, turnNumber, playerAction: clean,
        })
        draft.transcript = [...draft.transcript, {
          turnId,
          stepType: 'action',
          turnSeq,
          playerInput: clean,
          narratorBody: body,
          timestamp: nowIso(),
        }]
        return { state: draft.state, transcript: draft.transcript }
      })
    } catch (error) {
      if (error instanceof StateReducerError) throw new Error('状态归约失败：' + error.message)
      throw error
    }
    session.state = committed.state
    session.transcript = committed.transcript
    session.turnSeq = turnSeq
    const actionEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, actionEntry, checkpoint(session, 'action', turnNumber, clean, turnId))
    logTurn(session, beforeTurn, session.state, clean, session.state.options)
    logFlow(session, 'turn', session.state.phase === 'ended' ? 'ended' : 'done')
    recordJournalTurn(session, {
      turnId,
      turnNumber,
      stepType: 'turn',
      action: clean,
      body,
      options,
      stateBefore: beforeTurn,
      stateAfter: session.state,
    })
    if (session.state.phase === 'ended' && session.state.ending?.outcome === 'social_fail') {
      await writeEpilogue(session, active)
      if (session.caseInstanceId && session.branchId) {
        session.store.setBranchStatus(session.caseInstanceId, session.branchId, 'social_fail')
      }
    }
  }
  try {
    const run = await runStageValidation<SubmitTurnValue>({
      session,
      stage: 'turn',
      promptId: 'action-protocol',
      turnId,
      messages,
      tools,
      callbacks,
      validate: validateSubmitTurnOutput,
      primary: async () => output,
    })
    await commitTurn(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'turn', { status: 'failed', error: error.message })
      attachStageResume<SubmitTurnValue>(error, callbacks, commitTurn)
    }
    throw error
  }
  return session.state
}

/* ------------------------------------------------------------------ */
/* 思维殿堂                                                            */
/* ------------------------------------------------------------------ */

export async function submitHypothesis(
  session: GameSession,
  hypothesis: string,
  callbacks: GameCallbacks = {},
): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能推理')
  session.pendingVerdict = null
  const clean = String(hypothesis ?? '').trim()
  if (!clean) throw new Error('推理内容不能为空')
  const beforeReasoning = cloneState(session.state)
  const view = toPlayerView({ blueprint: session.blueprint, state: session.state })
  // 玩家推理只通过 renderReasoningUser 的 <player_hypothesis> 转义围栏进入 user；
  // 提示词文件不再二次插值原文，避免重复和未转义。
  const messages = buildReasoningMessages({
    view,
    hypothesis: clean,
    system: promptText('reasoning-prompt'),
    protocol: DEFAULT_REASONING_PROTOCOL,
  })
  const reasoningTurnId = session.runId + ':reasoning:' + (session.turnSeq + 1)
  const tools = stageTools('reasoning')
  const applyReasoning = (value: ReasoningValue, active: GameCallbacks): void => {
    session.state = applyMindPalace(session.state, { mode: value.mode, feedback: value.feedback, turnId: reasoningTurnId, hypothesis: clean })
    const reasoningEntry = appendTranscript(session, 'reasoning', clean, value.feedback, reasoningTurnId)
    persistStep(session, reasoningEntry, checkpoint(session, 'reasoning', session.state.turnCount, '推理复盘', reasoningTurnId))
    logTurn(session, beforeReasoning, session.state, '推理复盘', [])
    recordJournalTurn(session, {
      turnId: reasoningTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'reasoning',
      action: clean,
      body: value.feedback,
      options: [],
      stateBefore: beforeReasoning,
      stateAfter: session.state,
    })
    reportStage(active, 'reasoning', { status: 'done' })
  }
  try {
    const run = await runStageValidation<ReasoningValue>({
      session,
      stage: 'reasoning',
      promptId: 'reasoning-prompt',
      turnId: reasoningTurnId,
      messages,
      tools,
      callbacks,
      validate: validateReasoningOutput,
    })
    applyReasoning(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'reasoning', { status: 'failed', error: error.message })
      attachStageResume<ReasoningValue>(error, callbacks, applyReasoning)
    }
    throw error
  }
  return session.state
}
