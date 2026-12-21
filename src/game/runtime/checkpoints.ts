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

import type { CaseBlueprint } from '../domain/blueprint'
import {
  type Branch,
  type BranchStatus,
  type CaseInstance,
  type CaseRef,
  isBranchStatus,
  type PendingReboundSnapshot,
  type RunManifest,
  toBranchRef,
  toCaseRef,
  type TurnCheckpoint,
} from '../domain/checkpoint'
import type { GameState } from '../domain/state'
import type { TranscriptEntry } from '../domain/transcript'
import {
  cloneCheckpoint,
  defaultStorage,
  deserializeRecord,
  normalizeStateForCase,
  serializeRecord,
} from './case-store/serialize'
import {
  type BranchSummary,
  CASE_SCHEMA_VERSION,
  CASE_STORAGE_KEY,
  type CaseExport,
  type CaseHandle,
  type CaseRecord,
  type CaseStats,
  type CaseStoreOptions,
  type CreateCaseOptions,
  type ForkBranchOptions,
  type ImportCaseOptions,
  type JournalViewEntry,
  type LoadReport,
  type StorageLike,
  type StoredCase,
  type StoredDatabase,
  StoreError,
} from './case-store/types'
import {
  isRecord,
  makeId,
  messageOf,
  NARRATIVE_STEP_TYPES,
  salvageStoredCase,
  stateKey,
  validateBlueprint,
  validateCheckpointCore,
  validateStoredCase,
  validateTranscriptEntry,
} from './case-store/validate'

export { CASE_STORAGE_KEY, CASE_SCHEMA_VERSION, StoreError } from './case-store/types'
export type {
  StorageLike,
  StoredCheckpoint,
  StoredBranch,
  StoredCase,
  StoredDatabase,
  CaseExport,
  CaseHandle,
  CreateCaseOptions,
  ForkBranchOptions,
  ImportCaseOptions,
  CaseStoreOptions,
  LoadReport,
  JournalViewEntry,
  BranchSummary,
  CaseStats,
  StoreErrorCode,
} from './case-store/types'
export { validateStoredCase } from './case-store/validate'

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

