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
  createdAt: number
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
  }
}

function dialoguePairs(messages: SnapshotMessage[]): Array<{ player: string; body: string }> {
  const pairs: Array<{ player: string; body: string }> = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'user') continue
    const player = String(messages[i].content ?? '')
    const body = String(messages.slice(i + 1).find((m) => m.role === 'assistant')?.content ?? '')
    if (player || body) pairs.push({ player, body })
  }
  return pairs
}


function branchChain(record: CaseInstanceRecord, branchId: string): Set<string> {
  const chain = new Set<string>()
  let current = record.branches.find((b) => b.branchId === branchId)
  while (current) {
    chain.add(current.branchId)
    current = current.parentBranchId ? record.branches.find((b) => b.branchId === current!.parentBranchId) : undefined
  }
  return chain
}

function messagesFromJournal(record: CaseInstanceRecord, checkpoint: Checkpoint): SnapshotMessage[] {
  if (checkpoint.journalSeq == null || !record.journal?.length) return checkpoint.messages
  const chain = branchChain(record, checkpoint.branchId)
  const entries = record.journal
    .filter((entry) => entry.seq <= checkpoint.journalSeq! && chain.has(entry.branchId))
    .sort((a, b) => a.seq - b.seq)
  if (!entries.length) return checkpoint.messages
  return entries.flatMap((entry) => ([
    { role: 'user' as const, content: entry.player },
    { role: 'assistant' as const, content: entry.body },
  ]))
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
      const items = JSON.parse(raw) as CaseInstanceRecord[]
      for (const item of Array.isArray(items) ? items : []) {
        if (!item || typeof item !== 'object') continue
        if (typeof item.caseInstanceId !== 'string' || !Array.isArray(item.branches)) continue
        const validBranches = item.branches.every((b) => b && typeof b.branchId === 'string' && Array.isArray(b.runs))
        if (!validBranches) continue
        const record = { ...item, journal: Array.isArray(item.journal) ? item.journal : [] }
        for (const branch of record.branches) {
          for (const run of branch.runs) {
            for (const checkpoint of run.checkpoints) {
              if (checkpoint.journalSeq != null) checkpoint.messages = messagesFromJournal(record, checkpoint)
            }
          }
        }
        this.cases.set(item.caseInstanceId, record)
      }
    } catch {
      // 损坏的本地树不阻塞游戏;下一次写入会覆盖
    }
  }

  private persist(): void {
    try {
      if (typeof localStorage === 'undefined') return
      const serialized = [...this.cases.values()].map((record) => ({
        ...record,
        branches: record.branches.map((branch) => ({
          ...branch,
          runs: branch.runs.map((run) => ({
            ...run,
            checkpoints: run.checkpoints.map((checkpoint) => checkpoint.journalSeq != null ? { ...checkpoint, messages: [] } : checkpoint),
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
      createdAt: Date.now(),
    }
    this.cases.set(caseInstanceId, record)
    this.persist()
    return record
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

  /** 唯一文本真源(只读) */
  getJournal(caseInstanceId: string): JournalEntry[] {
    return this.cases.get(caseInstanceId)?.journal ?? []
  }

  /** 把一条玩家输入/AI 正文追加到唯一文本真源;返回它对应的 seq */
  private appendJournal(record: CaseInstanceRecord, checkpoint: Checkpoint): number | undefined {
    const journal = record.journal ?? (record.journal = [])
    if (checkpoint.kind === 'fork') return checkpoint.journalSeq ?? journal[journal.length - 1]?.seq
    const pairs = dialoguePairs(checkpoint.messages)
    const kind: JournalEntry['kind'] = checkpoint.kind === 'opening' ? 'opening' : checkpoint.kind === 'reasoning' ? 'reasoning' : checkpoint.kind === 'accuse' ? 'accuse' : 'turn'
    for (const pair of pairs) {
      // 同一段正文已经在父分支/当前分支出现过,不重复写
      if (journal.some((entry) => entry.player === pair.player && entry.body === pair.body)) continue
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
    const journalSeq = this.appendJournal(record, checkpoint)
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
