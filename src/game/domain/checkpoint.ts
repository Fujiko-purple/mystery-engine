/**
 * 运行数据树：CaseInstance -> Branch -> TurnCheckpoint。
 *
 * 依赖铁律：纯类型；零外部依赖、零 React、零网络。
 * 聚合键一律是 caseInstanceId（绝不用案件名聚合）；蓝图不可变，全部分支共享同一份。
 * journalSeq / stateSeq 只作为持久化指针：文本真源与状态真源各存一份，checkpoint 用序号引用，
 * 避免重复拷贝长文本；内存态仍直接持有 gameState 以便确定性执行。
 */

import type { CaseBlueprint, CaseType, Difficulty } from './blueprint'
import type { GameState } from './state'
import type { TranscriptEntry } from './transcript'

/** 冻结的运行环境指纹：同一 Run 内不可变，分叉时随 Branch 复制 */
export interface RunManifest {
  runId: string
  caseInstanceId: string
  engineVersion: string
  provider: string
  model: string
  routingSnapshot: Record<string, unknown>
  promptHashes: Record<string, string>
  schemaHashes: Record<string, string>
  topologyHash: string
  blueprintHash: string
  createdAt: string
  /**
   * 建案时玩家选的难度（可选，旧存档没有）。
   * 真相锁定到开场写成之间没有任何检查点，刷新 / 切走再「补写开场」时只能从这里拿回难度，
   * 否则开场按「标准」写、整局难度变成空。分叉时随 manifest 一起复制。
   */
  difficulty?: Difficulty | null
}

/** Checkpoint 步骤类型（比 transcript 多出选场景/真相锁定两个非叙事步骤） */
export type CheckpointStepType =
  | 'scene_select'
  | 'truth_locked'
  | 'opening'
  | 'action'
  | 'reasoning'
  | 'accuse'
  | 'failed_accusation'

export const CHECKPOINT_STEP_TYPES: readonly CheckpointStepType[] = [
  'scene_select',
  'truth_locked',
  'opening',
  'action',
  'reasoning',
  'accuse',
  'failed_accusation',
]

export function isCheckpointStepType(value: unknown): value is CheckpointStepType {
  return typeof value === 'string' && (CHECKPOINT_STEP_TYPES as readonly string[]).includes(value)
}

/** 单回合断点 */
export interface TurnCheckpoint {
  turnId: string
  parentTurnId: string | null
  stepType: CheckpointStepType
  turnNumber: number
  /** 人话行动摘要（运行记录用） */
  actionSummary: string
  gameState: GameState
  /** 指向 transcript 前 N 条，避免重复拷贝长文本 */
  transcriptLength: number
  createdAt: string
  /** 持久化文本真源指针（可选） */
  journalSeq?: number
  /** 持久化状态真源指针（可选） */
  stateSeq?: number
}

export type BranchStatus = 'active' | 'win' | 'lose' | 'social_fail' | 'abandoned'

export const BRANCH_STATUSES: readonly BranchStatus[] = [
  'active',
  'win',
  'lose',
  'social_fail',
  'abandoned',
]

export function isBranchStatus(value: unknown): value is BranchStatus {
  return typeof value === 'string' && (BRANCH_STATUSES as readonly string[]).includes(value)
}

/**
 * 「主张已确认、现场反应还没写」的那次指认（随分支落盘）。
 * 只存裁决需要的最小事实；写完之后清空。读档时锚点对不上就作废，不会串到别的盘面。
 */
export interface PendingReboundSnapshot {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
  verdict: 'win' | 'lose'
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  reason: string
  missingEvidenceIds: string[]
  /** 记下时分支最后一个检查点的 turnId；分支还没有检查点时为 null。 */
  anchorTurnId: string | null
  savedAt: number
}

/** 分支：拥有独立 transcript 与 checkpoints，共享 CaseInstance.blueprint */
export interface Branch {
  branchId: string
  runId: string
  parentBranchId: string | null
  forkFromTurnId: string | null
  /** 挂在 Branch/Run 上，改配置后分叉也能准确审计 */
  manifest: RunManifest
  status: BranchStatus
  checkpoints: TurnCheckpoint[]
  transcript: TranscriptEntry[]
  /** 待补写的指认回弹；以前只存在浏览器本地，换 origin / 清站点数据就能零代价撤回指认。 */
  pendingRebound?: PendingReboundSnapshot
}

/** 案件实例：全局唯一聚合主键 */
export interface CaseInstance {
  caseInstanceId: string
  caseName: string
  caseType: CaseType
  /** 不可变，全部分支共享同一份 */
  blueprint: CaseBlueprint
  createdAt: string
  branches: Record<string, Branch>
  activeBranchId: string
}

/** 案件轻量引用（Run 列表 / 档案列表用，不含蓝图正文） */
export interface CaseRef {
  caseInstanceId: string
  caseName: string
  caseType: CaseType
  createdAt: string
}

/** 分支轻量引用（时间轴 UI 用） */
export interface BranchRef {
  branchId: string
  runId: string
  parentBranchId: string | null
  forkFromTurnId: string | null
  status: BranchStatus
}

export function toCaseRef(instance: CaseInstance): CaseRef {
  return {
    caseInstanceId: instance.caseInstanceId,
    caseName: instance.caseName,
    caseType: instance.caseType,
    createdAt: instance.createdAt,
  }
}

export function toBranchRef(branch: Branch): BranchRef {
  return {
    branchId: branch.branchId,
    runId: branch.runId,
    parentBranchId: branch.parentBranchId,
    forkFromTurnId: branch.forkFromTurnId,
    status: branch.status,
  }
}

/**
 * 投影输入：只持有蓝图与状态的只读引用；transcript 仅当视图明确需要时才传入。
 * JudgeView 永远不会读取 transcript（终局判定只看真相与已入卷证据）。
 */
export interface ProjectionSource {
  blueprint: CaseBlueprint
  state: GameState
  /** 可选：当前分支的纯净交互流水 */
  transcript?: readonly TranscriptEntry[]
  /** 可选：当前回合 ID，用于投影元信息 */
  turnId?: string
}
