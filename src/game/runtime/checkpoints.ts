/**
 * CaseInstance 持久化（案件 / 分支 / 检查点）。
 *
 * 依赖铁律：只依赖 src/game/domain 纯类型与纯函数；零 React、零网络；除注入的 storage 外零宿主 I/O。
 *
 * 设计要点（对应设计约束2.2 / 工作流 C）：
 * - 聚合键是 caseInstanceId，绝不用案件名聚合；蓝图不可变，全部分支共享同一份引用；
 * - **长文本只存一份**：CaseInstance 一份 append-only transcript（journal）+ 一份 stateJournal，
 *   分支只保存 transcriptSeqs（引用列表），checkpoint 只保存 journalSeq / stateSeq 指针；
 *   落盘时 checkpoint 剥掉 gameState，stateJournal 剥掉 caseBlueprint（蓝图在案件级存一次）；
 * - 加载时重建：分支 transcript 由 transcriptSeqs 回填，checkpoint.gameState 由 stateSeq 回填；
 * - 损坏隔离：整段 JSON 损坏则保留原文件不覆盖；单条案件结构/引用损坏只跳过该条并记录 warning；
 * - 防覆盖：内存为空但本地已有数据（典型是加载失败）时拒绝自动写回，避免把存档清成 []；
 * - 导出/导入自带 schema 校验，可跨浏览器携带。
 */

import type { CaseBlueprint, CaseType } from '../domain/blueprint'
import { isCaseType } from '../domain/blueprint'
import type {
  Branch,
  BranchRef,
  BranchStatus,
  CaseInstance,
  CaseRef,
  CheckpointStepType,
  RunManifest,
  TurnCheckpoint,
} from '../domain/checkpoint'
import { isBranchStatus, isCheckpointStepType, toBranchRef, toCaseRef } from '../domain/checkpoint'
import type { GameState } from '../domain/state'
import { isGamePhase } from '../domain/state'
import type { TranscriptEntry } from '../domain/transcript'
import { isTranscriptStepType } from '../domain/transcript'

/** localStorage 键：独立命名空间，绝不与旧引擎 checkpoint 混存 */
export const CASE_STORAGE_KEY = 'mystery-cases-v1'

/** 持久化格式版本（结构变更必须 +1，导入时严格比对） */
export const CASE_SCHEMA_VERSION = 1

/* ------------------------------------------------------------------ */
/* 存储与记录形状                                                      */
/* ------------------------------------------------------------------ */

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem?(key: string): void
}

/** 落盘后的 checkpoint：**没有 gameState**，只有 stateSeq 指针 */
export interface StoredCheckpoint {
  turnId: string
  parentTurnId: string | null
  stepType: CheckpointStepType
  turnNumber: number
  actionSummary: string
  transcriptLength: number
  createdAt: string
  /** 文本真源指针（非叙事步骤如 scene_select / truth_locked 可以没有） */
  journalSeq?: number
  /** 状态真源指针（必有） */
  stateSeq: number
}

/** 落盘后的分支：只保留 transcript 引用列表，不复制正文 */
export interface StoredBranch {
  branchId: string
  runId: string
  parentBranchId: string | null
  forkFromTurnId: string | null
  title: string
  manifest: RunManifest
  status: BranchStatus
  transcriptSeqs: number[]
  checkpoints: StoredCheckpoint[]
}

/** 落盘后的单个案件（导出 JSON 里的 case 就是它） */
export interface StoredCase {
  schemaVersion: number
  caseInstanceId: string
  caseName: string
  caseType: CaseType
  createdAt: string
  activeBranchId: string
  blueprint: CaseBlueprint
  journal: TranscriptEntry[]
  stateJournal: GameState[]
  branches: StoredBranch[]
}

/** 整库落盘信封 */
export interface StoredDatabase {
  schemaVersion: number
  savedAt: string
  cases: StoredCase[]
}

/** 单案导出信封（跨浏览器携带） */
export interface CaseExport {
  schemaVersion: number
  exportedAt: string
  case: StoredCase
}

/** 内存记录：CaseInstance 是 domain 类型（不含 journal），日志/索引放在这里，domain 类型保持纯 */
interface CaseRecord {
  instance: CaseInstance
  /** 全案唯一文本真源，seq = 数组下标 */
  journal: TranscriptEntry[]
  /** 全案状态真源，stateSeq = 数组下标；相同状态去重 */
  stateJournal: GameState[]
  /** stateKey -> stateJournal 下标 */
  stateIndex: Map<string, number>
  /** branchId -> 该分支消费的 journal seq 列表（与 branch.transcript 下标一一对应） */
  branchSeqs: Record<string, number[]>
  /** branchId -> 分支标题（domain Branch 无 title 字段，运行层补） */
  titles: Record<string, string>
}

export type CaseHandle = CaseInstance | string

export interface CreateCaseOptions {
  manifest: RunManifest
  runId: string
  /** 可选固定 ID（导入/测试用）；缺省自动生成 */
  caseInstanceId?: string
  branchId?: string
  createdAt?: string
}

export interface ForkBranchOptions {
  /** 不传则复制父分支 manifest，仅把 runId 换成新 Run */
  manifest?: RunManifest
  branchId?: string
}

export interface ImportCaseOptions {
  /** 同 caseInstanceId 已存在时是否覆盖 */
  overwrite?: boolean
}

export interface CaseStoreOptions {
  /** 缺省用 globalThis.localStorage（Node 测试请显式注入） */
  storage?: StorageLike | null
  key?: string
  /** 构造时是否立即读取本地数据（默认 true） */
  autoLoad?: boolean
  /** 内存为空但本地有数据时是否仍允许写入（默认 false：拒绝覆盖） */
  overwriteGuard?: boolean
}

export interface LoadReport {
  storageKey: string
  loaded: number
  skipped: number
  warnings: string[]
  /** 本地有内容但整段不是合法 JSON（此时自动写入会被拒绝） */
  hasUnreadableStorage: boolean
}

export interface JournalViewEntry extends TranscriptEntry {
  /** 在案件 journal 里的全局序号（= checkpoint.journalSeq） */
  seq: number
  /** 哪些分支的 transcript 包含这一条（时间轴按分支过滤用） */
  branchIds: string[]
}

