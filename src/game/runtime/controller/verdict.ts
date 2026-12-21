/**
 * 游戏控制器 · 终局裁决：prepareVerdict → 指认回弹 / confirmVerdict。
 * 从 game-controller.ts 原样拆出。
 */

import type { GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'
import type { AccusationFailureContext } from '../../domain/views'
import {
  type ReboundValue,
  validateReboundOutput,
  validateVerdictOutput,
  type VerdictValue,
} from '../../engine/format-contracts'
import { FormatRepairNeededError, stageOutputOf } from '../../engine/format-repair'
import { toJudgeView, toNarratorStaticView, toNarratorTurnView } from '../../engine/projection'
import {
  buildAccusationReboundMessages,
  buildJudgeMessages,
  DEFAULT_JUDGE_PROTOCOL,
} from '../../engine/prompt-builder'
import {
  applyAccusationCaseClosed,
  applyFailedAccusation,
  applyTurnPatch,
  applyVerdict,
  clearTurnFlags,
  REBOUND_RISK_REASON,
  sanitizeTurnPatch,
  StateReducerError,
  type TurnPatch,
} from '../../engine/state-reducer'
import { planVerdict } from '../../engine/verdict'
import { callStage } from '../llm-client'
import { runInTransaction } from '../transaction'
import { branchStatusOfOutcome, markBranchEnded, writeEpilogue } from './epilogue'
import { assertNoPendingRebound, normalizeNpcDeltas, normalizeSuspicionKey, visibleLinkIdsOf } from './normalize'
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
  reportPatchAdjustments,
  reportStage,
  reportValidation,
  skeleton,
  stageTools,
  suspicionInputs,
} from './session'
import { attachStageResume, runStageValidation } from './stage-validation'
import type { GameCallbacks, GameSession, PendingVerdict } from './types'

/* ------------------------------------------------------------------ */
/* 终局裁决                                                            */
/* ------------------------------------------------------------------ */

function normalizeCited(value: unknown, allowed: Set<string>): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value.map(String).map((item) => item.trim()).filter((item) => allowed.has(item)))]
}

export async function prepareVerdict(
  session: GameSession,
  rawClaim: string,
  attachedEvidenceIds: string[] = [],
  callbacks: GameCallbacks = {},
): Promise<PendingVerdict> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  if (session.state.phase !== 'playing') throw new Error('当前阶段不能发起终局裁决')
  // 上一次主张已确认、现场反应还没写完：先补写，不能换个说法重新指认（否则等于零代价撤回）
  assertNoPendingRebound(session)
  const rawText = String(rawClaim ?? '').trim()
  if (!rawText) throw new Error('终局主张不能为空')
  const discovered = Object.keys(session.state.discoveredEvidence)
  const allowed = new Set(discovered)
  const attached = normalizeCited(attachedEvidenceIds, allowed)
  const view = toJudgeView({
    blueprint: session.blueprint,
    state: session.state,
    claim: {
      // 原文只进 user 的转义围栏；targetText/conclusionText 留给裁判输出，不再预填整段原文。
      rawText,
      targetText: '',
      conclusionText: '',
      citedEvidenceIds: attached,
      unmappedQuotes: [],
    },
  })
  const messages = buildJudgeMessages({
    view,
    system: promptText('verdict-judge-prompt'),
    protocol: DEFAULT_JUDGE_PROTOCOL,
  })
  // 每次发起指认都拿一个新序号：prepare → cancel → prepare 必须是两条独立记录。
  // 不能再用 turnSeq：取消不会推进 turnSeq，后一条会把前一条覆盖掉（buildRunJournal 按 turnId 归并）。
  session.pendingRebound = null
  const accusationSeq = session.accusationSeq + 1
  session.accusationSeq = accusationSeq
  const accuseTurnId = session.runId + ':accuse:' + accusationSeq
  const tools = stageTools('accuse')
  const applyVerdict = (value: VerdictValue, active: GameCallbacks): PendingVerdict => {
    const cited = normalizeCited([
      ...attached,
      ...(Array.isArray(value.args.citedEvidenceIds) ? value.args.citedEvidenceIds : []),
    ], allowed)
    const pending: PendingVerdict = {
      rawText,
      targetText: value.targetText,
      conclusionText: value.conclusionText,
      citedEvidenceIds: cited,
      unmappedQuotes: Array.isArray(value.args.unmappedQuotes) ? value.args.unmappedQuotes.map(String).filter(Boolean) : [],
      verdict: value.verdict,
      ...(value.loseReasonType ? { loseReasonType: value.loseReasonType } : {}),
      reason: value.reason,
      missingEvidenceIds: Array.isArray(value.args.missingEvidenceIds) ? value.args.missingEvidenceIds.map(String) : [],
    }
    session.pendingVerdict = pending
    recordJournalTurn(session, {
      turnId: accuseTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'verdict',
      action: rawText,
      body: [pending.targetText, pending.conclusionText].filter(Boolean).join('｜') || pending.reason,
      options: [],
      stateBefore: cloneState(session.state),
      stateAfter: cloneState(session.state),
    })
    reportStage(active, 'accuse', { status: 'done' })
    return pending
  }
  try {
    const run = await runStageValidation<VerdictValue>({
      session,
      stage: 'accuse',
      promptId: 'verdict-judge-prompt',
      turnId: accuseTurnId,
      messages,
      tools,
      callbacks,
      validate: validateVerdictOutput,
    })
    return applyVerdict(run.value, callbacks)
  } catch (error) {
    if (error instanceof FormatRepairNeededError) {
      reportStage(callbacks, 'accuse', { status: 'failed', error: error.message })
      attachStageResume<VerdictValue>(error, callbacks, applyVerdict)
    }
    throw error
  }
}

