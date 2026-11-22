/**
 * 案件仓库 · 基础守卫与落盘结构校验（validateStoredCase 及其子校验）。
 * 从 checkpoints.ts 原样拆出。
 */

import { isCaseType } from '../../domain/blueprint'
import { type CheckpointStepType, isBranchStatus, isCheckpointStepType } from '../../domain/checkpoint'
import { type GameState, isGamePhase } from '../../domain/state'
import { isTranscriptStepType } from '../../domain/transcript'
import { CASE_SCHEMA_VERSION, type StoredCase } from './types'

/* ------------------------------------------------------------------ */
/* 基础守卫与校验                                                      */
/* ------------------------------------------------------------------ */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 叙事步骤：必须在 journal 里有对应正文，否则落盘后无法重建 */
export const NARRATIVE_STEP_TYPES: readonly CheckpointStepType[] = ['opening', 'action', 'reasoning', 'accuse', 'failed_accusation']

export function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function cloneStateValue(state: GameState): GameState {
  if (typeof structuredClone === 'function') return structuredClone(state)
  return JSON.parse(JSON.stringify(state)) as GameState
}

/** 状态去重键：剥掉蓝图（蓝图在案件级只存一份，且引用必然共享） */
export function stateKey(state: GameState): string {
  return JSON.stringify({ ...state, caseBlueprint: null })
}

export function validateBlueprint(raw: unknown): string[] {
  const errors: string[] = []
  if (!isRecord(raw)) return ['blueprint 缺失或不是对象']
  if (!isNonEmptyString(raw.caseId)) errors.push('blueprint.caseId 非法')
  if (!isNonEmptyString(raw.caseName)) errors.push('blueprint.caseName 非法')
  if (!isCaseType(raw.caseType)) errors.push('blueprint.caseType 非法')
  if (!isRecord(raw.premise)) errors.push('blueprint.premise 缺失')
  if (!Array.isArray(raw.locations)) errors.push('blueprint.locations 必须是数组')
  if (!Array.isArray(raw.npcs)) errors.push('blueprint.npcs 必须是数组')
  if (!Array.isArray(raw.keyEvidence)) errors.push('blueprint.keyEvidence 必须是数组')
  if (!isRecord(raw.riskRules)) errors.push('blueprint.riskRules 缺失')
  if (!isRecord(raw.verdictSpec)) errors.push('blueprint.verdictSpec 缺失')
  return errors
}

export function validateTranscriptEntry(raw: unknown): string[] {
  const errors: string[] = []
  if (!isRecord(raw)) return ['不是对象']
  if (!isNonEmptyString(raw.turnId)) errors.push('turnId 非法')
  if (!isTranscriptStepType(raw.stepType)) errors.push('stepType 非法')
  if (!isInt(raw.turnSeq) || (raw.turnSeq as number) < 0) errors.push('turnSeq 非法')
  if (typeof raw.playerInput !== 'string') errors.push('playerInput 必须是字符串')
  if (typeof raw.narratorBody !== 'string') errors.push('narratorBody 必须是字符串')
  if (!isNonEmptyString(raw.timestamp)) errors.push('timestamp 非法')
  return errors
}

/** 输入 checkpoint 的公共字段校验（不含状态指针/范围） */
export function validateCheckpointCore(raw: unknown): string[] {
  const errors: string[] = []
  if (!isRecord(raw)) return ['不是对象']
  if (!isNonEmptyString(raw.turnId)) errors.push('turnId 非法')
  if (raw.parentTurnId !== null && !isNonEmptyString(raw.parentTurnId)) errors.push('parentTurnId 必须是 null 或非空字符串')
  if (!isCheckpointStepType(raw.stepType)) errors.push('stepType 非法')
  if (!isInt(raw.turnNumber) || (raw.turnNumber as number) < 0) errors.push('turnNumber 非法')
  if (typeof raw.actionSummary !== 'string') errors.push('actionSummary 必须是字符串')
  if (typeof raw.createdAt !== 'string' || !raw.createdAt.trim()) errors.push('createdAt 非法')
  return errors
}