export interface BranchSummary extends BranchRef {
  title: string
}

export interface CaseStats {
  branches: number
  checkpoints: number
  journalEntries: number
  stateEntries: number
}

/* ------------------------------------------------------------------ */
/* 错误                                                                */
/* ------------------------------------------------------------------ */

export type StoreErrorCode =
  | 'case_not_found'
  | 'case_exists'
  | 'branch_not_found'
  | 'branch_exists'
  | 'turn_not_found'
  | 'duplicate_turn'
  | 'unknown_parent'
  | 'turn_id_mismatch'
  | 'blueprint_mismatch'
  | 'invalid_blueprint'
  | 'invalid_checkpoint'
  | 'invalid_payload'
  | 'manifest_mismatch'
  | 'storage_blocked'
  /** 叙事步骤没有对应正文（会导致刷新后丢正文） */
  | 'missing_transcript'

export class StoreError extends Error {
  readonly code: StoreErrorCode
  readonly details: string[]

  constructor(code: StoreErrorCode, message: string, details: string[] = []) {
    super(message)
    this.name = 'StoreError'
    this.code = code
    this.details = details
  }
}

/* ------------------------------------------------------------------ */
/* 基础守卫与校验                                                      */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 叙事步骤：必须在 journal 里有对应正文，否则落盘后无法重建 */
const NARRATIVE_STEP_TYPES: readonly CheckpointStepType[] = ['opening', 'action', 'reasoning', 'accuse', 'failed_accusation']

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function cloneStateValue(state: GameState): GameState {
  if (typeof structuredClone === 'function') return structuredClone(state)
  return JSON.parse(JSON.stringify(state)) as GameState
}

/** 状态去重键：剥掉蓝图（蓝图在案件级只存一份，且引用必然共享） */
function stateKey(state: GameState): string {
  return JSON.stringify({ ...state, caseBlueprint: null })
}

