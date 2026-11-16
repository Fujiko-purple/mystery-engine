/**
 * V4 运行时事务（Turn Transaction）。
 *
 * 依赖铁律：只依赖 domain 纯类型；零 React、零网络、零宿主 I/O。
 *
 * 语义（对应《V4 重构实施纲要》2.5 / 工作流 C）：
 * - 每个 AI 回合开始前克隆「可回滚白名单字段」：state / transcript / checkpoint 指针 / turnId / callCount；
 * - 回合内任何失败（网络、JSON、Schema、业务校验）都必须回到操作前，玩家盘面与上下文不允许半更新；
 * - 回滚永远从**事务私有的基线**重新克隆后写回，绝不把基线对象交出去，
 *   因此「回滚 → 再回滚」结果稳定，外部若仍持有旧 state 引用也不会把基线改脏；
 * - 函数、AbortController、事件回调等不可序列化运行时句柄**不进快照、不回滚覆盖**
 *   （见 TRANSACTION_NON_SERIALIZABLE_FIELDS），回滚后仍是同一个对象引用。
 *
 * 不在本模块范围：State-Sync 补全、checkpoint 落盘（见 ./checkpoints.ts）、LLM 调用本身。
 */

import type { GameState } from '../domain/state'
import type { TranscriptEntry } from '../domain/transcript'

/** 当前回合 checkpoint 指针：只存定位信息，绝不存正文/状态本体 */
export interface CheckpointPointer {
  /** 指向 CaseInstance 分支里的 TurnCheckpoint.turnId */
  turnId: string
  branchId: string
  /** 该 checkpoint 在分支 transcript 里的长度（= 已消费的对话条数） */
  transcriptLength: number
  /** 持久化文本真源指针（checkpoint 只引用，不复制长文本） */
  journalSeq?: number
  /** 持久化状态真源指针 */
  stateSeq?: number
}

/** 事务生命周期事件（供运行记录/调试观测；回调异常不影响事务结果） */
export interface TransactionEvent {
  type: 'begin' | 'commit' | 'rollback'
  turnId: string
  at: string
}

export type TransactionEventSink = (event: TransactionEvent) => void

/**
 * 事务可操作的会话形状：只要求这几个字段，V4 任何 session 实现都能结构化满足。
 * 未列出的字段（runId / caseInstanceId / 分支选择等）视为「回合内不可变」，
 * 事务既不快照也不回滚它们，由 pipeline 自己保证。
 */
export interface TurnTransactionSession {
  /** 权威游戏状态（由确定性引擎修改） */
  state: GameState
  /** 纯净交互流水（玩家原文 -> AI 纯正文） */
  transcript: TranscriptEntry[]
  /** 当前回合 checkpoint 指针 */
  checkpoint: CheckpointPointer | null
  /** 当前回合 ID（全局唯一定位键） */
  turnId: string
  /** 本回合已发生的 LLM 调用计数（预算/审计用，回滚必须回到操作前） */
  callCount: number

  /**
   * 以下是**不可序列化**字段：不进快照、回滚不覆盖（保持原引用）。
   * 规范见 TRANSACTION_NON_SERIALIZABLE_FIELDS。
   */
  abortController?: AbortController | null
  /** 流式正文回调 */
  onToken?: ((delta: string) => void) | null
  /** 事务/阶段事件回调 */
  emit?: TransactionEventSink | null
  /** 可注入时钟（测试/回放确定性） */
  now?: (() => number) | null
  /** 诊断日志回调 */
  logger?: ((line: string) => void) | null
}

/** 快照白名单字段（顺序即 TurnSnapshot 的键顺序） */
export const TRANSACTION_SNAPSHOT_FIELDS = [
  'state',
  'transcript',
  'checkpoint',
  'turnId',
  'callCount',
] as const

export type TransactionSnapshotField = (typeof TRANSACTION_SNAPSHOT_FIELDS)[number]

/**
 * 明确声明不可序列化、不参与快照/回滚的会话字段。
 * 这些字段可能是函数或宿主句柄（AbortController），深拷贝会失败或失去语义，
 * 因此事务对它们只做「不动」处理：回滚后引用保持不变，调用方可继续 abort / 收流。
 */
export const TRANSACTION_NON_SERIALIZABLE_FIELDS = [
  'abortController',
  'onToken',
  'emit',
  'now',
  'logger',
] as const

export type TransactionNonSerializableField = (typeof TRANSACTION_NON_SERIALIZABLE_FIELDS)[number]

export type TransactionStatus = 'active' | 'committed' | 'rolled_back'

