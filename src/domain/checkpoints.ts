import type { CaseTruth, GameState } from '../engine/types'
import type { NarrativeMemory } from './context-builder'

export type CheckpointKind =
  | 'scene'
  | 'truth'
  | 'opening'
  | 'turn_before'
  | 'turn_after'
  | 'fork'
  | 'reasoning'
  | 'accuse'

export interface SnapshotMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>
}

export interface SnapshotCall {
  stage: string
  model?: string
  promptId?: string
  startedAt?: number
  durationMs?: number
  toolNames?: string[]
}

export interface JournalEntry {
  seq: number
  ts: number
  caseInstanceId: string
  branchId: string
  runId: string
  turnNumber: number
  turnId?: string
  kind: 'opening' | 'turn' | 'reasoning' | 'accuse'
  /** 玩家完整输入 */
  player: string
  /** AI 完整正文 */
  body: string
}

export interface StateJournalEntry {
  seq: number
  ts: number
  hash: string
  state: GameState
}

export interface Checkpoint {
  checkpointId: string
  caseInstanceId: string
  branchId: string
  runId: string
  kind: CheckpointKind
  turnNumber: number
  createdAt: number
  state: GameState
  messages: SnapshotMessage[]
  narrativeMemory: NarrativeMemory | null
  calls: SnapshotCall[]
  /** 指向案件 RunJournal 的文本序号;持久化时 messages 由它重建 */
  journalSeq?: number
  /** 指向案件状态日志;持久化时 state 由它重建 */
  stateSeq?: number
}

export interface RunManifestSnapshot {
  runId: string
  engineVersion?: string
  provider?: string
  model?: string
  promptHashes?: Record<string, string>
  schemaHashes?: Record<string, string>
  pipelineTopologyHash?: string
  rulesetHash?: string
  caseTruthHash?: string
  createdAt: number
}

export interface RunRecord {
  runId: string
  manifest: RunManifestSnapshot | null
  checkpoints: Checkpoint[]
}

export interface BranchRecord {
  branchId: string
  parentBranchId: string | null
  /** 从哪个检查点分出;根分支为空 */
  forkCheckpointId: string | null
  /** fork 时父分支 journalSeq;用于按分支区间重建,避免父分支 fork 后回合串入 */
  forkSeq?: number
  title: string
  runs: RunRecord[]
}

export interface CaseInstanceRecord {
  caseInstanceId: string
  caseName: string
  caseTruth: CaseTruth
  branches: BranchRecord[]
  /** 唯一文本真源:玩家输入 + AI 正文,追加式;messages 从它重建 */
  journal?: JournalEntry[]
  /** 唯一状态真源:相同状态只存一份,checkpoint 用 stateSeq 引用 */
  stateJournal?: StateJournalEntry[]
  createdAt: number
}

export interface CaseExport {
  schemaVersion: 1
  exportedAt: string
  case: CaseInstanceRecord
}

function id(prefix: string): string {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

export function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState
}

export function createCheckpoint(input: {
  caseInstanceId: string
  branchId: string
  runId: string
  kind: CheckpointKind
  turnNumber: number
  state: GameState
  messages?: SnapshotMessage[]
  narrativeMemory?: NarrativeMemory | null
  calls?: SnapshotCall[]
  journalSeq?: number
  stateSeq?: number
}): Checkpoint {
  return {
    checkpointId: id('cp'),
    caseInstanceId: input.caseInstanceId,
    branchId: input.branchId,
    runId: input.runId,
    kind: input.kind,
    turnNumber: input.turnNumber,
    createdAt: Date.now(),
    state: cloneState(input.state),
    messages: (input.messages ?? []).map((m) => ({
      role: m.role,
      content: m.content,
      toolCalls: m.toolCalls?.map((t) => ({ name: t.name, args: JSON.parse(JSON.stringify(t.args)) as Record<string, unknown> })),
    })),
    narrativeMemory: input.narrativeMemory ? JSON.parse(JSON.stringify(input.narrativeMemory)) : null,
    calls: (input.calls ?? []).map((c) => ({ ...c, toolNames: c.toolNames ? [...c.toolNames] : undefined })),
    ...(input.journalSeq != null ? { journalSeq: input.journalSeq } : {}),
    ...(input.stateSeq != null ? { stateSeq: input.stateSeq } : {}),
  }
}