/** 回弹缺 options 时的确定性兜底：不为了补字段再调一次模型。 */
const REBOUND_FALLBACK_OPTIONS = ['收住话头，先看对方反应', '换个方向核实', '先离开这里']

/**
 * 回弹 transcript 的 playerInput：干净人话摘要。
 * 不拼 consequenceType / riskDelta / JSON 字段名，避免下一回合拼 history 时触发上下文自审。
 */
function reboundPlayerInput(pending: PendingVerdict): string {
  const target = pending.targetText.trim() || '（未明确对象）'
  const conclusion = pending.conclusionText.trim()
  return '（当场指认未成立）对象：' + target + (conclusion ? '；主张：' + conclusion : '')
}

/**
 * 后果 AI：写被驳回后的现场反应，并给出 riskDelta / consequenceType。
 *
 * 状态只在事务里落一次：
 * 1. applyFailedAccusation 只加失败次数；
 * 2. applyTurnPatch 应用正文 / options / riskDelta，turnCount 只在这里 +1；
 * 3. consequenceType === case_closed 时再落 lose_wrong_target。
 * 模型失败/取消时不做任何状态变更，pendingRebound 保留，玩家只能重试 / 重新生成这次回弹；
 * 回弹写完之前行动、推理与再次指认都会被拒绝（assertNoPendingRebound），不能零代价撤回。
 */