export type TransactionErrorCode =
  /** 快照字段里出现函数/宿主句柄等不可克隆内容 */
  | 'not_serializable'
  /** 事务已提交后再回滚、或重复提交 */
  | 'already_settled'
  /** 同一 session 上已有未结束的事务（禁止嵌套） */
  | 'session_busy'
  /** turnId 为空：事务无法定位回滚边界 */
  | 'invalid_turn_id'
  /** fn 自己已提交事务、随后抛错，无法再回滚 */
  | 'post_commit_failure'

/** 事务层唯一错误类型：code 供上层决定是否重试/提示，message 给人看 */
export class TransactionError extends Error {
  readonly code: TransactionErrorCode

  constructor(code: TransactionErrorCode, message: string, options?: { cause?: unknown }) {
    super(message)
    this.name = 'TransactionError'
    this.code = code
    if (options && options.cause !== undefined) this.cause = options.cause
  }
}

/** 回合开始前的完整基线（深拷贝，事务私有） */
export interface TurnSnapshot {
  state: GameState
  transcript: TranscriptEntry[]
  checkpoint: CheckpointPointer | null
  turnId: string
  callCount: number
}

export interface CommitResult {
  turnId: string
  committedAt: string
  status: 'committed'
  /** 本回合操作前的快照（每次访问都是副本，调用方改不脏事务基线） */
  before: TurnSnapshot
}

export interface RollbackResult<S extends TurnTransactionSession = TurnTransactionSession> {
  /** 原地恢复后的同一个 session 对象（不是新对象，调用方无需替换引用） */
  session: S
  turnId: string
  restoredAt: string
  status: 'rolled_back'
  /** 自检：恢复后的 state/transcript/checkpoint/turnId/callCount 与基线深相等 */
  verified: boolean
}

/** 正在事务中的 session（同一 session 禁止嵌套事务） */
const ACTIVE_SESSIONS = new WeakSet<object>()

/**
 * 深拷贝一个快照值。
 * 只用 structuredClone（保留 undefined/Date 等语义）；不可克隆内容转成带字段名的 TransactionError。
 */