function dialoguePairs(messages: SnapshotMessage[]): Array<{ player: string; body: string }> {
  const pairs: Array<{ player: string; body: string }> = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'user') continue
    const player = String(messages[i].content ?? '')
    let body = ''
    for (let j = i + 1; j < messages.length; j++) {
      if (messages[j].role === 'user') break
      if (messages[j].role === 'assistant') { body = String(messages[j].content ?? ''); break }
    }
    if (player || body) pairs.push({ player, body })
  }
  return pairs
}

function narrativePairs(messages: SnapshotMessage[]): Array<{ player: string; body: string }> {
  return dialoguePairs(messages).filter((pair) => pair.body.trim().length > 0 || /^【(行动|推理|最终指控)】/.test(pair.player))
}



function branchPath(record: CaseInstanceRecord, branchId: string): BranchRecord[] {
  const path: BranchRecord[] = []
  let current = record.branches.find((b) => b.branchId === branchId)
  const seen = new Set<string>()
  while (current) {
    if (seen.has(current.branchId)) break
    seen.add(current.branchId)
    path.unshift(current)
    current = current.parentBranchId ? record.branches.find((b) => b.branchId === current!.parentBranchId) : undefined
  }
  return path
}

function messagesFromJournal(record: CaseInstanceRecord, checkpoint: Checkpoint): SnapshotMessage[] {
  if (checkpoint.journalSeq == null || !record.journal?.length) return checkpoint.messages
  const path = branchPath(record, checkpoint.branchId)
  if (!path.length) return checkpoint.messages
  const entries: JournalEntry[] = []
  for (let i = 0; i < path.length; i++) {
    const branch = path[i]
    const isCurrent = branch.branchId === checkpoint.branchId
    const child = path[i + 1]
    const bound = isCurrent ? checkpoint.journalSeq : (child?.forkSeq ?? checkpoint.journalSeq)
    entries.push(...record.journal.filter((entry) => entry.branchId === branch.branchId && entry.seq <= bound))
  }
  if (!entries.length) return checkpoint.messages
  const sorted = entries.sort((a, b) => a.seq - b.seq)
  return sorted.flatMap((entry) => {
    const out: SnapshotMessage[] = [{ role: 'user' as const, content: entry.player }]
    if (entry.body.trim()) out.push({ role: 'assistant' as const, content: entry.body })
    return out
  })
}


/**
 * 纯内存的 CaseInstance 树。后续可替换为 localStorage/IndexedDB 存储。
 * 这里只负责引用关系和快照，不依赖 React，也不依赖引擎运行时。
 */
export class CheckpointStore {
  private cases = new Map<string, CaseInstanceRecord>()

  private static readonly STORAGE_KEY = 'mystery-checkpoint-cases-v1'

  constructor() {
    this.loadFromStorage()
  }

