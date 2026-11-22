/**
 * 游戏控制器 · 失败后揭晓真相、分支（开场 / 检查点）与恢复案件。
 * 从 game-controller.ts 原样拆出。
 */

import type { Difficulty } from '../../domain/blueprint'
import type { TurnCheckpoint } from '../../domain/checkpoint'
import { createInitialGameState, type GameState } from '../../domain/state'
import { toTruthRevealView } from '../../engine/truth-reveal'
import { rebaseJournalRunId } from '../../governance/journal'
import { loadGameJournal } from '../journal-store'
import { accusationSeqOf, id, inheritJournal, nowIso, recordJournalEvent } from './session'
import type { GameSession } from './types'

/* ------------------------------------------------------------------ */
/* 失败后揭晓真相 / 分支                                               */
/* ------------------------------------------------------------------ */

export function revealTruth(session: GameSession): GameState {
  if (!session.state.ending) throw new Error('本局还没有结局')
  session.state = {
    ...session.state,
    ending: { ...session.state.ending, truthRevealedToPlayer: true },
  }
  return session.state
}

export function availableCheckpoints(session: GameSession): TurnCheckpoint[] {
  return [...session.checkpoints]
}

/** 从「开场前」开新分支：共享蓝图，清空 transcript/checkpoint，回到难度已选、待写开场的状态。 */
export function branchFromOpening(session: GameSession, title = '开场重写'): GameSession {
  if (!session.caseInstanceId || !session.branchId || !session.blueprint) {
    throw new Error('还没有可重写开场的案件')
  }
  const runId = id('run')
  const branch = session.store.forkRootBranch(session.caseInstanceId, runId, title)
  session.store.switchBranch(session.caseInstanceId, branch.branchId)
  // 难度优先取当前盘面，其次取建案时记在 manifest 上的（开场前读档时盘面里的难度是空的），最后才回退「标准」
  const difficulty = (session.state.difficulty ?? branch.manifest.difficulty ?? session.manifest?.difficulty ?? '标准') as Difficulty
  const state = createInitialGameState(session.blueprint, difficulty)
  state.phase = 'difficulty-select'
  const branched: GameSession = {
    ...session,
    runId: branch.runId,
    branchId: branch.branchId,
    state,
    transcript: [],
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: 0,
    accusationSeq: 0,
    checkpoints: [],
    manifest: { ...branch.manifest },
    // 重写开场是干净的新分支：只保留该分支自己的新调用，不继承父分支的回合过程。
    journal: { calls: [], turns: [], events: [] },
    unsavedSteps: [],
    persistError: null,
  }
  recordJournalEvent(branched, 'branch', title, {
    fromOpening: true,
    parentBranchId: session.branchId,
  })
  return branched
}

/** 当前分支里找不到快照时，回整案里找；没有仓库或查询失败都当作找不到。 */
function lookupCheckpointInCase(session: GameSession, turnId: string): { branchId: string; checkpoint: TurnCheckpoint } | null {
  if (!session.caseInstanceId) return null
  try {
    const found = session.store.findCheckpointByTurn(session.caseInstanceId, turnId)
    return found ? { branchId: found.branchId, checkpoint: found.checkpoint } : null
  } catch {
    return null
  }
}

export function branchFromCheckpoint(session: GameSession, checkpointId: string, title = '分支'): GameSession {
  // 新分支只保存「分叉点及之后」的快照；在继承来的回复上再分叉时，快照在父分支里。
  const local = session.checkpoints.find((item) => item.turnId === checkpointId) ?? null
  const external = local ? null : lookupCheckpointInCase(session, checkpointId)
  const source = local ?? external?.checkpoint ?? null
  if (!source || !session.blueprint) throw new Error('找不到可分支的快照')
  const runId = id('run')
  if (session.caseInstanceId && session.branchId) {
    try {
      const branch = session.store.forkBranch(session.caseInstanceId, checkpointId, runId, title)
      session.store.switchBranch(session.caseInstanceId, branch.branchId)
      const last = branch.checkpoints[branch.checkpoints.length - 1]
      const branched: GameSession = {
        ...session,
        runId: branch.runId,
        branchId: branch.branchId,
        state: JSON.parse(JSON.stringify(last.gameState)) as GameState,
        transcript: [...branch.transcript],
        pendingVerdict: null,
        pendingRebound: null,
        turnSeq: branch.transcript.length,
        accusationSeq: 0,
        checkpoints: [...branch.checkpoints],
        manifest: { ...branch.manifest },
        journal: inheritJournal(session.journal, source.createdAt, branch.runId),
        unsavedSteps: [],
        persistError: null,
      }
      recordJournalEvent(branched, 'branch', title, {
        fromCheckpointId: checkpointId,
        parentBranchId: external ? external.branchId : source.parentTurnId ? session.branchId : null,
      })
      return branched
    } catch (error) {
      // 以前这里会悄悄退回「本地快照」，造出一条仓库里根本不存在的幽灵分支，
      // 界面还提示「已创建分支」，刷新后整条分支连同之后的回合全部消失。现在直接报错。
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[game] 仓库分支失败：', message)
      throw new Error('没能在存档里创建分支（' + message + '），原分支保持不变')
    }
  }
  const branchId = id('branch')
  const next: GameSession = {
    ...session,
    runId,
    branchId,
    state: JSON.parse(JSON.stringify(source.gameState)) as GameState,
    transcript: session.transcript.slice(0, source.transcriptLength),
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: source.transcriptLength,
    accusationSeq: 0,
    checkpoints: [{
      ...source,
      turnId: runId + ':checkpoint:1',
      parentTurnId: null,
      actionSummary: title + '：从 ' + source.actionSummary,
      createdAt: nowIso(),
    }],
    manifest: session.manifest ? { ...session.manifest, runId } : null,
    journal: inheritJournal(session.journal, source.createdAt, runId),
    unsavedSteps: [],
    persistError: null,
  }
  recordJournalEvent(next, 'branch', title, {
    fromCheckpointId: checkpointId,
    parentBranchId: session.branchId,
  })
  return next
}