function validateBlueprint(raw: unknown): string[] {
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

function validateTranscriptEntry(raw: unknown): string[] {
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
function validateCheckpointCore(raw: unknown): string[] {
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

/* ------------------------------------------------------------------ */
/* 序列化 / 反序列化                                                    */
/* ------------------------------------------------------------------ */

function serializeRecord(record: CaseRecord): StoredCase {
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

function deserializeRecord(stored: StoredCase): CaseRecord {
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

function cloneCheckpoint(instance: CaseInstance, checkpoint: TurnCheckpoint): TurnCheckpoint {
  const state = cloneStateValue(checkpoint.gameState)
  state.caseBlueprint = instance.blueprint
  return { ...checkpoint, gameState: state }
}

/**
 * 把 checkpoint 的状态挂到案件蓝图引用上（蓝图不可变、全分支共享）。
 * 引用了别的案件蓝图说明调用方串案子了，直接拒绝而不是静默覆盖。
 */
function normalizeStateForCase(instance: CaseInstance, raw: GameState): GameState {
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

function defaultStorage(): StorageLike | null {
  const candidate = (globalThis as { localStorage?: StorageLike }).localStorage
  return candidate ?? null
}

/* ------------------------------------------------------------------ */
/* Store                                                              */
/* ------------------------------------------------------------------ */

/**
 * 内存 + localStorage 的案件仓库。
 * 所有写操作后立即落盘（fail-open：写失败只记录，不影响游戏）；
 * 读失败或损坏数据不会静默覆盖（见 overwriteGuard）。
 */
/** 分支显示名：根分支直接用案件名，子分支继承父分支名并追加分叉点。 */
function displayBranchTitle(record: CaseRecord, branch: Branch): string {
  const raw = record.titles[branch.branchId] ?? ''
  if (!branch.parentBranchId && (!raw || raw === '原始分支')) return record.instance.caseName
  if (!raw) return record.instance.caseName
  // 兼容旧分支名「从 开场 分支」：显示时按新规则补上父分支继承关系。
  const legacy = raw.match(/^从 (.+) 分支$/)
  const parent = branch.parentBranchId ? record.instance.branches[branch.parentBranchId] : null
  if (legacy && parent) return displayBranchTitle(record, parent) + ' · ' + legacy[1].trim() + '分支'
  return raw
}

function forkDescriptor(checkpoint: TurnCheckpoint): string {
  if (checkpoint.stepType === 'opening' || checkpoint.stepType === 'truth_locked') return '开场分支'
  return `第${checkpoint.turnNumber}轮正文分支`
}

function uniqueBranchTitle(record: CaseRecord, desired: string): string {
  const used = new Set(Object.values(record.instance.branches).map((branch) => record.titles[branch.branchId] ?? ''))
  if (!used.has(desired)) return desired
  let ordinal = 2
  while (used.has(desired + ' ' + ordinal)) ordinal++
  return desired + ' ' + ordinal
}

export class CaseStore {
  private readonly storage: StorageLike | null
  private readonly key: string
  private readonly overwriteGuard: boolean
  private records = new Map<string, CaseRecord>()
  private report: LoadReport
  private persistBlocked = false
  private storageError: string | null = null
  private persistHook: ((database: StoredDatabase) => Promise<void>) | null = null

  constructor(options: CaseStoreOptions = {}) {
    this.storage = options.storage === undefined ? defaultStorage() : options.storage
    this.key = options.key?.trim() || CASE_STORAGE_KEY
    this.overwriteGuard = options.overwriteGuard ?? true
    this.report = { storageKey: this.key, loaded: 0, skipped: 0, warnings: [], hasUnreadableStorage: false }
    if (options.autoLoad !== false) this.load()
  }

  get storageKey(): string {
    return this.key
  }

  /** 最近一次写入是否因「内存为空 + 本地有数据」被拒绝 */
  get lastPersistBlocked(): boolean {
    return this.persistBlocked
  }

  /** 最近一次落盘失败的可读原因；成功后清空。UI 用它提示「未保存」。 */
  get lastStorageError(): string | null {
    return this.storageError
  }

  getLoadReport(): LoadReport {
    return { ...this.report, warnings: [...this.report.warnings] }
  }

  /** 切换到异步持久化（浏览器 IndexedDB）；之后 persist 不再写 localStorage。 */
  setPersistHook(hook: ((database: StoredDatabase) => Promise<void>) | null): void {
    this.persistHook = hook
  }

  /** 导出完整内存库，用于迁移到 IndexedDB。 */
  exportDatabase(): StoredDatabase {
    return {
      schemaVersion: CASE_SCHEMA_VERSION,
      savedAt: new Date().toISOString(),
      cases: [...this.records.values()].map((record) => serializeRecord(record)),
    }
  }

  /** 从 IndexedDB 快照重建内存库；损坏案件逐条跳过。 */
  hydrateDatabase(database: StoredDatabase): number {
    const records = new Map<string, CaseRecord>()
    const warnings: string[] = []
    for (const [index, raw] of database.cases.entries()) {
      try {
        const checked = validateStoredCase(raw)
        if (!checked.ok) {
          warnings.push('案件 #' + index + ' 损坏：' + checked.errors.slice(0, 3).join('；'))
          continue
        }
        const record = deserializeRecord(checked.value)
        if (records.has(record.instance.caseInstanceId)) continue
        records.set(record.instance.caseInstanceId, record)
      } catch (error) {
        warnings.push('案件 #' + index + ' 重建失败：' + messageOf(error))
      }
    }
    this.records = records
    this.report = {
      storageKey: this.key,
      loaded: records.size,
      skipped: warnings.length,
      warnings,
      hasUnreadableStorage: false,
    }
    return records.size
  }

  /* ---------------- 读 ---------------- */

  listCases(): CaseRef[] {
    return [...this.records.values()]
      .map((record) => toCaseRef(record.instance))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  }

  getCase(caseInstanceId: string): CaseInstance | null {
    return this.records.get(caseInstanceId)?.instance ?? null
  }

  listBranches(handle: CaseHandle): BranchSummary[] {
    const record = this.resolve(handle)
    const used = new Set<string>()
    return Object.values(record.instance.branches).map((branch) => {
      const base = displayBranchTitle(record, branch)
      let title = base
      let ordinal = 2
      while (used.has(title)) {
        title = base + ' ' + ordinal
        ordinal++
      }
      used.add(title)
      return { ...toBranchRef(branch), title }
    })
  }

  getBranch(handle: CaseHandle, branchId: string): Branch {
    return this.branchOf(this.resolve(handle), branchId)
  }

  getCheckpoints(handle: CaseHandle, branchId: string): TurnCheckpoint[] {
    return this.getBranch(handle, branchId).checkpoints
  }

  /**
   * 找某条回复的「前一份快照」，用来从它前面重新生成。
   *
   * 优先当前活跃分支；早期分支只存了分叉点一个快照，活跃分支里可能没有前一份，
   * 那就去别的分支找——只要那条回复在某个分支里带完整家谱。
   */
  findPredecessorOfTurn(handle: CaseHandle, turnId: string): { predecessor: TurnCheckpoint; turnNumber: number } | null {
    const record = this.resolve(handle)
    const instance = record.instance
    const active = instance.branches[instance.activeBranchId]
    const ordered = active
      ? [active, ...Object.values(instance.branches).filter((branch) => branch.branchId !== active.branchId)]
      : Object.values(instance.branches)
    for (const branch of ordered) {
      const index = branch.checkpoints.findIndex((item) => item.turnId === turnId)
      if (index > 0) {
        return { predecessor: branch.checkpoints[index - 1], turnNumber: branch.checkpoints[index].turnNumber }
      }
    }
    return null
  }

  /**
   * 在整案（所有分支）里按 turnId 找快照。
   *
   * 新分支只保存「分叉点及之后」的快照，被继承来的回复在本分支里没有快照；
   * 想在这些回复上重新生成 / 再分叉时，用这个接口回到父分支把它前面那份取出来。
   */
  findCheckpointByTurn(handle: CaseHandle, turnId: string): { branchId: string; index: number; checkpoint: TurnCheckpoint } | null {
    const record = this.resolve(handle)
    const found = this.findCheckpoint(record, turnId)
    if (!found) return null
    const index = found.branch.checkpoints.findIndex((item) => item.turnId === turnId)
    return { branchId: found.branch.branchId, index, checkpoint: found.checkpoint }
  }

  /** 时间轴 UI：全案 journal + 每条被哪些分支消费 */
  getJournal(caseInstanceId: string): JournalViewEntry[] {
    const record = this.records.get(caseInstanceId)
    if (!record) return []
    const owners = new Map<number, string[]>()
    for (const [branchId, seqs] of Object.entries(record.branchSeqs)) {
      for (const seq of seqs) {
        const list = owners.get(seq) ?? []
        list.push(branchId)
        owners.set(seq, list)
      }
    }
    return record.journal.map((entry, seq) => ({
      seq,
      ...entry,
      branchIds: owners.get(seq) ?? [],
    }))
  }

  getStats(handle: CaseHandle): CaseStats {
    const record = this.resolve(handle)
    const branches = Object.values(record.instance.branches)
    return {
      branches: branches.length,
      checkpoints: branches.reduce((sum, branch) => sum + branch.checkpoints.length, 0),
      journalEntries: record.journal.length,
      stateEntries: record.stateJournal.length,
    }
  }

  /** 当前案件库的粗略字符体积；用于档案页提醒本地存储压力。 */
  getStorageBytes(): number {
    let total = 0
    for (const record of this.records.values()) total += JSON.stringify(serializeRecord(record)).length
    return total
  }

  /** 清理所有案件里不再被任何分支/checkpoint 引用的 journal / state 槽位。 */
  compactAll(): { before: number; after: number } {
    const before = this.getStorageBytes()
    for (const record of this.records.values()) this.compactRecord(record)
    this.persist()
    return { before, after: this.getStorageBytes() }
  }

  private compactRecord(record: CaseRecord): void {
    const usedJournal = new Set<number>()
    for (const seqs of Object.values(record.branchSeqs)) {
      for (const seq of seqs) usedJournal.add(seq)
    }
    const usedState = new Set<number>()
    for (const branch of Object.values(record.instance.branches)) {
      for (const checkpoint of branch.checkpoints) {
        if (checkpoint.journalSeq !== undefined) usedJournal.add(checkpoint.journalSeq)
        if (checkpoint.stateSeq !== undefined) usedState.add(checkpoint.stateSeq)
      }
    }
    if (usedJournal.size === record.journal.length && usedState.size === record.stateJournal.length) return

    const journalMap = new Map<number, number>()
    const journal: TranscriptEntry[] = []
    for (let index = 0; index < record.journal.length; index++) {
      if (!usedJournal.has(index)) continue
      journalMap.set(index, journal.length)
      journal.push(record.journal[index])
    }
    const stateMap = new Map<number, number>()
    const stateJournal: GameState[] = []
    for (let index = 0; index < record.stateJournal.length; index++) {
      if (!usedState.has(index)) continue
      stateMap.set(index, stateJournal.length)
      stateJournal.push(record.stateJournal[index])
    }

    for (const branch of Object.values(record.instance.branches)) {
      const seqs = (record.branchSeqs[branch.branchId] ?? [])
        .map((seq) => journalMap.get(seq))
        .filter((seq): seq is number => seq !== undefined)
      record.branchSeqs[branch.branchId] = seqs
      branch.transcript = seqs.map((seq) => journal[seq])
      for (const checkpoint of branch.checkpoints) {
        if (checkpoint.journalSeq !== undefined) {
          const mapped = journalMap.get(checkpoint.journalSeq)
          if (mapped !== undefined) checkpoint.journalSeq = mapped
        }
        if (checkpoint.stateSeq !== undefined) {
          const mapped = stateMap.get(checkpoint.stateSeq)
          if (mapped !== undefined) checkpoint.stateSeq = mapped
        }
      }
    }

    record.journal = journal
    record.stateJournal = stateJournal
    record.stateIndex = new Map()
    stateJournal.forEach((state, index) => {
      const key = stateKey(state)
      if (!record.stateIndex.has(key)) record.stateIndex.set(key, index)
    })
  }

  /* ---------------- 写 ---------------- */

  /** 建案：一案一实例，根分支持有首个 Run */ 
  createCaseInstance(blueprint: CaseBlueprint, options: CreateCaseOptions): CaseInstance {
    const blueprintErrors = validateBlueprint(blueprint)
    if (blueprintErrors.length > 0) {
      throw new StoreError('invalid_blueprint', '蓝图不合法：' + blueprintErrors.join('；'), blueprintErrors)
    }
    const runId = options.runId?.trim()
    if (!runId) throw new StoreError('manifest_mismatch', 'createCaseInstance 需要非空 runId')
    if (options.manifest.runId !== runId) {
      throw new StoreError('manifest_mismatch', `manifest.runId(${options.manifest.runId}) 与 runId(${runId}) 不一致`)
    }
    const caseInstanceId = options.caseInstanceId?.trim() || makeId('case')
    if (options.manifest.caseInstanceId && options.manifest.caseInstanceId !== caseInstanceId) {
      throw new StoreError(
        'manifest_mismatch',
        `manifest.caseInstanceId(${options.manifest.caseInstanceId}) 与 caseInstanceId(${caseInstanceId}) 不一致`,
      )
    }
    if (this.records.has(caseInstanceId)) {
      throw new StoreError('case_exists', `案件已存在：${caseInstanceId}`)
    }
    this.assertWritable()
    const createdAt = options.createdAt ?? new Date().toISOString()
    const branchId = options.branchId?.trim() || makeId('branch')
    const manifest: RunManifest = { ...options.manifest, runId, caseInstanceId }
    const branch: Branch = {
      branchId,
      runId,
      parentBranchId: null,
      forkFromTurnId: null,
      manifest,
      status: 'active',
      checkpoints: [],
      transcript: [],
    }
    const instance: CaseInstance = {
      caseInstanceId,
      caseName: blueprint.caseName,
      caseType: blueprint.caseType,
      blueprint,
      createdAt,
      branches: { [branchId]: branch },
      activeBranchId: branchId,
    }
    const record: CaseRecord = {
      instance,
      journal: [],
      stateJournal: [],
      stateIndex: new Map(),
      branchSeqs: { [branchId]: [] },
      titles: { [branchId]: blueprint.caseName },
    }
    this.records.set(caseInstanceId, record)
    this.persist()
    return instance
  }

  /** 追加一条纯净交互流水，返回其在案件 journal 里的 seq */
  appendTranscriptEntry(handle: CaseHandle, branchId: string, entry: TranscriptEntry): number {
    const record = this.resolve(handle)
    const branch = this.branchOf(record, branchId)
    return this.appendTranscriptInternal(record, branch, entry)
  }

  /**
   * 追加回合断点。
   * - transcriptEntry 与 checkpoint.turnId 必须一致（同一回合一个 turnId）；
   * - 状态相同则复用 stateJournal 槽位（state 去重）；
   * - checkpoint 只保留 journalSeq / stateSeq 指针，正文与状态不复制。
   */
  appendCheckpoint(
    handle: CaseHandle,
    branchId: string,
    checkpoint: TurnCheckpoint,
    transcriptEntry?: TranscriptEntry,
  ): TurnCheckpoint {
    const record = this.resolve(handle)
    const branch = this.branchOf(record, branchId)
    const errors = validateCheckpointCore(checkpoint)
    if (errors.length > 0) {
      throw new StoreError('invalid_checkpoint', 'checkpoint 不合法：' + errors.join('；'), errors)
    }
    if (branch.checkpoints.some((item) => item.turnId === checkpoint.turnId)) {
      throw new StoreError('duplicate_turn', `分支 ${branchId} 已有 turnId=${checkpoint.turnId}`)
    }
    if (checkpoint.parentTurnId !== null && !this.hasTurn(record, checkpoint.parentTurnId)) {
      throw new StoreError('unknown_parent', `parentTurnId 找不到：${checkpoint.parentTurnId}`)
    }
    const journalBefore = record.journal.length
    const transcriptBefore = branch.transcript.length
    const seqsBefore = record.branchSeqs[branchId].length
    const stateBefore = record.stateJournal.length
    let appendedTranscript = false
    let normalizedState: GameState | null = null
    let addedStateSeq: number | null = null
    try {
      let journalSeq: number | undefined
      if (transcriptEntry) {
        if (transcriptEntry.turnId !== checkpoint.turnId) {
          throw new StoreError('turn_id_mismatch', 'transcriptEntry.turnId(' + transcriptEntry.turnId + ') 与 checkpoint.turnId(' + checkpoint.turnId + ') 不一致')
        }
        journalSeq = this.appendTranscriptInternal(record, branch, transcriptEntry, false)
        appendedTranscript = true
      } else {
        const index = branch.transcript.findIndex((item) => item.turnId === checkpoint.turnId)
        journalSeq = index >= 0 ? record.branchSeqs[branchId][index] : undefined
      }
      // 先把状态挂到案件蓝图（串案蓝图优先报错，比缺正文更接近真实原因）
      normalizedState = normalizeStateForCase(record.instance, checkpoint.gameState)
      // accuse 是终局裁决检查点，正文由随后的 epilogue 承载；允许它先于正文落盘，
      // 这样后日谈生成失败/刷新时结局状态仍然存在。
      const narrativeWithoutTranscript = NARRATIVE_STEP_TYPES.includes(checkpoint.stepType) && checkpoint.stepType !== 'accuse'
      if (journalSeq === undefined && narrativeWithoutTranscript) {
        // 其他叙事步骤必须指到真实正文：否则刷新重建时这段正文无处可取（静默丢文）
        throw new StoreError(
          'missing_transcript',
          '叙事步骤 ' + checkpoint.stepType + ' 缺少对应 transcript 正文（turnId=' + checkpoint.turnId + '）',
        )
      }
      const stateSeq = this.indexState(record, normalizedState)
      if (stateSeq >= stateBefore) addedStateSeq = stateSeq
      const transcriptLength = journalSeq !== undefined
        ? branch.transcript.findIndex((item) => item.turnId === checkpoint.turnId) + 1
        : branch.transcript.length
      const stored: TurnCheckpoint = {
        turnId: checkpoint.turnId,
        parentTurnId: checkpoint.parentTurnId,
        stepType: checkpoint.stepType,
        turnNumber: checkpoint.turnNumber,
        actionSummary: checkpoint.actionSummary,
        gameState: record.stateJournal[stateSeq],
        transcriptLength,
        createdAt: checkpoint.createdAt || new Date().toISOString(),
        ...(journalSeq !== undefined ? { journalSeq } : {}),
        stateSeq,
      }
      branch.checkpoints.push(stored)
      // 一次 persist 同时写 transcript + checkpoint；失败时内存保留，storage 仍是上一次完整快照。
      this.persist()
      return stored
    } catch (error) {
      // 任何中途失败都回滚本次 append，避免内存里出现「有正文、没 checkpoint」的孤儿。
      if (branch.checkpoints[branch.checkpoints.length - 1]?.turnId === checkpoint.turnId) {
        branch.checkpoints.pop()
      }
      if (appendedTranscript) {
        if (record.journal.length > journalBefore) record.journal.pop()
        if (branch.transcript.length > transcriptBefore) branch.transcript.pop()
        if (record.branchSeqs[branchId].length > seqsBefore) record.branchSeqs[branchId].pop()
      }
      if (addedStateSeq !== null && normalizedState) {
        record.stateJournal.length = stateBefore
        record.stateIndex.delete(stateKey(normalizedState))
      }
      throw error
    }
  }

  /**
   * 一次性的旧数据修复：早期分叉只保存「分叉点」一个快照。
   * 按父子顺序把父分支里缺的祖先快照补回来（幂等；只复制元数据，状态仍共享）。
   */
  repairBranchAncestry(): { branches: number; checkpoints: number } {
    let branches = 0
    let checkpoints = 0
    let changed = false
    for (const record of this.records.values()) {
      const byId = record.instance.branches
      const order: Branch[] = []
      const seen = new Set<string>()
      const visit = (branch: Branch): void => {
        if (seen.has(branch.branchId)) return
        seen.add(branch.branchId)
        const parent = branch.parentBranchId ? byId[branch.parentBranchId] : null
        if (parent) visit(parent)
        order.push(branch)
      }
      for (const branch of Object.values(byId)) visit(branch)
      for (const branch of order) {
        if (!branch.parentBranchId || !branch.forkFromTurnId) continue
        const parent = byId[branch.parentBranchId]
        if (!parent) continue
        const index = parent.checkpoints.findIndex((item) => item.turnId === branch.forkFromTurnId)
        if (index <= 0) continue
        const own = new Set(branch.checkpoints.map((item) => item.turnId))
        const missing = parent.checkpoints.slice(0, index + 1).filter((item) => !own.has(item.turnId))
        if (missing.length === 0) continue
        branch.checkpoints = [...missing.map((item) => ({ ...item })), ...branch.checkpoints]
        branches += 1
        checkpoints += missing.length
        changed = true
      }
    }
    if (changed) this.persist()
    return { branches, checkpoints }
  }

  /** 设置分支终局状态（win/lose/social_fail/abandoned） */
  setBranchStatus(handle: CaseHandle, branchId: string, status: BranchStatus): Branch {
    if (!isBranchStatus(status)) {
      throw new StoreError('invalid_payload', `分支状态非法：${String(status)}`)
    }
    const record = this.resolve(handle)
    const branch = this.branchOf(record, branchId)
    branch.status = status
    this.persist()
    return branch
  }

  /**
   * 从任意 checkpoint 分叉：新分支继承祖先 transcript 前缀（共享 journal 引用）+ 该 checkpoint 快照。
   * 父分支完全不受影响（checkpoint 状态深拷贝，后续追加互不可见）。
   */
  forkBranch(
    handle: CaseHandle,
    fromTurnId: string,
    newRunId: string,
    title?: string,
    options: ForkBranchOptions = {},
  ): Branch {
    const record = this.resolve(handle)
    const instance = record.instance
    const runId = newRunId?.trim()
    if (!runId) throw new StoreError('manifest_mismatch', 'forkBranch 需要非空 newRunId')
    if (Object.values(instance.branches).some((branch) => branch.runId === runId)) {
      throw new StoreError('branch_exists', `runId 已被本案件占用：${runId}`)
    }
    const found = this.findCheckpoint(record, fromTurnId)
    if (!found) throw new StoreError('turn_not_found', `找不到 checkpoint：${fromTurnId}`)
    const { branch: source, checkpoint } = found
    if (options.manifest && options.manifest.runId !== runId) {
      throw new StoreError(
        'manifest_mismatch',
        `options.manifest.runId(${options.manifest.runId}) 与 newRunId(${runId}) 不一致`,
      )
    }
    if (options.branchId && instance.branches[options.branchId]) {
      throw new StoreError('branch_exists', `分支已存在：${options.branchId}`)
    }
    const branchId = options.branchId?.trim() || makeId('branch')
    const manifest: RunManifest = {
      ...(options.manifest ?? source.manifest),
      runId,
      caseInstanceId: instance.caseInstanceId,
    }
    const seqs = record.branchSeqs[source.branchId].slice(0, checkpoint.transcriptLength)
    // 分叉点之前的所有快照一并继承。
    // 只留分叉点一个快照的话，新分支里「分叉前那些回复」没有前一份快照，
    // 重新生成 / 再分叉都会失败；继承完整家谱后新分支在自己内部就能回溯。
    // 状态是按内容寻址共享的（stateSeq 指向 stateJournal），这里只复制元数据，不复制状态。
    const forkIndex = source.checkpoints.findIndex((item) => item.turnId === checkpoint.turnId)
    const inherited = source.checkpoints.slice(0, forkIndex + 1).map((item) => ({ ...item }))
    const child: Branch = {
      branchId,
      runId,
      parentBranchId: source.branchId,
      forkFromTurnId: checkpoint.turnId,
      manifest,
      status: 'active',
      checkpoints: inherited.length > 0 ? inherited : [cloneCheckpoint(instance, checkpoint)],
      transcript: seqs.map((seq) => record.journal[seq]),
    }
    instance.branches[branchId] = child
    record.branchSeqs[branchId] = [...seqs]
    record.titles[branchId] = uniqueBranchTitle(record, title?.trim() || displayBranchTitle(record, source) + ' · ' + forkDescriptor(checkpoint))
    this.persist()
    return child
  }

  /**
   * 从「开场前」开一条新分支：不继承任何 checkpoint/transcript，
   * 由调用方用同一份蓝图重新生成开场。用于「重写开场」。
   */
  forkRootBranch(
    handle: CaseHandle,
    newRunId: string,
    title?: string,
    options: ForkBranchOptions = {},
  ): Branch {
    const record = this.resolve(handle)
    const instance = record.instance
    const runId = newRunId?.trim()
    if (!runId) throw new StoreError('manifest_mismatch', 'forkRootBranch 需要非空 newRunId')
    if (Object.values(instance.branches).some((branch) => branch.runId === runId)) {
      throw new StoreError('branch_exists', `runId 已被本案件占用：${runId}`)
    }
    if (options.branchId && instance.branches[options.branchId]) {
      throw new StoreError('branch_exists', `分支已存在：${options.branchId}`)
    }
    const source = this.branchOf(record, instance.activeBranchId)
    if (options.manifest && options.manifest.runId !== runId) {
      throw new StoreError(
        'manifest_mismatch',
        `options.manifest.runId(${options.manifest.runId}) 与 newRunId(${runId}) 不一致`,
      )
    }
    const branchId = options.branchId?.trim() || makeId('branch')
    const manifest: RunManifest = {
      ...(options.manifest ?? source.manifest),
      runId,
      caseInstanceId: instance.caseInstanceId,
    }
    const child: Branch = {
      branchId,
      runId,
      parentBranchId: source.branchId,
      forkFromTurnId: null,
      manifest,
      status: 'active',
      checkpoints: [],
      transcript: [],
    }
    instance.branches[branchId] = child
    record.branchSeqs[branchId] = []
    record.titles[branchId] = uniqueBranchTitle(record, title?.trim() || displayBranchTitle(record, source) + ' · 开场分支')
    this.persist()
    return child
  }

  /**
   * 删除分支。
   *
   * - 默认（cascade=false）只允许删没有子分支的叶子；
   * - cascade=true 时连同整棵子树一起删，这样任何分支都能删，不必先层层清子节点；
   * - 至少保留一个分支；删到当前分支时回退到最近的祖先或任意剩余分支。
   */
  deleteBranch(handle: CaseHandle, branchId: string, options: { cascade?: boolean } = {}): CaseInstance {
    const record = this.resolve(handle)
    const instance = record.instance
    const branch = this.branchOf(record, branchId)
    const all = Object.values(instance.branches)
    if (all.length <= 1) {
      throw new StoreError('invalid_payload', '最后一个分支不能删除')
    }
    // 收集整棵子树（自己 + 所有后代），循环直到不再新增。
    const doomed = new Set<string>([branchId])
    let grew = true
    while (grew) {
      grew = false
      for (const item of all) {
        if (item.parentBranchId && doomed.has(item.parentBranchId) && !doomed.has(item.branchId)) {
          doomed.add(item.branchId)
          grew = true
        }
      }
    }
    if (doomed.size > 1 && options.cascade !== true) {
      throw new StoreError('invalid_payload', '该分支还有 ' + (doomed.size - 1) + ' 个子分支；确认后可连同子树一起删除')
    }
    if (all.length - doomed.size < 1) {
      throw new StoreError('invalid_payload', '至少保留一个分支')
    }
    if (doomed.has(instance.activeBranchId)) {
      let fallback = branch.parentBranchId && !doomed.has(branch.parentBranchId)
        ? instance.branches[branch.parentBranchId]
        : null
      if (!fallback) {
        let cursor = branch.parentBranchId ? instance.branches[branch.parentBranchId] : null
        while (cursor && doomed.has(cursor.branchId)) {
          cursor = cursor.parentBranchId ? instance.branches[cursor.parentBranchId] : null
        }
        fallback = cursor ?? null
      }
      if (!fallback) fallback = all.find((item) => !doomed.has(item.branchId)) ?? null
      if (!fallback) throw new StoreError('invalid_payload', '没有可回退的分支')
      instance.activeBranchId = fallback.branchId
    }
    for (const id of doomed) {
      delete instance.branches[id]
      delete record.branchSeqs[id]
      delete record.titles[id]
    }
    this.compactRecord(record)
    this.persist()
    return instance
  }

  /** 删除整个案件（含全部分支、文本与状态记录）；不可撤销。 */
  deleteCase(caseInstanceId: string): void {
    if (!this.records.has(caseInstanceId)) throw new StoreError('case_not_found', '案件不存在或已删除')
    this.records.delete(caseInstanceId)
    this.persist()
  }

  /** 重命名分支；保留唯一性，并同步更新后代分支标题前缀（分支 ID 不变）。 */
  /** 改案件显示名（只改案件标题与目录名，蓝图里的原始案名保持不可变）。 */
  renameCase(handle: CaseHandle, caseName: string): CaseInstance {
    const record = this.resolve(handle)
    const name = String(caseName ?? '').trim()
    if (!name) throw new StoreError('invalid_payload', '案件名不能为空')
    record.instance.caseName = name
    this.persist()
    return record.instance
  }

  renameBranch(handle: CaseHandle, branchId: string, title: string): CaseInstance {
    const record = this.resolve(handle)
    const instance = record.instance
    const target = this.branchOf(record, branchId)
    const desired = title.trim()
    if (!desired) throw new StoreError('invalid_payload', '分支名不能为空')
    const oldTitle = displayBranchTitle(record, target)
    const used = new Set(
      Object.values(instance.branches)
        .filter((item) => item.branchId !== branchId)
        .map((item) => record.titles[item.branchId] ?? ''),
    )
    let next = desired
    let ordinal = 2
    while (used.has(next)) {
      next = desired + ' ' + ordinal
      ordinal++
    }
    for (const branch of Object.values(instance.branches)) {
      if (branch.branchId === branchId) {
        record.titles[branchId] = next
        continue
      }
      const raw = record.titles[branch.branchId] ?? ''
      if (raw.startsWith(oldTitle + ' · ')) {
        record.titles[branch.branchId] = next + raw.slice(oldTitle.length)
      }
    }
    this.persist()
    return instance
  }

  /** 切换活跃分支（只改指针，不动任何分支内容） */
  switchBranch(handle: CaseHandle, branchId: string): Branch {
    const record = this.resolve(handle)
    const branch = this.branchOf(record, branchId)
    record.instance.activeBranchId = branchId
    this.persist()
    return branch
  }

  /* ---------------- 导出 / 导入 ---------------- */

  exportCase(handle: CaseHandle): CaseExport {
    const record = this.resolve(handle)
    return {
      schemaVersion: CASE_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      case: serializeRecord(record),
    }
  }

  exportCaseJson(handle: CaseHandle): string {
    return JSON.stringify(this.exportCase(handle), null, 2)
  }

  /** 只导出某一条分支（仍是可导入的 CaseExport 信封）；父分支关系置空，方便单独携带。 */
  exportBranchJson(handle: CaseHandle, branchId: string): string {
    const record = this.resolve(handle)
    this.branchOf(record, branchId)
    const exported = this.exportCase(handle)
    const branch = exported.case.branches.find((item) => item.branchId === branchId)
    if (!branch) throw new StoreError('branch_not_found', `分支不存在：${branchId}`)
    exported.case.branches = [{
      ...branch,
      parentBranchId: null,
      forkFromTurnId: null,
    }]
    exported.case.activeBranchId = branchId
    return JSON.stringify(exported, null, 2)
  }

  /** 导入单案（接受导出信封、落盘 case 对象或 JSON 字符串）；校验失败不落库 */
  importCase(payload: unknown, options: ImportCaseOptions = {}): CaseInstance {
    let raw: unknown = payload
    if (typeof payload === 'string') {
      try {
        raw = JSON.parse(payload)
      } catch (error) {
        throw new StoreError('invalid_payload', '导入内容不是合法 JSON：' + messageOf(error))
      }
    }
    const caseRaw = isRecord(raw) && 'case' in raw ? (raw as { case: unknown }).case : raw
    const checked = validateStoredCase(caseRaw)
    if (!checked.ok) {
      throw new StoreError('invalid_payload', '导入案件不合法：' + checked.errors.join('；'), checked.errors)
    }
    const stored = checked.value
    if (this.records.has(stored.caseInstanceId) && !options.overwrite) {
      throw new StoreError('case_exists', `案件已存在：${stored.caseInstanceId}（需要覆盖请显式传 overwrite）`)
    }
    this.assertWritable()
    const record = deserializeRecord(stored)
    this.records.set(stored.caseInstanceId, record)
    this.persist()
    return record.instance
  }

  /* ---------------- 加载 / 落盘 ---------------- */

  /** 从 storage 读取（替换内存内容）。返回逐条隔离报告 */
  load(): LoadReport {
    const report: LoadReport = {
      storageKey: this.key,
      loaded: 0,
      skipped: 0,
      warnings: [],
      hasUnreadableStorage: false,
    }
    this.records.clear()
    const storage = this.storage
    if (!storage) {
      this.report = report
      return report
    }
    let raw: string | null = null
    try {
      raw = storage.getItem(this.key)
    } catch (error) {
      report.warnings.push('读取本地案件存储失败：' + messageOf(error))
      this.report = report
      return report
    }
    if (!raw || !raw.trim()) {
      this.report = report
      return report
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      report.hasUnreadableStorage = true
      report.warnings.push('本地案件存储不是合法 JSON，已保留原文件（自动写入将被拒绝）：' + messageOf(error))
      this.report = report
      return report
    }
    const cases = Array.isArray(parsed)
      ? parsed
      : isRecord(parsed) && Array.isArray(parsed.cases)
        ? parsed.cases
        : null
    if (!cases) {
      report.hasUnreadableStorage = true
      report.warnings.push('本地案件存储结构不认识（既不是数组也没有 cases 字段），已保留原文件')
      this.report = report
      return report
    }
    cases.forEach((rawCase, index) => {
      try {
        const checked = validateStoredCase(rawCase)
        if (!checked.ok) {
          report.skipped++
          report.warnings.push(`案件 #${index} 损坏，已跳过：${checked.errors.slice(0, 3).join('；')}`)
          return
        }
        const record = deserializeRecord(checked.value)
        if (this.records.has(record.instance.caseInstanceId)) {
          report.skipped++
          report.warnings.push(`案件 #${index} caseInstanceId 重复，已跳过：${record.instance.caseInstanceId}`)
          return
        }
        this.records.set(record.instance.caseInstanceId, record)
        report.loaded++
      } catch (error) {
        // 单条损坏绝不拖垮其余案件
        report.skipped++
        report.warnings.push(`案件 #${index} 重建失败，已跳过：${messageOf(error)}`)
      }
    })
    if (report.skipped > 0) {
      console.warn(`[cases] 已跳过 ${report.skipped} 条损坏案件（共 ${cases.length} 条）`)
    }
    this.report = report
    return report
  }

  /** 是否会被防覆盖守卫拦下（内存为空 + 本地已有数据） */
  private willBlockWrite(): boolean {
    const storage = this.storage
    if (!storage || !this.overwriteGuard || this.records.size > 0) return false
    try {
      const existing = storage.getItem(this.key)
      return !!existing && existing.trim() !== '' && existing.trim() !== '[]'
    } catch {
      return false
    }
  }

  private assertWritable(): void {
    if (!this.willBlockWrite()) return
    throw new StoreError(
      'storage_blocked',
      `本地 ${this.key} 已有无法解析的案件数据，拒绝用空内存覆盖；请先导出/清理后重试`,
    )
  }

  private persist(): boolean {
    if (this.persistHook) {
      try {
        const database = this.exportDatabase()
        this.persistBlocked = false
        this.storageError = null
        void this.persistHook(database).catch((error) => {
          this.storageError = '写入 IndexedDB 失败：' + messageOf(error)
          console.warn('[cases] 写入 IndexedDB 失败：' + messageOf(error))
        })
        return true
      } catch (error) {
        this.storageError = '准备 IndexedDB 数据失败：' + messageOf(error)
        return false
      }
    }
    const storage = this.storage
    if (!storage) {
      this.storageError = '当前环境没有可用的本地存储，案件不会自动保存'
      return false
    }
    if (this.willBlockWrite()) {
      this.persistBlocked = true
      this.storageError = '本地已有无法解析的案件数据，已拒绝覆盖；请先导出或清理后重试'
      console.error('[cases] 内存案件为空但本地已有数据，拒绝覆盖')
      return false
    }
    try {
      storage.setItem(this.key, JSON.stringify(this.exportDatabase()))
      this.persistBlocked = false
      this.storageError = null
      return true
    } catch (error) {
      // 配额/隐私模式失败：不阻塞游戏，但要让 UI 能看到「未保存」
      this.persistBlocked = false
      this.storageError = '写入本地存储失败：' + messageOf(error)
      console.warn('[cases] 写入本地存储失败：' + messageOf(error))
      return false
    }
  }

  /* ---------------- 内部工具 ---------------- */

  private resolve(handle: CaseHandle): CaseRecord {
    const id = typeof handle === 'string' ? handle : handle.caseInstanceId
    const record = this.records.get(id)
    if (!record) throw new StoreError('case_not_found', `案件不存在：${id}`)
    return record
  }

  private branchOf(record: CaseRecord, branchId: string): Branch {
    const branch = record.instance.branches[branchId]
    if (!branch) throw new StoreError('branch_not_found', `分支不存在：${branchId}`)
    return branch
  }

  private hasTurn(record: CaseRecord, turnId: string): boolean {
    return Object.values(record.instance.branches).some((branch) =>
      branch.checkpoints.some((checkpoint) => checkpoint.turnId === turnId),
    )
  }

  private findCheckpoint(
    record: CaseRecord,
    turnId: string,
  ): { branch: Branch; checkpoint: TurnCheckpoint } | null {
    // turnId 全局唯一；分叉副本会同时存在于父子分支，优先当前活跃分支，语义最直观
    const active = record.instance.branches[record.instance.activeBranchId]
    const ordered = active
      ? [active, ...Object.values(record.instance.branches).filter((branch) => branch.branchId !== active.branchId)]
      : Object.values(record.instance.branches)
    for (const branch of ordered) {
      const checkpoint = branch.checkpoints.find((item) => item.turnId === turnId)
      if (checkpoint) return { branch, checkpoint }
    }
    return null
  }

  private appendTranscriptInternal(record: CaseRecord, branch: Branch, entry: TranscriptEntry, persist = true): number {
    const errors = validateTranscriptEntry(entry)
    if (errors.length > 0) {
      throw new StoreError('invalid_payload', 'transcriptEntry 不合法：' + errors.join('；'), errors)
    }
    if (record.journal.some((item) => item.turnId === entry.turnId)) {
      throw new StoreError('duplicate_turn', `案件 journal 已有 turnId=${entry.turnId}`)
    }
    const seq = record.journal.length
    const stored: TranscriptEntry = { ...entry }
    record.journal.push(stored)
    branch.transcript.push(stored)
    record.branchSeqs[branch.branchId].push(seq)
    if (persist) this.persist()
    return seq
  }

  private indexState(record: CaseRecord, state: GameState): number {
    const key = stateKey(state)
    const existing = record.stateIndex.get(key)
    if (existing !== undefined) return existing
    const index = record.stateJournal.length
    record.stateJournal.push(state)
    record.stateIndex.set(key, index)
    return index
  }
}

/** 默认仓库：首次调用才创建（避免模块导入即读 localStorage） */
let defaultStore: CaseStore | null = null

export function getCaseStore(): CaseStore {
  if (!defaultStore) defaultStore = new CaseStore()
  return defaultStore
}

/** 测试/多实例场景用工厂，避免污染默认单例 */
export function createCaseStore(options: CaseStoreOptions = {}): CaseStore {
  return new CaseStore(options)
}