  private loadFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return
      const raw = localStorage.getItem(CheckpointStore.STORAGE_KEY)
      if (!raw) return
      const items = JSON.parse(raw) as unknown
      if (!Array.isArray(items)) return
      let skipped = 0
      for (const item of items) {
        try {
          if (!item || typeof item !== 'object') { skipped++; continue }
          const record = item as CaseInstanceRecord
          if (typeof record.caseInstanceId !== 'string' || !Array.isArray(record.branches)) { skipped++; continue }
          const validBranches = record.branches.every((b) => b && typeof b.branchId === 'string' && Array.isArray(b.runs) && b.runs.every((r) => r && typeof r.runId === 'string' && Array.isArray(r.checkpoints)))
          if (!validBranches) { skipped++; continue }
          record.journal = Array.isArray(record.journal) ? record.journal : []
          record.stateJournal = Array.isArray(record.stateJournal) ? record.stateJournal : []
          if (!record.journal.length) this.migrateJournal(record)
          if (!record.stateJournal.length) this.migrateStateJournal(record)
          for (const branch of record.branches) {
            for (const run of branch.runs) {
              for (const checkpoint of run.checkpoints) {
                if (checkpoint.journalSeq != null) checkpoint.messages = messagesFromJournal(record, checkpoint)
                if (checkpoint.stateSeq != null) {
                  const savedState = record.stateJournal?.find((entry) => entry.seq === checkpoint.stateSeq)
                  if (savedState) checkpoint.state = cloneState(savedState.state)
                }
              }
            }
          }
          this.cases.set(record.caseInstanceId, record)
        } catch (error) {
          skipped++
          console.warn('[checkpoints] 跳过损坏案件', error)
        }
      }
      if (skipped) console.warn('[checkpoints] 已跳过 ' + skipped + ' 条损坏案件')
    } catch {
      // 整段 JSON 损坏:保留其它可用存储,不覆盖
    }
  }

  /** 旧版本快照没有 journal:按每个 checkpoint 自己的回合号/kind 迁移一次 */
  private migrateJournal(record: CaseInstanceRecord): void {
    const journal: JournalEntry[] = []
    for (const branch of record.branches) {
      for (const run of branch.runs) {
        let previousPairs = 0
        for (const checkpoint of run.checkpoints) {
          const pairs = narrativePairs(checkpoint.messages)
          if (checkpoint.kind === 'fork') {
            checkpoint.journalSeq = journal.length || undefined
            branch.forkSeq = checkpoint.journalSeq
          }
          if (checkpoint.kind === 'opening' || checkpoint.kind === 'turn_after' || checkpoint.kind === 'reasoning' || checkpoint.kind === 'accuse') {
            const kind: JournalEntry['kind'] = checkpoint.kind === 'opening' ? 'opening' : checkpoint.kind === 'reasoning' ? 'reasoning' : checkpoint.kind === 'accuse' ? 'accuse' : 'turn'
            for (const pair of pairs.slice(previousPairs)) {
              journal.push({
                seq: journal.length + 1,
                ts: checkpoint.createdAt ?? Date.now(),
                caseInstanceId: record.caseInstanceId,
                branchId: branch.branchId,
                runId: run.runId,
                turnNumber: checkpoint.turnNumber,
                kind,
                player: pair.player,
                body: pair.body,
              })
            }
            checkpoint.journalSeq = journal.length || undefined
          }
          previousPairs = pairs.length
        }
      }
    }
    record.journal = journal
  }

  private persist(): void {
    try {
      if (typeof localStorage === 'undefined') return
      const existing = localStorage.getItem(CheckpointStore.STORAGE_KEY)
      // 防御:加载失败导致内存为空时,绝不把空数组写回覆盖已有档案
      if (this.cases.size === 0 && existing && existing !== '[]') {
        console.error('[checkpoints] 内存案件为空但本地已有数据,拒绝覆盖')
        return
      }
      const serialized = [...this.cases.values()].map((record) => ({
        ...record,
        branches: record.branches.map((branch) => ({
          ...branch,
          runs: branch.runs.map((run) => ({
            ...run,
            checkpoints: run.checkpoints.map((checkpoint) => ({
              ...checkpoint,
              ...(checkpoint.journalSeq != null ? { messages: [] } : {}),
              ...(checkpoint.stateSeq != null ? { state: undefined } : {}),
            })),
          })),
        })),
      }))
      localStorage.setItem(CheckpointStore.STORAGE_KEY, JSON.stringify(serialized))
    } catch {
      // 快照体积超限/隐私模式失败时不阻塞游戏
    }
  }

  createCase(input: { caseName: string; caseTruth: CaseTruth; runId?: string }): CaseInstanceRecord {
    const caseInstanceId = id('case')
    const runId = input.runId ?? id('run')
    const branch: BranchRecord = {
      branchId: id('branch'),
      parentBranchId: null,
      forkCheckpointId: null,
      title: '原始分支',
      runs: [{ runId, manifest: null, checkpoints: [] }],
    }
    const record: CaseInstanceRecord = {
      caseInstanceId,
      caseName: input.caseName,
      caseTruth: JSON.parse(JSON.stringify(input.caseTruth)) as CaseTruth,
      branches: [branch],
      journal: [],
      stateJournal: [],
      createdAt: Date.now(),
    }
    this.cases.set(caseInstanceId, record)
    this.persist()
    return record
  }

  /** 确保已有分支下存在 RunRecord(切场景会换 runId,不能只换 session.runId) */
  ensureRun(caseInstanceId: string, branchId: string, runId: string): void {
    const record = this.cases.get(caseInstanceId)
    if (!record) throw new Error('案件不存在')
    const branch = record.branches.find((b) => b.branchId === branchId)
    if (!branch) throw new Error('分支不存在')
    if (!branch.runs.some((run) => run.runId === runId)) {
      branch.runs.push({ runId, manifest: null, checkpoints: [] })
      this.persist()
    }
  }

  /** 删除案件实体(仅用于建案/开场事务回滚;正常游戏不删档) */
  removeCase(caseInstanceId: string): boolean {
    const ok = this.cases.delete(caseInstanceId)
    if (ok) this.persist()
    return ok
  }

  getCase(caseInstanceId: string): CaseInstanceRecord | null {
    return this.cases.get(caseInstanceId) ?? null
  }

  listCases(): CaseInstanceRecord[] {
    return [...this.cases.values()]
  }

  /** 导出唯一真源:journal + stateJournal + 分支/Checkpoint 元数据;messages/state 不重复导出 */
  exportCase(caseInstanceId: string): CaseExport | null {
    const record = this.cases.get(caseInstanceId)
    if (!record) return null
    const cloned = JSON.parse(JSON.stringify(record)) as CaseInstanceRecord
    for (const branch of cloned.branches) {
      for (const run of branch.runs) {
        for (const checkpoint of run.checkpoints) {
          checkpoint.messages = []
          checkpoint.state = undefined as unknown as GameState
        }
      }
    }
    return { schemaVersion: 1, exportedAt: new Date().toISOString(), case: cloned }
  }

  /** 导入唯一真源:分配新 ID,保留 journal/state 序号与分支树,可直接继续分支游玩 */
  importCase(payload: CaseExport | CaseInstanceRecord): CaseInstanceRecord {
    const input = (payload as CaseExport).schemaVersion === 1 ? (payload as CaseExport).case : payload as CaseInstanceRecord
    if (!input || !Array.isArray(input.branches) || !Array.isArray(input.journal) || !Array.isArray(input.stateJournal)) {
      throw new Error('导入文件缺少 journal/stateJournal/branches')
    }
    const newCaseId = id('case')
    const branchMap = new Map<string, string>()
    const runMap = new Map<string, string>()
    const checkpointMap = new Map<string, string>()
    for (const branch of input.branches) {
      branchMap.set(branch.branchId, id('branch'))
      for (const run of branch.runs) {
        runMap.set(run.runId, id('run'))
        for (const checkpoint of run.checkpoints) checkpointMap.set(checkpoint.checkpointId, id('cp'))
      }
    }
    const journal = input.journal.map((entry) => ({
      ...entry,
      caseInstanceId: newCaseId,
      branchId: branchMap.get(entry.branchId) ?? entry.branchId,
      runId: runMap.get(entry.runId) ?? entry.runId,
    }))
    const stateJournal = input.stateJournal.map((entry) => ({ ...entry, state: cloneState(entry.state) }))
    const branches = input.branches.map((branch) => ({
      ...branch,
      branchId: branchMap.get(branch.branchId)!,
      parentBranchId: branch.parentBranchId ? branchMap.get(branch.parentBranchId) ?? null : null,
      forkCheckpointId: branch.forkCheckpointId ? checkpointMap.get(branch.forkCheckpointId) ?? null : null,
      runs: branch.runs.map((run) => ({
        ...run,
        runId: runMap.get(run.runId)!,
        manifest: run.manifest ? { ...run.manifest, runId: runMap.get(run.runId)! } : null,
        checkpoints: run.checkpoints.map((checkpoint) => {
          const state = stateJournal.find((entry) => entry.seq === checkpoint.stateSeq)?.state
          if (!state) throw new Error('导入失败:checkpoint 缺少 stateJournal')
          return {
            ...checkpoint,
            checkpointId: checkpointMap.get(checkpoint.checkpointId)!,
            caseInstanceId: newCaseId,
            branchId: branchMap.get(checkpoint.branchId)!,
            runId: runMap.get(checkpoint.runId)!,
            state: cloneState(state),
            messages: [],
          }
        }),
      })),
    }))
    const record: CaseInstanceRecord = {
      ...input,
      caseInstanceId: newCaseId,
      caseTruth: JSON.parse(JSON.stringify(input.caseTruth)) as CaseTruth,
      branches,
      journal,
      stateJournal,
      createdAt: Date.now(),
    }
    for (const branch of record.branches) {
      for (const run of branch.runs) {
        for (const checkpoint of run.checkpoints) {
          if (checkpoint.journalSeq != null) checkpoint.messages = messagesFromJournal(record, checkpoint)
        }
      }
    }
    this.cases.set(newCaseId, record)
    this.persist()
    return record
  }

  /** 唯一文本真源(只读) */
  getJournal(caseInstanceId: string): JournalEntry[] {
    return (this.cases.get(caseInstanceId)?.journal ?? []).map((entry) => ({ ...entry }))
  }

  /** 把状态快照追加到状态日志;相同状态只存一份 */
  private appendStateJournal(record: CaseInstanceRecord, state: GameState): number {
    const journal = record.stateJournal ?? (record.stateJournal = [])
    const hash = JSON.stringify(state)
    const hit = journal.find((entry) => entry.hash === hash)
    if (hit) return hit.seq
    const seq = (journal[journal.length - 1]?.seq ?? 0) + 1
    journal.push({ seq, ts: Date.now(), hash, state: cloneState(state) })
    return seq
  }

  /** 旧快照没有状态日志:按 checkpoint 顺序迁移一次 */
  private migrateStateJournal(record: CaseInstanceRecord): void {
    for (const branch of record.branches) {
      for (const run of branch.runs) {
        for (const checkpoint of run.checkpoints) {
          if (checkpoint.stateSeq == null) checkpoint.stateSeq = this.appendStateJournal(record, checkpoint.state)
        }
      }
    }
  }

  /** 把一条玩家输入/AI 正文追加到唯一文本真源;返回它对应的 seq */
  private appendJournal(record: CaseInstanceRecord, checkpoint: Checkpoint, previousPairs: number): number | undefined {
    const journal = record.journal ?? (record.journal = [])
    if (checkpoint.kind === 'scene' || checkpoint.kind === 'truth' || checkpoint.kind === 'fork') {
      return checkpoint.journalSeq ?? journal[journal.length - 1]?.seq
    }
    if (checkpoint.kind === 'turn_before' && previousPairs > 0) return journal[journal.length - 1]?.seq
    const pairs = narrativePairs(checkpoint.messages)
    const kind: JournalEntry['kind'] = checkpoint.kind === 'opening' ? 'opening' : checkpoint.kind === 'reasoning' ? 'reasoning' : checkpoint.kind === 'accuse' ? 'accuse' : 'turn'
    for (const pair of pairs.slice(Math.max(0, previousPairs))) {
      journal.push({
        seq: (journal[journal.length - 1]?.seq ?? 0) + 1,
        ts: Date.now(),
        caseInstanceId: checkpoint.caseInstanceId,
        branchId: checkpoint.branchId,
        runId: checkpoint.runId,
        turnNumber: checkpoint.turnNumber,
        kind,
        player: pair.player,
        body: pair.body,
      })
    }
    return journal[journal.length - 1]?.seq
  }

  appendCheckpoint(caseInstanceId: string, branchId: string, runId: string, checkpoint: Checkpoint): void {
    const record = this.cases.get(caseInstanceId)
    if (!record) throw new Error('案件不存在')
    if (checkpoint.caseInstanceId !== caseInstanceId) throw new Error('检查点案件不匹配')
    const branch = record.branches.find((b) => b.branchId === branchId)
    if (!branch) throw new Error('分支不存在')
    if (checkpoint.branchId !== branchId) throw new Error('检查点分支不匹配')
    if (checkpoint.runId !== runId) throw new Error('检查点 Run 不匹配')
    const run = branch.runs.find((r) => r.runId === runId)
    if (!run) throw new Error('Run 不存在')
    const previous = run.checkpoints[run.checkpoints.length - 1]
    const previousPairs = previous ? narrativePairs(previous.messages).length : 0
    checkpoint.stateSeq = this.appendStateJournal(record, checkpoint.state)
    const journalSeq = this.appendJournal(record, checkpoint, previousPairs)
    if (journalSeq != null) checkpoint.journalSeq = journalSeq
    run.checkpoints.push(checkpoint)
    this.persist()
  }

  findCheckpoint(checkpointId: string): Checkpoint | null {
    for (const record of this.cases.values()) {
      for (const branch of record.branches) {
        for (const run of branch.runs) {
          const hit = run.checkpoints.find((cp) => cp.checkpointId === checkpointId)
          if (hit) return hit
        }
      }
    }
    return null
  }

  /** 从某个检查点建立新分支;原分支/检查点完全不动 */
  forkBranch(input: {
    caseInstanceId: string
    checkpointId: string
    title?: string
    runId?: string
  }): BranchRecord {
    const record = this.cases.get(input.caseInstanceId)
    if (!record) throw new Error('案件不存在')
    const checkpoint = this.findCheckpoint(input.checkpointId)
    if (!checkpoint) throw new Error('检查点不存在')
    if (checkpoint.caseInstanceId !== input.caseInstanceId) throw new Error('检查点不属于该案件')
    const runId = input.runId ?? id('run')
    const branch: BranchRecord = {
      branchId: id('branch'),
      parentBranchId: checkpoint.branchId,
      forkCheckpointId: checkpoint.checkpointId,
      forkSeq: checkpoint.journalSeq,
      title: input.title ?? '分支',
      runs: [{ runId, manifest: null, checkpoints: [] }],
    }
    // 分支起点保存一份 fork 快照,方便版本树直接看到“从哪里分出”
    branch.runs[0].checkpoints.push(createCheckpoint({
      caseInstanceId: input.caseInstanceId,
      branchId: branch.branchId,
      runId,
      kind: 'fork',
      turnNumber: checkpoint.turnNumber,
      state: checkpoint.state,
      messages: checkpoint.messages,
      narrativeMemory: checkpoint.narrativeMemory,
      calls: [],
      journalSeq: checkpoint.journalSeq,
      stateSeq: checkpoint.stateSeq,
    }))
    record.branches.push(branch)
    this.persist()
    return branch
  }

  /** 把某个分支的某个 Run 补上 manifest(开局冻结时调用) */
  attachRunManifest(caseInstanceId: string, branchId: string, runId: string, manifest: RunManifestSnapshot): void {
    const record = this.cases.get(caseInstanceId)
    if (!record) throw new Error('案件不存在')
    const branch = record.branches.find((b) => b.branchId === branchId)
    if (!branch) throw new Error('分支不存在')
    const run = branch.runs.find((r) => r.runId === runId)
    if (!run) throw new Error('Run 不存在')
    run.manifest = { ...manifest }
    this.persist()
  }
}
