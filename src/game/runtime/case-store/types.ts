/**
 * 案件仓库 · 存储键、落盘记录形状、对外选项与 StoreError。
 * 从 checkpoints.ts 原样拆出；对外仍从 ../checkpoints 导入。
 */

import type { CaseBlueprint, CaseType } from '../../domain/blueprint'
import type {
  BranchRef,
  BranchStatus,
  CaseInstance,
  CheckpointStepType,
  PendingReboundSnapshot,
  RunManifest,
} from '../../domain/checkpoint'
import type { GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'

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
  /** 待补写的指认回弹（可选，旧档没有这个字段） */
  pendingRebound?: PendingReboundSnapshot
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
export interface CaseRecord {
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
  /**
   * 作为副本导入：换一个新的 caseInstanceId（分支 manifest 一起改），原案件不动。
   * 同一台机器上导回自己导出的案件/分支时用（否则必然撞上「案件已存在」）。
   */
  asCopy?: boolean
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