export function cloneSnapshotValue<T>(value: T, field: string): T {
  try {
    if (typeof structuredClone === 'function') return structuredClone(value)
    // 极老宿主兜底：JSON 往返。注意此分支无法识别函数（会被静默丢弃），
    // 现代浏览器/Node 18+ 一律走 structuredClone。
    return JSON.parse(JSON.stringify(value)) as T
  } catch (error) {
    throw new TransactionError(
      'not_serializable',
      `事务快照字段「${field}」无法深拷贝（可能包含函数/宿主句柄）：${messageOf(error)}`,
      { cause: error },
    )
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/** 克隆会话当前的可回滚字段（白名单），不可序列化字段一律不碰 */
export function snapshotSession(session: TurnTransactionSession): TurnSnapshot {
  return {
    state: cloneSnapshotValue(session.state, 'state'),
    transcript: cloneSnapshotValue(session.transcript, 'transcript'),
    checkpoint: session.checkpoint == null ? null : cloneSnapshotValue(session.checkpoint, 'checkpoint'),
    turnId: session.turnId,
    callCount: session.callCount,
  }
}

/**
 * 把会话原地恢复成给定快照。
 * 写回的每一个值都是**新克隆**：入参 snapshot 不会被会话后续修改污染。
 */
export function restoreSession(session: TurnTransactionSession, snapshot: TurnSnapshot): void {
  session.state = cloneSnapshotValue(snapshot.state, 'state')
  session.transcript = cloneSnapshotValue(snapshot.transcript, 'transcript')
  session.checkpoint = snapshot.checkpoint == null ? null : cloneSnapshotValue(snapshot.checkpoint, 'checkpoint')
  session.turnId = snapshot.turnId
  session.callCount = snapshot.callCount
}

/**
 * 一次回合的事务句柄。
 * 通过 beginTransaction() 创建；commit()/rollback() 只允许各走一次方向（回滚可重复调用，保持幂等）。
 */
export class TurnTransaction<S extends TurnTransactionSession = TurnTransactionSession> {
  readonly turnId: string
  readonly startedAt: string

  private readonly session: S
  private readonly baseline: TurnSnapshot
  private settled: TransactionStatus = 'active'

  private constructor(session: S, turnId: string) {
    this.session = session
    this.turnId = turnId
    this.startedAt = new Date().toISOString()
    this.baseline = snapshotSession(session)
  }

  /** @internal 仅由 beginTransaction 调用（需要登记「session 正在事务中」的互斥标记） */
  static start<S extends TurnTransactionSession>(session: S, turnId: string): TurnTransaction<S> {
    if (!turnId.trim()) {
      throw new TransactionError('invalid_turn_id', '事务必须带非空 turnId')
    }
    if (ACTIVE_SESSIONS.has(session)) {
      throw new TransactionError('session_busy', `session 上已有未结束的事务，禁止嵌套（turnId=${turnId}）`)
    }
    const tx = new TurnTransaction(session, turnId)
    ACTIVE_SESSIONS.add(session)
    tx.emitEvent('begin')
    return tx
  }

  get status(): TransactionStatus {
    return this.settled
  }

  get sessionRef(): S {
    return this.session
  }

  /** 操作前快照（每次访问都返回深拷贝，调用方无法污染回滚基线） */
  get snapshot(): TurnSnapshot {
    return cloneSnapshotValue(this.baseline, 'snapshot')
  }

  /** 提交：标记本回合成功，之后不再允许回滚 */
  commit(): CommitResult {
    if (this.settled === 'committed') {
      throw new TransactionError('already_settled', `事务 ${this.turnId} 已提交，不可重复提交`)
    }
    if (this.settled === 'rolled_back') {
      throw new TransactionError('already_settled', `事务 ${this.turnId} 已回滚，不可再提交`)
    }
    this.settled = 'committed'
    ACTIVE_SESSIONS.delete(this.session)
    this.emitEvent('commit')
    return {
      turnId: this.turnId,
      committedAt: new Date().toISOString(),
      status: 'committed',
      before: this.snapshot,
    }
  }

  /**
   * 回滚：原地恢复会话到操作前。
   * - 幂等：重复调用每次都从私有基线重新克隆写回，结果一致；
   * - 已提交事务不可回滚（抛 already_settled）；
   * - 不可序列化字段（AbortController/回调）保持原引用不动。
   */
  rollback(): RollbackResult<S> {
    if (this.settled === 'committed') {
      throw new TransactionError('already_settled', `事务 ${this.turnId} 已提交，不能回滚`)
    }
    restoreSession(this.session, this.baseline)
    this.settled = 'rolled_back'
    ACTIVE_SESSIONS.delete(this.session)
    const verified =
      sameJson(this.session.state, this.baseline.state) &&
      sameJson(this.session.transcript, this.baseline.transcript) &&
      sameJson(this.session.checkpoint, this.baseline.checkpoint) &&
      this.session.turnId === this.baseline.turnId &&
      this.session.callCount === this.baseline.callCount
    this.emitEvent('rollback')
    return {
      session: this.session,
      turnId: this.turnId,
      restoredAt: new Date().toISOString(),
      status: 'rolled_back',
      verified,
    }
  }

  private emitEvent(type: TransactionEvent['type']): void {
    const sink = this.session.emit
    if (!sink) return
    try {
      sink({ type, turnId: this.turnId, at: new Date().toISOString() })
    } catch {
      // 观测回调不允许影响事务结果
    }
  }
}

/** 开始一个回合事务（快照 + 互斥登记） */
export function beginTransaction<S extends TurnTransactionSession>(
  session: S,
  turnId: string,
): TurnTransaction<S> {
  return TurnTransaction.start(session, turnId)
}

/** 提交事务（自由函数形式，便于 pipeline 读起来像自然语言） */
export function commit(tx: TurnTransaction): CommitResult {
  return tx.commit()
}

/** 回滚事务（自由函数形式） */
export function rollback<S extends TurnTransactionSession>(tx: TurnTransaction<S>): RollbackResult<S> {
  return tx.rollback()
}

/**
 * 事务包裹执行：成功提交，失败回滚后**原样抛出**（保留原始错误类型，方便上层分类提示）。
 * 支持同步/异步 fn；fn 内可继续 await 多次 LLM 调用，回滚仍是整回合粒度。
 * 约定：fn 自己提交则不再重复提交；fn 自己回滚后正常返回视为成功（状态已复原，由调用方决定语义）。
 */
export async function runInTransaction<T, S extends TurnTransactionSession = TurnTransactionSession>(
  session: S,
  turnId: string,
  fn: (session: S, tx: TurnTransaction<S>) => Promise<T> | T,
): Promise<T> {
  const tx = beginTransaction(session, turnId)
  try {
    const result = await fn(session, tx)
    // fn 自己已提交（例如先落 checkpoint 再返回）时不再重复提交
    if (tx.status === 'active') commit(tx)
    return result
  } catch (error) {
    if (tx.status === 'committed') {
      throw new TransactionError(
        'post_commit_failure',
        `事务 ${turnId} 已提交后抛错，无法回滚：${messageOf(error)}`,
        { cause: error },
      )
    }
    rollback(tx)
    throw error
  } finally {
    // 兜底：任何路径都不把 session 永久锁在「事务中」
    ACTIVE_SESSIONS.delete(session)
  }
}