/** 待补写的指认回弹（可选字段）：旧档没有就跳过。 */
function validatePendingRebound(raw: unknown): string[] {
  if (raw === undefined) return []
  const errors: string[] = []
  if (!isRecord(raw)) return ['不是对象']
  if (typeof raw.rawText !== 'string') errors.push('rawText 必须是字符串')
  if (raw.verdict !== 'win' && raw.verdict !== 'lose') errors.push('verdict 只能是 win/lose')
  if (typeof raw.reason !== 'string') errors.push('reason 必须是字符串')
  for (const key of ['targetText', 'conclusionText'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') errors.push(key + ' 必须是字符串')
  }
  for (const key of ['citedEvidenceIds', 'unmappedQuotes', 'missingEvidenceIds'] as const) {
    if (raw[key] !== undefined && !Array.isArray(raw[key])) errors.push(key + ' 必须是数组')
  }
  if (raw.anchorTurnId !== null && raw.anchorTurnId !== undefined && !isNonEmptyString(raw.anchorTurnId)) {
    errors.push('anchorTurnId 必须是 null 或非空字符串')
  }
  return errors
}

function validateManifest(raw: unknown): string[] {
  const errors: string[] = []
  if (!isRecord(raw)) return ['manifest 缺失']
  for (const key of ['runId', 'caseInstanceId', 'engineVersion', 'provider', 'model', 'topologyHash', 'blueprintHash', 'createdAt']) {
    if (!isNonEmptyString(raw[key])) errors.push(`manifest.${key} 非法`)
  }
  for (const key of ['routingSnapshot', 'promptHashes', 'schemaHashes']) {
    if (!isRecord(raw[key])) errors.push(`manifest.${key} 必须是对象`)
  }
  return errors
}

function validateStoredCheckpoint(
  raw: unknown,
  context: { journalLength: number; stateCount: number; seqs: Set<number> },
): string[] {
  const errors = validateCheckpointCore(raw)
  if (!isRecord(raw)) return errors
  if (!isInt(raw.transcriptLength) || (raw.transcriptLength as number) < 0) errors.push('transcriptLength 非法')
  if (raw.journalSeq !== undefined) {
    if (!isInt(raw.journalSeq) || (raw.journalSeq as number) < 0 || (raw.journalSeq as number) >= context.journalLength) {
      errors.push('journalSeq 越界')
    } else if (!context.seqs.has(raw.journalSeq as number)) {
      errors.push('journalSeq 不在本分支 transcript 中')
    }
  }
  if (!isInt(raw.stateSeq) || (raw.stateSeq as number) < 0 || (raw.stateSeq as number) >= context.stateCount) {
    errors.push('stateSeq 越界')
  }
  return errors
}

/**
 * 校验一条落盘案件（导入与加载共用）。
 * 只做结构/引用检查，不重建对象；失败时返回全部错误（最多 20 条），供隔离日志。
 */
export function validateStoredCase(
  raw: unknown,
): { ok: true; value: StoredCase } | { ok: false; errors: string[] } {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['案件记录不是对象'] }
  if (raw.schemaVersion !== CASE_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须是 ${CASE_SCHEMA_VERSION}`)
  }
  if (!isNonEmptyString(raw.caseInstanceId)) errors.push('caseInstanceId 非法')
  if (!isNonEmptyString(raw.caseName)) errors.push('caseName 非法')
  if (!isCaseType(raw.caseType)) errors.push('caseType 非法')
  if (!isNonEmptyString(raw.createdAt)) errors.push('createdAt 非法')
  if (!isNonEmptyString(raw.activeBranchId)) errors.push('activeBranchId 非法')
  for (const error of validateBlueprint(raw.blueprint)) errors.push(error)

  const journal: unknown[] = Array.isArray(raw.journal) ? raw.journal : []
  if (!Array.isArray(raw.journal)) errors.push('journal 必须是数组')
  const journalTurnIds = new Set<string>()
  journal.forEach((entry, index) => {
    for (const error of validateTranscriptEntry(entry)) errors.push(`journal[${index}] ${error}`)
    if (isRecord(entry) && isNonEmptyString(entry.turnId)) {
      if (journalTurnIds.has(entry.turnId)) errors.push(`journal[${index}] turnId 重复：${entry.turnId}`)
      journalTurnIds.add(entry.turnId)
    }
  })

  const stateJournal: unknown[] = Array.isArray(raw.stateJournal) ? raw.stateJournal : []
  if (!Array.isArray(raw.stateJournal)) errors.push('stateJournal 必须是数组')
  stateJournal.forEach((state, index) => {
    if (!isRecord(state)) {
      errors.push(`stateJournal[${index}] 不是对象`)
      return
    }
    if (!isGamePhase(state.phase)) errors.push(`stateJournal[${index}].phase 非法`)
    if (typeof state.risk !== 'number' || typeof state.maxRisk !== 'number') errors.push(`stateJournal[${index}] 缺 risk/maxRisk`)
  })

  const branches: unknown[] = Array.isArray(raw.branches) ? raw.branches : []
  if (!Array.isArray(raw.branches) || branches.length === 0) errors.push('branches 必须是非空数组')

  const branchIds = new Set<string>()
  const turnIdsByBranch = new Map<string, Set<string>>()
  const allTurnIds = new Set<string>()

  branches.forEach((branch, index) => {
    if (!isRecord(branch)) {
      errors.push(`branches[${index}] 不是对象`)
      return
    }
    const branchId = branch.branchId
    if (!isNonEmptyString(branchId)) {
      errors.push(`branches[${index}].branchId 非法`)
      return
    }
    if (branchIds.has(branchId)) errors.push(`branches[${index}].branchId 重复：${branchId}`)
    branchIds.add(branchId)
    if (!isNonEmptyString(branch.runId)) errors.push(`branches[${index}].runId 非法`)
    if (branch.parentBranchId !== null && !isNonEmptyString(branch.parentBranchId)) {
      errors.push(`branches[${index}].parentBranchId 必须是 null 或非空字符串`)
    }
    if (branch.forkFromTurnId !== null && !isNonEmptyString(branch.forkFromTurnId)) {
      errors.push(`branches[${index}].forkFromTurnId 必须是 null 或非空字符串`)
    }
    if (branch.title !== undefined && typeof branch.title !== 'string') errors.push(`branches[${index}].title 必须是字符串`)
    for (const error of validateManifest(branch.manifest)) errors.push(`branches[${index}].${error}`)
    if (!isBranchStatus(branch.status)) errors.push(`branches[${index}].status 非法`)
    for (const error of validatePendingRebound(branch.pendingRebound)) errors.push(`branches[${index}].pendingRebound ${error}`)

    const seqs: number[] = Array.isArray(branch.transcriptSeqs) ? (branch.transcriptSeqs as number[]) : []
    if (!Array.isArray(branch.transcriptSeqs)) errors.push(`branches[${index}].transcriptSeqs 必须是数组`)
    const seqSet = new Set<number>()
    seqs.forEach((seq, seqIndex) => {
      if (!isInt(seq) || seq < 0 || seq >= journal.length) {
        errors.push(`branches[${index}].transcriptSeqs[${seqIndex}] 越界`)
        return
      }
      if (seqSet.has(seq)) errors.push(`branches[${index}].transcriptSeqs[${seqIndex}] 重复引用 ${seq}`)
      seqSet.add(seq)
    })

    const checkpoints: unknown[] = Array.isArray(branch.checkpoints) ? branch.checkpoints : []
    if (!Array.isArray(branch.checkpoints)) errors.push(`branches[${index}].checkpoints 必须是数组`)
    const turnIds = new Set<string>()
    checkpoints.forEach((checkpoint, cpIndex) => {
      for (const error of validateStoredCheckpoint(checkpoint, {
        journalLength: journal.length,
        stateCount: stateJournal.length,
        seqs: seqSet,
      })) {
        errors.push(`branches[${index}].checkpoints[${cpIndex}] ${error}`)
      }
      if (isRecord(checkpoint) && isNonEmptyString(checkpoint.turnId)) {
        if (turnIds.has(checkpoint.turnId)) errors.push(`branches[${index}].checkpoints[${cpIndex}] turnId 重复`)
        turnIds.add(checkpoint.turnId)
        allTurnIds.add(checkpoint.turnId)
      }
    })
    turnIdsByBranch.set(branchId, turnIds)
  })

  branches.forEach((branch, index) => {
    if (!isRecord(branch) || !isNonEmptyString(branch.branchId)) return
    const branchId = branch.branchId
    if (isNonEmptyString(branch.parentBranchId) && !branchIds.has(branch.parentBranchId)) {
      errors.push(`branches[${index}].parentBranchId 指向不存在的分支`)
    }
    if (isNonEmptyString(branch.forkFromTurnId)) {
      const own = turnIdsByBranch.get(branchId) ?? new Set<string>()
      if (!own.has(branch.forkFromTurnId)) errors.push(`branches[${index}].forkFromTurnId 不在该分支 checkpoints 中`)
    }
    if (isRecord(branch.manifest)) {
      if (branch.manifest.caseInstanceId !== raw.caseInstanceId) errors.push(`branches[${index}].manifest.caseInstanceId 不属于本案件`)
      if (branch.manifest.runId !== branch.runId) errors.push(`branches[${index}].manifest.runId 与分支 runId 不一致`)
    }
    const checkpoints: unknown[] = Array.isArray(branch.checkpoints) ? branch.checkpoints : []
    checkpoints.forEach((checkpoint, cpIndex) => {
      if (!isRecord(checkpoint)) return
      if (isNonEmptyString(checkpoint.parentTurnId) && !allTurnIds.has(checkpoint.parentTurnId)) {
        errors.push(`branches[${index}].checkpoints[${cpIndex}].parentTurnId 找不到`)
      }
    })
  })

  if (isNonEmptyString(raw.activeBranchId) && !branchIds.has(raw.activeBranchId)) {
    errors.push('activeBranchId 指向不存在的分支')
  }

  if (errors.length > 0) return { ok: false, errors: errors.slice(0, 20) }
  return { ok: true, value: raw as unknown as StoredCase }
}

/**
 * 加载时的降级：整案校验失败时，尽量只隔离坏掉的分支，而不是把整个案件丢掉。
 *
 * - `activeBranchId` 指向不存在的分支（新分支文件没写完就关窗）→ 回退到任意可用分支；
 * - `parentBranchId` 悬空 → 置空（分支互相独立，父分支只是出处）；
 * - 某条分支自身引用越界 / 结构损坏 → 只把这条分支拿掉，其余分支照常加载；
 * - 案件级的损坏（正文池 / 状态池 / 蓝图 / 头部字段）没法只隔离分支，返回 null。
 *
 * 只在内存里拿掉分支：调用方不会删除磁盘上的原文件，方便事后排查。
 */
export function salvageStoredCase(
  raw: unknown,
): { value: StoredCase; dropped: string[]; repaired: string[] } | null {
  if (!isRecord(raw) || !Array.isArray(raw.branches)) return null
  const rawBranches = raw.branches as unknown[]
  const dropped: string[] = []
  const repaired: string[] = []
  let branches = rawBranches.filter((branch, index) => {
    if (isRecord(branch)) return true
    dropped.push('#' + index)
    return false
  }) as Record<string, unknown>[]
  for (let round = 0; round <= rawBranches.length; round++) {
    if (branches.length === 0) return null
    const ids = new Set(branches.map((branch) => branch.branchId).filter(isNonEmptyString))
    let detached = 0
    const patched = branches.map((branch) => {
      if (isNonEmptyString(branch.parentBranchId) && !ids.has(branch.parentBranchId)) {
        detached += 1
        return { ...branch, parentBranchId: null }
      }
      return branch
    })
    const firstId = patched.map((branch) => branch.branchId).find(isNonEmptyString)
    const activeOk = isNonEmptyString(raw.activeBranchId) && ids.has(raw.activeBranchId)
    const candidate = { ...raw, activeBranchId: activeOk ? raw.activeBranchId : firstId, branches: patched }
    const checked = validateStoredCase(candidate)
    if (checked.ok) {
      if (!activeOk) repaired.push('当前分支指向的分支不存在，已回到另一条分支')
      if (detached > 0) repaired.push(detached + ' 条分支的父分支已不存在，已改为独立分支')
      return { value: checked.value, dropped, repaired }
    }
    const bad = new Set<number>()
    for (const error of checked.errors) {
      const match = /^branches\[(\d+)\]/.exec(error)
      if (!match) return null
      bad.add(Number(match[1]))
    }
    if (bad.size === 0) return null
    branches.forEach((branch, index) => {
      if (bad.has(index)) dropped.push(isNonEmptyString(branch.branchId) ? branch.branchId : '#' + index)
    })
    branches = branches.filter((_, index) => !bad.has(index))
  }
  return null
}
