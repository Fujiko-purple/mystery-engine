/**
 * 游戏控制器 · 会话与结果类型（GameSession / 回调 / 校验报告）。
 * 从 game-controller.ts 原样拆出；对外仍从 ../game-controller 导入。
 */

import type { CaseBlueprint } from '../../domain/blueprint'
import type { RunManifest, TurnCheckpoint } from '../../domain/checkpoint'
import type { GameState } from '../../domain/state'
import type { TranscriptEntry } from '../../domain/transcript'
import type { JournalCall, JournalEvent, JournalTurn } from '../../governance/journal'
import type { CaseStore } from '../checkpoints'
import type { CallHooks } from '../llm-client'

/* ------------------------------------------------------------------ */
/* 会话与结果                                                          */
/* ------------------------------------------------------------------ */

export interface PendingVerdict {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
  verdict: 'win' | 'lose'
  loseReasonType?: 'wrong_target' | 'wrong_mechanism' | 'insufficient_evidence'
  reason: string
  missingEvidenceIds: string[]
}

/** 本 Run 的人话运行记录容器：调用 / 回合 / 非 LLM 事件。 */
export interface GameJournal {
  calls: JournalCall[]
  turns: JournalTurn[]
  events: JournalEvent[]
}

/**
 * 已确认但还没生成完的指认回弹（不做任何状态变更）。
 * 会话里只在内存；store 另把它按 案件+分支 记在本地存储，刷新后恢复成「待补写现场反应」。
 */
export interface PendingRebound {
  pending: PendingVerdict
}

export interface GameSession {
  runId: string
  /** 案件/分支/断点仓库；测试可注入 createCaseStore({storage:null}) */
  store: CaseStore
  caseInstanceId: string | null
  branchId: string | null
  state: GameState
  blueprint: CaseBlueprint | null
  /** 选场景时冻结的案件名；蓝图生成前用于 prompt */
  selectedCaseName: string | null
  /** 选场景时冻结的题材基调；蓝图生成前用于 prompt */
  selectedGenreHint: string | null
  /** 选场景时冻结的玩家入口（SceneOption.playerHook）；蓝图生成前注入 truth_generate */
  selectedPlayerHook: string | null
  /** 玩家自定义的场景原文；存在时 truth_generate 以此为准，跳过 scene_generate。 */
  customPremise: string | null
  transcript: TranscriptEntry[]
  pendingVerdict: PendingVerdict | null
  /** 裁决已确认、等待后果 AI 写回弹的中间态；失败时保留以便重试。 */
  pendingRebound: PendingRebound | null
  turnSeq: number
  /** 第几次发起终局裁决；用于给每次 accuse 调用/记录一个唯一 turnId，避免覆盖。 */
  accusationSeq: number
  checkpoints: TurnCheckpoint[]
  manifest: RunManifest | null
  /** 供生成阶段注入的历史套路（人话短句即可） */
  tropeHistory: string[]
  /** 生成阶段用的历史案件摘要 */
  historyTopics: string
  /** 本次场景生成固定的程序约束（重试复用；换一批时清空） */
  sceneConstraintText?: string
  /** 本次会话已丢弃的场景候选（只用于避重，不进档案） */
  sceneRejects?: string[]
  /**
   * 上一批候选的导语原文。
   * 选中场景后 state.lastText 会被换成场景描述，玩家从难度页退回候选页时用它还原导语。
   */
  sceneIntroText?: string
  /** 人话运行记录：callStage 产出的调用 + 控制器写入的回合/事件 */
  journal: GameJournal
  /**
   * 还没写进案件仓库的步骤（按顺序）。仓库写入失败时留在这里，下一次落盘先补写它们，
   * 父子链（parentTurnId）才不会断——以前失败一次，之后每回合都因 unknown_parent 静默存不进去。
   */
  unsavedSteps?: UnsavedStep[]
  /** 最近一次步骤落盘失败的玩家可读原因；全部补写成功后清空。 */
  persistError?: string | null
}

/** 一个待补写的步骤：正文（可没有，例如终局裁决检查点）+ 检查点。 */
export interface UnsavedStep {
  entry?: TranscriptEntry
  checkpoint: TurnCheckpoint
}

export interface StageResult {
  status?: 'done' | 'failed'
  /** 程序侧备注（例如审查未通过、使用正文兜底），不是模型调用错误。 */
  note?: string
  error?: string
}

/** 程序校验结果：不是模型调用，但需要出现在过程面板里。 */
export interface ValidationReport {
  /** 对应生成阶段，例如 scene_generate / truth_generate / turn。 */
  stage: string
  /** 人话标题，例如“场景候选数量”。 */
  label: string
  ok: boolean
  errors?: string[]
  warnings?: string[]
  detail?: string
}

export interface GameCallbacks extends CallHooks {
  /** 当前阶段变化（用于 UI 在长生成时显示进度） */
  onStage?: (stage: string) => void
  /** 阶段在模型调用之后被程序判定为完成/失败；用于实时修正过程面板状态。 */
  onStageResult?: (stage: string, result: StageResult) => void
  /** State-Sync 补全时的额外调用可见性 */
  onStateSync?: (info: { issues: string[]; used: boolean }) => void
  /** 非阻塞降级：操作继续，但需要让玩家知道某一步被兜底了。 */
  onWarning?: (message: string) => void
  /** 程序校验（通过/失败）也进入过程面板，像编译检查一样可见。 */
  onValidation?: (report: ValidationReport) => void
}
