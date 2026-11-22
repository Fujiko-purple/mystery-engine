/**
 * 案件仓库 · 内存记录 <-> 落盘结构的序列化 / 反序列化，以及默认 storage。
 * 从 checkpoints.ts 原样拆出。
 */

import type { Branch, CaseInstance, TurnCheckpoint } from '../../domain/checkpoint'
import type { GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'
import { CASE_SCHEMA_VERSION, type CaseRecord, type StorageLike, type StoredCase, StoreError } from './types'
import { cloneStateValue, stateKey } from './validate'

/* ------------------------------------------------------------------ */
/* 序列化 / 反序列化                                                    */
/* ------------------------------------------------------------------ */

export function serializeRecord(record: CaseRecord): StoredCase {
  const instance = record.instance
  return {
    schemaVersion: CASE_SCHEMA_VERSION,
    caseInstanceId: instance.caseInstanceId,
    caseName: instance.caseName,
    caseType: instance.caseType,
    createdAt: instance.createdAt,
    activeBranchId: instance.activeBranchId,
    blueprint: instance.blueprint,
    journal: record.journal.map((entry) => ({ ...entry })),
    stateJournal: record.stateJournal.map((state) => ({ ...state, caseBlueprint: null })),
    branches: Object.values(instance.branches).map((branch) => ({
      branchId: branch.branchId,
      runId: branch.runId,
      parentBranchId: branch.parentBranchId,
      forkFromTurnId: branch.forkFromTurnId,
      title: record.titles[branch.branchId] ?? '',
      manifest: { ...branch.manifest },
      status: branch.status,
      transcriptSeqs: [...(record.branchSeqs[branch.branchId] ?? [])],
      ...(branch.pendingRebound ? { pendingRebound: { ...branch.pendingRebound } } : {}),
      checkpoints: branch.checkpoints.map((checkpoint) => {
        if (checkpoint.stateSeq === undefined) {
          // 不变量：落进仓库的 checkpoint 必须有状态指针，否则重建时无法回填 gameState
          throw new StoreError('invalid_payload', `checkpoint ${checkpoint.turnId} 缺少 stateSeq，无法落盘`)
        }
        return {
          turnId: checkpoint.turnId,
          parentTurnId: checkpoint.parentTurnId,
          stepType: checkpoint.stepType,
          turnNumber: checkpoint.turnNumber,
          actionSummary: checkpoint.actionSummary,
          transcriptLength: checkpoint.transcriptLength,
          createdAt: checkpoint.createdAt,
          ...(checkpoint.journalSeq !== undefined ? { journalSeq: checkpoint.journalSeq } : {}),
          stateSeq: checkpoint.stateSeq,
        }
      }),
    })),
  }
}

export function deserializeRecord(stored: StoredCase): CaseRecord {
  const blueprint = stored.blueprint
  const journal: TranscriptEntry[] = stored.journal.map((entry) => ({ ...entry }))
  const stateJournal: GameState[] = stored.stateJournal.map((state) => ({ ...state, caseBlueprint: blueprint }))
  const branches: Record<string, Branch> = {}
  const branchSeqs: Record<string, number[]> = {}
  const titles: Record<string, string> = {}
  for (const storedBranch of stored.branches) {
    const seqs = [...storedBranch.transcriptSeqs]
    const transcript = seqs.map((seq) => journal[seq])
    const checkpoints: TurnCheckpoint[] = storedBranch.checkpoints.map((storedCheckpoint) => ({
      turnId: storedCheckpoint.turnId,
      parentTurnId: storedCheckpoint.parentTurnId,
      stepType: storedCheckpoint.stepType,
      turnNumber: storedCheckpoint.turnNumber,
      actionSummary: storedCheckpoint.actionSummary,
      gameState: stateJournal[storedCheckpoint.stateSeq],
      transcriptLength: storedCheckpoint.transcriptLength,
      createdAt: storedCheckpoint.createdAt,
      ...(storedCheckpoint.journalSeq !== undefined ? { journalSeq: storedCheckpoint.journalSeq } : {}),
      stateSeq: storedCheckpoint.stateSeq,
    }))
    branches[storedBranch.branchId] = {
      branchId: storedBranch.branchId,
      runId: storedBranch.runId,
      parentBranchId: storedBranch.parentBranchId,
      forkFromTurnId: storedBranch.forkFromTurnId,
      manifest: { ...storedBranch.manifest },
      status: storedBranch.status,
      checkpoints,
      transcript,
      ...(storedBranch.pendingRebound ? { pendingRebound: { ...storedBranch.pendingRebound } } : {}),
    }
    branchSeqs[storedBranch.branchId] = seqs
    titles[storedBranch.branchId] = storedBranch.title
  }
  const instance: CaseInstance = {
    caseInstanceId: stored.caseInstanceId,
    caseName: stored.caseName,
    caseType: stored.caseType,
    blueprint,
    createdAt: stored.createdAt,
    branches,
    activeBranchId: stored.activeBranchId,
  }
  const stateIndex = new Map<string, number>()
  stateJournal.forEach((state, index) => {
    const key = stateKey(state)
    if (!stateIndex.has(key)) stateIndex.set(key, index)
  })
  return { instance, journal, stateJournal, stateIndex, branchSeqs, titles }
}

export function cloneCheckpoint(instance: CaseInstance, checkpoint: TurnCheckpoint): TurnCheckpoint {
  const state = cloneStateValue(checkpoint.gameState)
  state.caseBlueprint = instance.blueprint
  return { ...checkpoint, gameState: state }
}

/**
 * 把 checkpoint 的状态挂到案件蓝图引用上（蓝图不可变、全分支共享）。
 * 引用了别的案件蓝图说明调用方串案子了，直接拒绝而不是静默覆盖。
 */
export function normalizeStateForCase(instance: CaseInstance, raw: GameState): GameState {
  if (raw.caseBlueprint != null && raw.caseBlueprint.caseId !== instance.blueprint.caseId) {
    throw new StoreError(
      'blueprint_mismatch',
      `checkpoint 状态引用了别的案件蓝图：${raw.caseBlueprint.caseId} ≠ ${instance.blueprint.caseId}`,
    )
  }
  const cloned = cloneStateValue(raw)
  cloned.caseBlueprint = instance.blueprint
  return cloned
}

export function defaultStorage(): StorageLike | null {
  const candidate = (globalThis as { localStorage?: StorageLike }).localStorage
  return candidate ?? null
}