/** 失败后点击「揭晓完整真相」时才可拿到的视图；普通 PlayerView 永不包含。 */
export function truthRevealView(session: GameSession) {
  if (!session.blueprint || !session.state.ending?.truthRevealedToPlayer) return null
  return toTruthRevealView(session.blueprint, true)
}

/**
 * 还没写成开场的分支（没有检查点）该用哪个难度：
 * manifest 上记的（新存档）→ 运行记录里最后一次「选难度」事件（旧存档兜底）→ null。
 */
function difficultyBeforeOpening(manifestDifficulty: Difficulty | null | undefined, journal: GameSession['journal']): Difficulty | null {
  if (manifestDifficulty) return manifestDifficulty
  for (let index = journal.events.length - 1; index >= 0; index--) {
    const event = journal.events[index]
    if (event.kind !== 'difficulty_select') continue
    const raw = (event.detail as { difficulty?: unknown } | undefined)?.difficulty ?? event.label
    if (raw === '简单' || raw === '标准' || raw === '困难') return raw
  }
  return null
}

/** 从 案件仓库恢复一个案件（刷新/档案继续）。优先 activeBranchId。 */
export function resumeCase(session: GameSession, caseInstanceId: string, branchId?: string): GameSession {
  const instance = session.store.getCase(caseInstanceId)
  if (!instance) throw new Error('案件不存在：' + caseInstanceId)
  const targetBranchId = branchId || instance.activeBranchId
  const branch = instance.branches[targetBranchId]
  if (!branch) throw new Error('分支不存在：' + targetBranchId)
  // 旧分支的继承记录可能还留着父分支 runId：读入时统一改成本分支，复盘才能看到历史。
  const journal: GameSession['journal'] = (() => {
    const loaded = loadGameJournal(instance.caseInstanceId, branch.runId)
    return loaded ? rebaseJournalRunId(loaded, branch.runId) : { calls: [], turns: [], events: [] }
  })()
  const last = branch.checkpoints[branch.checkpoints.length - 1]
  const state = last
    ? JSON.parse(JSON.stringify(last.gameState)) as GameState
    : createInitialGameState(instance.blueprint, difficultyBeforeOpening(branch.manifest.difficulty, journal))
  if (!last) state.phase = 'difficulty-select'
  return {
    ...session,
    runId: branch.runId,
    caseInstanceId: instance.caseInstanceId,
    branchId: branch.branchId,
    state,
    blueprint: instance.blueprint,
    selectedCaseName: instance.blueprint.caseName,
    transcript: [...branch.transcript],
    pendingVerdict: null,
    pendingRebound: null,
    turnSeq: branch.transcript.length,
    // 指认序号从已存的运行记录接上：否则刷新后再指认又是 accuse:1，把上一次指认的记录覆盖掉
    accusationSeq: accusationSeqOf(branch.runId, journal),
    checkpoints: [...branch.checkpoints],
    manifest: { ...branch.manifest },
    historyTopics: '',
    journal,
    unsavedSteps: [],
    persistError: null,
  }
}

/**
 * 恢复最近一局；没有存档返回 null。
 * preferredCaseId：上次在玩的案件（刷新前停在哪就回到哪）；不存在时退回最新创建的案件。
 */
export function resumeLatestCase(session: GameSession, preferredCaseId?: string | null): GameSession | null {
  const cases = session.store.listCases()
  if (!cases.length) return null
  if (preferredCaseId && cases.some((item) => item.caseInstanceId === preferredCaseId)) {
    return resumeCase(session, preferredCaseId)
  }
  const latest = [...cases].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0]
  return resumeCase(session, latest.caseInstanceId)
}

/** 切换分支并从最后断点恢复。 */
export function switchGameBranch(session: GameSession, branchId: string): GameSession {
  if (!session.caseInstanceId) throw new Error('当前没有案件')
  session.store.switchBranch(session.caseInstanceId, branchId)
  return resumeCase(session, session.caseInstanceId, branchId)
}