/** 作为副本导入：新的 caseInstanceId，分支 manifest 跟着改；正文、状态、分支结构原样保留。 */
function asImportedCopy(stored: StoredCase): StoredCase {
  const caseInstanceId = makeId('case')
  return {
    ...stored,
    caseInstanceId,
    caseName: stored.caseName + '（副本）',
    branches: stored.branches.map((branch) => ({
      ...branch,
      manifest: { ...branch.manifest, caseInstanceId },
    })),
  }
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
  /** 本窗口只读的原因（存档已在另一个窗口打开等）；非空时一律不写。 */
  private readOnly: string | null = null
  private readonly storageListeners = new Set<(error: string | null) => void>()
  /** 异步落盘的序号：只有最后一次写入成功才清掉「未保存」 */
  private persistSeq = 0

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

  /** 本窗口只读的原因；null = 可写。 */
  get readOnlyReason(): string | null {
    return this.readOnly
  }

  /**
   * 设为只读（存档已在另一个窗口打开 / 连不上本地存档服务）：之后不再落盘，
   * 建案、导入、改名、删除直接报错，免得玩家以为改动生效了。
   */
  setReadOnly(reason: string | null): void {
    this.readOnly = reason && reason.trim() ? reason : null
  }

  /**
   * 订阅「未保存」状态变化。异步写盘（文件 / IndexedDB）的失败发生在回合结束之后，
   * 调用方当时读 lastStorageError 是读不到的，必须靠订阅才能显示出来。
   */
  onStorageErrorChange(listener: (error: string | null) => void): () => void {
    this.storageListeners.add(listener)
    return () => {
      this.storageListeners.delete(listener)
    }
  }

  /** 「重试保存」：把当前内存库完整再写一次（文件后端只重写有变化的文件）。 */
  retryPersist(): boolean {
    return this.persist()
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

  /**
   * 从文件 / IndexedDB 快照重建内存库。
   * 整案坏了才跳过；只坏了几条分支时隔离那几条、其余照常加载（见 salvageStoredCase）。
   */
  hydrateDatabase(database: StoredDatabase): number {
    const records = new Map<string, CaseRecord>()
    const warnings: string[] = []
    let skipped = 0
    for (const [index, raw] of database.cases.entries()) {
      try {
        const record = this.rebuildStoredCase(raw, '案件 #' + index, warnings)
        if (!record) {
          skipped++
          continue
        }
        if (records.has(record.instance.caseInstanceId)) continue
        records.set(record.instance.caseInstanceId, record)
      } catch (error) {
        skipped++
        warnings.push('案件 #' + index + ' 重建失败：' + messageOf(error))
      }
    }
    if (warnings.length > 0) console.warn('[cases] 读档告警：' + warnings.join(' / '))
    this.records = records
    this.report = {
      storageKey: this.key,
      loaded: records.size,
      skipped,
      warnings,
      hasUnreadableStorage: false,
    }
    return records.size
  }

  /** 校验 + 重建一个落盘案件；整案无法挽救时返回 null（告警写进 warnings）。 */
  private rebuildStoredCase(raw: unknown, label: string, warnings: string[]): CaseRecord | null {
    const checked = validateStoredCase(raw)
    if (checked.ok) return deserializeRecord(checked.value)
    const salvaged = salvageStoredCase(raw)
    if (!salvaged) {
      warnings.push(label + ' 损坏，已跳过：' + checked.errors.slice(0, 3).join('；'))
      return null
    }
    const name = salvaged.value.caseName
    if (salvaged.dropped.length > 0) {
      warnings.push(
        '案件「' + name + '」有 ' + salvaged.dropped.length + ' 条分支读不出来，已暂时隔离，其余分支照常可玩（用本地文件存档时，原分支文件仍留在 saves/cases 里）：'
          + checked.errors.slice(0, 2).join('；'),
      )
    }
    for (const note of salvaged.repaired) warnings.push('案件「' + name + '」' + note)
    return deserializeRecord(salvaged.value)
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

  /**
   * 记下 / 清除「主张已确认、回弹待写」这一中间态（随分支落盘）。
   * 以前只写浏览器本地存储：换 origin 或清站点数据就等于零代价撤回一次错误指认。
   */
  setBranchPendingRebound(handle: CaseHandle, branchId: string, value: PendingReboundSnapshot | null): Branch {
    const record = this.resolve(handle)
    const branch = this.branchOf(record, branchId)
    if (value) {
      if (value.verdict !== 'win' && value.verdict !== 'lose') {
        throw new StoreError('invalid_payload', 'pendingRebound.verdict 非法：' + String(value.verdict))
      }
      if (typeof value.rawText !== 'string' || typeof value.reason !== 'string') {
        throw new StoreError('invalid_payload', 'pendingRebound 缺少 rawText / reason')
      }
      branch.pendingRebound = {
        rawText: value.rawText,
        targetText: String(value.targetText ?? ''),
        conclusionText: String(value.conclusionText ?? ''),
        citedEvidenceIds: [...(value.citedEvidenceIds ?? [])].map(String),
        unmappedQuotes: [...(value.unmappedQuotes ?? [])].map(String),
        verdict: value.verdict,
        ...(value.loseReasonType ? { loseReasonType: value.loseReasonType } : {}),
        reason: value.reason,
        missingEvidenceIds: [...(value.missingEvidenceIds ?? [])].map(String),
        anchorTurnId: value.anchorTurnId ?? null,
        savedAt: Number.isFinite(value.savedAt) ? Number(value.savedAt) : Date.now(),
      }
    } else {
      delete branch.pendingRebound
    }
    this.persist()
    return branch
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
    this.assertWritable()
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
    this.assertWritable()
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
   * 删除**一条**分支。
   *
   * 分支之间是独立的：每条分支都有自己的存档文件，「从某处再分一条」只是当时的出处，
   * 不是依赖关系。所以删掉父分支不会连带删掉子分支——子分支只是不再挂在谁下面
   * （parentBranchId 置空），内容、快照、运行记录全都不动。
   *
   * 至少保留一个分支（删最后一个 = 删案件，走 deleteCase）；
   * 删的正好是当前分支时，回退到任意剩余分支。
   */
  deleteBranch(handle: CaseHandle, branchId: string): CaseInstance {
    this.assertWritable()
    const record = this.resolve(handle)
    const instance = record.instance
    const all = Object.values(instance.branches)
    if (all.length <= 1) {
      throw new StoreError('invalid_payload', '最后一个分支不能删除')
    }
    const branch = this.branchOf(record, branchId)
    // 子分支脱离父分支，成为独立分支；不跟着一起删。
    for (const child of all) {
      if (child.parentBranchId === branchId) child.parentBranchId = null
    }
    if (instance.activeBranchId === branchId) {
      // 删的是当前分支：优先回到父分支，父分支已不存在时取任意剩余分支
      const preferred = branch.parentBranchId ? instance.branches[branch.parentBranchId] ?? null : null
      const fallback = preferred ?? all.find((item) => item.branchId !== branchId) ?? null
      if (!fallback) throw new StoreError('invalid_payload', '没有可回退的分支')
      instance.activeBranchId = fallback.branchId
    }
    delete instance.branches[branchId]
    delete record.branchSeqs[branchId]
    delete record.titles[branchId]
    this.compactRecord(record)
    this.persist()
    return instance
  }

  /** 删除整个案件（含全部分支、文本与状态记录）；不可撤销。 */
  deleteCase(caseInstanceId: string): void {
    if (!this.records.has(caseInstanceId)) throw new StoreError('case_not_found', '案件不存在或已删除')
    this.assertWritable()
    this.records.delete(caseInstanceId)
    this.persist()
  }

  /** 重命名分支；只改这一条（分支独立，不再连带改子分支标题）。 */
  /** 改案件显示名（只改案件标题与目录名，蓝图里的原始案名保持不可变）。 */
  renameCase(handle: CaseHandle, caseName: string): CaseInstance {
    const record = this.resolve(handle)
    const name = String(caseName ?? '').trim()
    if (!name) throw new StoreError('invalid_payload', '案件名不能为空')
    this.assertWritable()
    record.instance.caseName = name
    this.persist()
    return record.instance
  }

  renameBranch(handle: CaseHandle, branchId: string, title: string): CaseInstance {
    this.assertWritable()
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
    record.titles[branchId] = next
    void oldTitle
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
    const stored = options.asCopy ? asImportedCopy(checked.value) : checked.value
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
        const record = this.rebuildStoredCase(rawCase, `案件 #${index}`, report.warnings)
        if (!record) {
          report.skipped++
          return
        }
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
    if (this.readOnly) throw new StoreError('storage_blocked', this.readOnly)
    if (!this.willBlockWrite()) return
    throw new StoreError(
      'storage_blocked',
      `本地 ${this.key} 已有无法解析的案件数据，拒绝用空内存覆盖；请先导出/清理后重试`,
    )
  }

  private setStorageError(value: string | null): void {
    if (this.storageError === value) return
    this.storageError = value
    for (const listener of [...this.storageListeners]) {
      try {
        listener(value)
      } catch {
        // 订阅方出错不影响落盘
      }
    }
  }

  private persist(): boolean {
    // 只读窗口：内存照常变化（可以浏览），但绝不写盘，避免覆盖另一个窗口的进度
    if (this.readOnly) return false
    if (this.persistHook) {
      try {
        const database = this.exportDatabase()
        this.persistBlocked = false
        // 异步写：「未保存」要等写完才知道。失败保留到下一次写成功为止（以前在这里同步清空，
        // 写失败又被吞掉，HUD 永远看不到）。只有最后一次写入成功才算存上。
        const seq = ++this.persistSeq
        void this.persistHook(database).then(
          () => {
            if (seq === this.persistSeq) this.setStorageError(null)
          },
          (error: unknown) => {
            this.setStorageError('自动保存失败：' + messageOf(error))
            console.warn('[cases] 存档写入失败：' + messageOf(error))
          },
        )
        return true
      } catch (error) {
        this.setStorageError('准备存档数据失败：' + messageOf(error))
        return false
      }
    }
    const storage = this.storage
    if (!storage) {
      this.setStorageError('当前环境没有可用的本地存储，案件不会自动保存')
      return false
    }
    if (this.willBlockWrite()) {
      this.persistBlocked = true
      this.setStorageError('本地已有无法解析的案件数据，已拒绝覆盖；请先导出或清理后重试')
      console.error('[cases] 内存案件为空但本地已有数据，拒绝覆盖')
      return false
    }
    try {
      storage.setItem(this.key, JSON.stringify(this.exportDatabase()))
      this.persistBlocked = false
      this.setStorageError(null)
      return true
    } catch (error) {
      // 配额/隐私模式失败：不阻塞游戏，但要让 UI 能看到「未保存」
      this.persistBlocked = false
      this.setStorageError('写入本地存储失败：' + messageOf(error))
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