async function runAccusationRebound(session: GameSession, callbacks: GameCallbacks = {}): Promise<void> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')
  const pendingRebound = session.pendingRebound
  if (!pendingRebound) throw new Error('没有待生成的回弹')
  const pending = pendingRebound.pending
  const beforeTurn = cloneState(session.state)
  const turnNumber = session.state.turnCount + 1
  const turnSeq = session.turnSeq + 1
  const turnId = session.runId + ':rebound:' + turnSeq
  const staticView = toNarratorStaticView(session.blueprint)
  const turnView = toNarratorTurnView({ blueprint: session.blueprint, state: session.state })
  const previousFailures = Number.isFinite(session.state.failedAccusationCount)
    ? Math.max(0, Math.trunc(session.state.failedAccusationCount))
    : 0
  const failure: AccusationFailureContext = {
    ...(pending.loseReasonType ? { loseReasonType: pending.loseReasonType } : {}),
    targetText: pending.targetText,
    conclusionText: pending.conclusionText,
    judgeReason: pending.reason,
    failedAccusationCount: previousFailures + 1,
    difficulty: session.state.difficulty,
  }
  const messages = buildAccusationReboundMessages({
    skeleton: skeleton(),
    staticView,
    systemSuffix: promptText('accusation-rebound-prompt'),
    turnView,
    transcript: session.transcript,
    failure,
  })
  const tools = stageTools('accusation_rebound')
  const output = stageOutputOf(await callStage(messages, tools, {
    stage: 'accusation_rebound',
    promptId: 'accusation-rebound-prompt',
    runId: session.runId,
    turn: turnNumber,
    turnId,
    callbacks,
  }))

  const commitRebound = async (value: ReboundValue, active: GameCallbacks): Promise<void> => {
    // 过期的「再修复一次」：回弹已经由别的入口写完，或者这条分支之后又有了新步骤
    if (!session.pendingRebound || session.turnSeq !== turnSeq - 1) {
      throw new Error('这次修复已经过期（现场反应已经写过，或之后又有了新回合）')
    }
    const body = value.body.trim()
    if (!body) throw new Error('回弹没有正文，无法提交')
    const options = value.options.length > 0 ? value.options : [...REBOUND_FALLBACK_OPTIONS]
    // 只允许「当前地点在场 NPC」的态度变化；fled / 移动一律丢弃（validator 已拦，这里是最后一道门）。
    const presentNpcIds = new Set(
      Object.entries(session.state.npcStates ?? {})
        .filter(([, runtime]) => runtime.locationId === session.state.currentLocationId)
        .map(([npcId]) => npcId),
    )
    const npcDeltas = normalizeNpcDeltas(value.args.npcDeltas)
      .filter((item) => presentNpcIds.has(item.npcId) && item.attitude !== 'fled')
      .map((item) => ({ npcId: item.npcId, attitude: item.attitude, reason: item.reason }))
    const visibleLinkIds = visibleLinkIdsOf(session.state)
    const links = (Array.isArray(value.args.links) ? value.args.links as Array<Record<string, unknown> | null> : [])
      .filter((link): link is Record<string, unknown> => !!link && typeof link === 'object')
      .filter((link) => visibleLinkIds.has(String(link.fromId)) && visibleLinkIds.has(String(link.toId)))
    const visibleSuspicionKeys = new Set<string>([
      ...session.state.suspicions.flatMap((item) => [item.id, normalizeSuspicionKey(item.text)]),
      ...suspicionInputs(value.args.suspicions).map((item) => normalizeSuspicionKey(item.text)),
    ])
    const resolvedSuspicions = (Array.isArray(value.args.resolvedSuspicions) ? value.args.resolvedSuspicions as Array<Record<string, unknown> | null> : [])
      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
      .filter((item) => visibleSuspicionKeys.has(normalizeSuspicionKey(item.idOrText)))
    const patch: TurnPatch = {
      body,
      options,
      notes: noteInputs(value.args.notes) as TurnPatch['notes'],
      suspicions: suspicionInputs(value.args.suspicions) as TurnPatch['suspicions'],
      resolvedSuspicions: resolvedSuspicions as unknown as TurnPatch['resolvedSuspicions'],
      links: links as unknown as TurnPatch['links'],
      npcDeltas,
      // 后果 AI 的 riskReason 是看着裁决说明写的，可能直接写出「冤枉了无辜的某某」：
      // 只进 journal（logFlow / 过程面板），状态里只放中性理由（reducer 另有 riskReasonPrivate 兜底）。
      riskDelta: { delta: value.riskDelta, reason: REBOUND_RISK_REASON },
      sceneImage: value.args.sceneImage ? String(value.args.sceneImage) : undefined,
      // 故意不传 unlockedEvidenceIds / sceneLocationId：回弹阶段没有这两个字段。
    }
    // 与普通行动共用同一层确定性裁剪：可选字段的小越界（如 links.relation 非法、sceneImage 过长）
    // 只丢该字段并记一条程序校验，不能因为已通过阶段校验就整条回弹提交失败。
    const { patch: safePatch, adjustments } = sanitizeTurnPatch(session.state, session.blueprint!, patch, {
      maxRiskDelta: session.state.maxRisk,
    })
    const draft = {
      state: cloneState(session.state),
      transcript: [...session.transcript],
      checkpoint: null,
      turnId,
      callCount: 0,
    }
    const playerInput = reboundPlayerInput(pending)
    let committed: { state: GameState; transcript: TranscriptEntry[] }
    try {
      committed = await runInTransaction(draft, turnId, () => {
        let next = applyFailedAccusation(clearTurnFlags(draft.state))
        next = applyTurnPatch(next, session.blueprint!, safePatch, {
          turnId,
          turnNumber,
          playerAction: playerInput,
          // 回弹是本局唯一允许一次加多点的回合；上限仍是 maxRisk，客户端不写死语义。
          maxRiskDelta: session.state.maxRisk,
          riskReasonPrivate: true,
        })
        if (value.consequenceType === 'case_closed' && next.phase === 'playing') {
          next = applyAccusationCaseClosed(next, session.blueprint!)
        }
        draft.state = next
        draft.transcript = [...draft.transcript, {
          turnId,
          stepType: 'failed_accusation',
          turnSeq,
          playerInput,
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
    session.pendingRebound = null
    reportPatchAdjustments(active, 'accusation_rebound', adjustments)
    const reboundEntry = session.transcript[session.transcript.length - 1]
    persistStep(session, reboundEntry, checkpoint(session, 'failed_accusation', turnNumber, '指认失败 · ' + (pending.targetText || '现场反应'), turnId))
    logTurn(session, beforeTurn, session.state, '指认失败', session.state.options)
    logFlow(session, 'accusation_rebound', session.state.phase === 'ended' ? 'ended' : 'done', {
      consequenceType: value.consequenceType,
      riskDelta: value.riskDelta,
      riskReason: value.riskReason,
      failedAccusationCount: session.state.failedAccusationCount,
    })
    recordJournalTurn(session, {
      turnId,
      turnNumber,
      stepType: 'failed_accusation',
      action: '指认失败 · ' + (pending.targetText || '现场反应'),
      body,
      options,
      stateBefore: beforeTurn,
      stateAfter: session.state,
    })
    // 程序门控与 Risk 落地也必须是过程面板里的一条独立记录，不混进模型调用。
    reportValidation(active, {
      stage: 'accusation_rebound',
      label: '回弹门控与 Risk 落地',
      ok: true,
      detail: 'consequenceType=' + value.consequenceType +
        '；riskDelta=' + value.riskDelta +
        '；risk ' + beforeTurn.risk + '→' + session.state.risk + ' / ' + session.state.maxRisk +
        '；failedAccusationCount=' + session.state.failedAccusationCount,
      warnings: value.warnings.length > 0 ? [...value.warnings] : undefined,
    })
    if (session.state.phase === 'ended') {
      // 结局先落成分支状态，再写后日谈：后日谈失败 / 取消时这一局也不会停在「进行中」
      markBranchEnded(session)
      await writeEpilogue(session, active, pending)
    }
  }

  try {
    const run = await runStageValidation<ReboundValue>({
      session,
      stage: 'accusation_rebound',
      promptId: 'accusation-rebound-prompt',
      turnId,
      messages,
      tools,
      callbacks,
      validate: (stageOutput) => validateReboundOutput(stageOutput, {
        risk: session.state.risk,
        maxRisk: session.state.maxRisk,
      }),
      primary: async () => output,
    })
    await commitRebound(run.value, callbacks)
  } catch (error) {
    // 回弹提交段可能嵌套写后日谈：只接管 accusation_rebound 自己的格式失败，保留 epilogue 的续跑闭包。
    if (error instanceof FormatRepairNeededError && error.stage === 'accusation_rebound') {
      reportStage(callbacks, 'accusation_rebound', { status: 'failed', error: error.message })
      attachStageResume<ReboundValue>(error, callbacks, commitRebound)
    }
    throw error
  }
}

/**
 * 胜利结局摘要：给玩家看的一句人话（档案回顾、后日谈的 endingSummary、「使用结局摘要」都会用它）。
 * 裁决 reason 满是 verdictSpec / 路径1 / ev-1 等内部术语，只进 journal 与过程面板。
 * 对象用裁决抽出的玩家指认对象，证据用玩家卡片上的标题，不出现任何 id。
 */
export function winEndingSummaryOf(pending: Pick<PendingVerdict, 'targetText' | 'citedEvidenceIds'>, state: GameState): string {
  const titles = [...new Set(pending.citedEvidenceIds
    .map((id) => String(state.discoveredEvidence[id]?.title ?? '').trim())
    .filter(Boolean))]
  const shown = titles.slice(0, 3)
  const target = String(pending.targetText ?? '').trim()
  const head = target ? '你指认了「' + target + '」' : '你给出了成立的结论'
  if (shown.length === 0) return head + '，以完整的证据链还原了真相。'
  const list = shown.map((title) => '「' + title + '」').join('、')
  const more = titles.length > shown.length ? '等 ' + titles.length + ' 件证据' : ''
  return head + '，凭' + list + more + '还原了真相。'
}

/**
 * 玩家在确认卡点击「确认主张」后才真正分叉：
 * - win / lose_insufficient → 原终局路径（applyVerdict + 后日谈）；
 * - 其余（证据面成立但语义不成立）→ accusation_rebound，由后果 AI 写现场反应并判 Risk。
 *
 * 门控是纯函数，先算完再决定；不在 prepareVerdict 之前做任何免费预检。
 */
export async function confirmVerdict(session: GameSession, callbacks: GameCallbacks = {}): Promise<GameState> {
  if (!session.blueprint) throw new Error('尚未生成案件蓝图')

  // 结局已经落地（后日谈可能失败过）：这里只补后日谈，绝不把同一份裁决再结算一次。
  if (session.state.ending && session.pendingVerdict) {
    await writeEpilogue(session, callbacks, session.pendingVerdict)
    session.pendingVerdict = null
    if (session.caseInstanceId && session.branchId) {
      session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
    }
    return session.state
  }

  // 回弹生成失败后的「重试 / 重新生成」：裁决已确认过，只重跑回弹，不重新裁决。
  if (!session.pendingVerdict && session.pendingRebound) {
    await runAccusationRebound(session, callbacks)
    return session.state
  }

  const pending = session.pendingVerdict
  if (!pending) {
    // 回弹已经落地、但后日谈失败：只补后日谈，不重开裁决。
    if (session.state.ending && !session.state.ending.epilogueText.trim()) {
      await writeEpilogue(session, callbacks, null)
      if (session.caseInstanceId && session.branchId && session.state.ending) {
        session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
      }
      return session.state
    }
    throw new Error('没有待确认的终局裁决')
  }

  const plan = planVerdict({
    state: session.state,
    blueprint: session.blueprint,
    verdict: pending.verdict,
    ...(pending.loseReasonType ? { loseReasonType: pending.loseReasonType } : {}),
    citedEvidenceIds: pending.citedEvidenceIds,
  })
  const confirmTurnId = session.runId + ':verdict:confirm:' + (session.turnSeq + 1)

  if (plan.kind === 'rebound') {
    session.pendingVerdict = null
    session.pendingRebound = { pending }
    recordJournalEvent(session, 'confirm_claim', pending.targetText || '终局裁决', {
      plan: plan.kind,
      gateReason: plan.reason,
      evidenceOk: plan.gate.evidenceOk,
      floor: plan.gate.floor,
      discoveredOk: plan.gate.discoveredOk,
      citedOk: plan.gate.citedOk,
      hasAnyCitation: plan.gate.hasAnyCitation,
      coreCited: [...plan.gate.coreCited],
      discoveredCoreCount: plan.gate.discoveredCoreCount,
      proofCovered: plan.gate.proofCovered,
      citedEvidenceIds: [...pending.citedEvidenceIds],
      missingEvidenceIds: [...pending.missingEvidenceIds],
    }, confirmTurnId)
    logFlow(session, 'accuse', 'rebound', { gate: plan.reason })
    await runAccusationRebound(session, callbacks)
    return session.state
  }

  const alreadyApplied = Boolean(session.state.ending)
  const beforeVerdict = cloneState(session.state)

  if (!alreadyApplied) {
    const outcome = plan.outcome ?? 'lose_insufficient'
    const draft = {
      state: session.state,
      transcript: session.transcript,
      checkpoint: null,
      turnId: confirmTurnId,
      callCount: 0,
    }
    const committedVerdict = await runInTransaction(draft, confirmTurnId, () => {
      draft.state = applyVerdict(draft.state, session.blueprint!, {
        outcome,
        // 只有 win 会用调用方的 summary：给人话，不给裁决 reason（reason 仍记在下方 journal 里）
        summary: outcome === 'win' ? winEndingSummaryOf(pending, draft.state) : '',
        missingEvidenceIds: pending.missingEvidenceIds,
        citedEvidenceIds: pending.citedEvidenceIds,
      })
      return draft.state
    })
    session.state = committedVerdict
    // 先把“裁决已生效”落成检查点：即使后日谈失败/刷新，结局也不会丢。
    if (session.caseInstanceId && session.branchId) {
      const verdictCheckpoint = checkpoint(session, 'accuse', session.state.turnCount, '终局裁决', confirmTurnId)
      // 走统一的落盘队列：前面有没存上的回合时先补写它们，失败会显示成「未保存」而不是只打日志
      persistStep(session, undefined, verdictCheckpoint)
    }
    // 裁决一生效就记分支状态（后日谈另算）：后日谈失败或玩家直接离开，总档案与避重历史也要收录
    markBranchEnded(session)
    const verdictState = cloneState(session.state)
    recordJournalTurn(session, {
      turnId: confirmTurnId,
      turnNumber: session.state.turnCount,
      stepType: 'verdict',
      action: '确认终局裁决',
      body: pending.reason,
      options: [],
      stateBefore: beforeVerdict,
      stateAfter: verdictState,
    })
    recordJournalEvent(session, 'confirm_claim', pending.targetText || '终局裁决', {
      plan: plan.kind,
      gateReason: plan.reason,
      outcome: verdictState.ending?.outcome ?? outcome,
      citedEvidenceIds: [...pending.citedEvidenceIds],
      missingEvidenceIds: [...pending.missingEvidenceIds],
    }, confirmTurnId)
  }

  // 后日谈失败时不自动用摘要定稿：保留 pending，玩家可以重新生成后日谈或选择摘要。
  await writeEpilogue(session, callbacks, pending)
  session.pendingVerdict = null
  if (session.caseInstanceId && session.branchId && session.state.ending) {
    session.store.setBranchStatus(session.caseInstanceId, session.branchId, branchStatusOfOutcome(session.state.ending.outcome))
  }
  if (!alreadyApplied) {
    logTurn(session, beforeVerdict, session.state, '终局裁决', [])
    logFlow(session, 'accuse', 'done', { outcome: session.state.ending?.outcome })
  }
  return session.state
}

/** 放弃当前终局裁决，保留 pending 但不结算；UI 返回修改时调用。 */
export function discardPendingVerdict(session: GameSession): void {
  session.pendingVerdict = null
}
