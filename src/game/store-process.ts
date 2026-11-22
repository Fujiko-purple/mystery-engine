/**
 * store 的过程面板与运行记录部分：过程条目 / 待处理卡片的类型、journal → 过程条目的重建、
 * 按 runId 的实时过程快照、journal 落盘。从 store.ts 原样拆出；类型对外仍从 ./store 导入。
 */

import { stageProgress } from './domain/stage-meta'
import { contractOf } from './engine/format-contracts'
import type { FailureOption, FormatIssue } from './engine/format-repair'
import type { JournalCall } from './governance/journal'
import type { GameJournal, GameSession, PendingVerdict, ValidationReport } from './runtime/game-controller'
import { getJournalStorageError, saveGameJournal } from './runtime/journal-store'

export interface ProcessEntry {
  id: string
  stage: string
  label: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  startedAt: number
  endedAt?: number
  durationMs?: number
  tools?: string[]
  /** 操作标签（如「换一批」「重写开场」「重新生成」）；旧记录缺省。 */
  tag?: string
  /** 标签颜色类别：换一批 / 重新生成。 */
  tagMode?: 'reroll' | 'regenerate' | 'rewrite'
  call?: JournalCall
  /** 程序侧阶段结果备注（例如「审查未通过，进入修正」），不是模型错误。 */
  note?: string
  /** 失败原因；当前进程内失败条目可重试。 */
  error?: string
  /** 重新执行产生该失败的操作；持久化恢复的旧记录没有这个函数。 */
  retry?: () => Promise<void>
  /** 条目类型：模型主调用 / 格式修复调用 / 程序校验 / 分支标记。 */
  kind?: 'call' | 'repair' | 'validation' | 'branch'
  /** 程序校验详情；只有校验条目有。 */
  validation?: ValidationReport
}

/** 格式修复失败后等待玩家选择的状态；只存在于内存，不进存档。 */
export interface PendingFormatRepair {
  /**
   * 出错的那一局（run）。修复卡只在界面正停在这一局时显示，按钮也只作用于这一局的会话对象；
   * 以前不记归属，切到别的分支后卡片跟着走，「再修复一次」会把调用记进别的分支、
   * 「重跑本回合」重跑的是别的分支。
   */
  runId: string
  stage: string
  /** 人话校验名，例如「修正蓝图结构校验」。 */
  label: string
  issues: FormatIssue[]
  /** 已经用掉的自动修复次数。 */
  attempts: number
  options: FailureOption[]
  regenerateLabel: string
  cancelLabel: string
  /** 再修复一次：会再调用一次模型，仍失败会更新本卡片。 */
  retry: () => Promise<void>
  regenerate: (() => Promise<void>) | null
  cancel: () => void
}

export interface PendingUnderstanding {
  rawText: string
  targetText: string
  conclusionText: string
  citedEvidenceIds: string[]
  unmappedQuotes: string[]
  reason: string
  missingEvidenceIds: string[]
}

/**
 * 同一毫秒内的过程排序：主调用 → 主校验 → 格式修复 → 修复后校验。
 * journal 的 calls/events 是分开存的，时间戳相同（或被时钟抹平）时不能靠拼接顺序。
 */
export function processOrderRank(entry: Pick<ProcessEntry, 'validation' | 'kind' | 'label'>): number {
  if (entry.validation) return entry.label.includes('（修复后）') ? 3 : 1
  if (entry.kind === 'repair') return 2
  return 0
}

/** 玩家刚发出、尚未写入 transcript 的行动；用于立即回显 + 取消后的就地重试。 */
/** 过程标签元信息：换一批 / 重新生成，普通调用不传。 */
export interface ProcessTagMeta {
  tag?: string
  mode?: 'reroll' | 'regenerate' | 'rewrite'
}

export interface PendingAction {
  text: string
  startedAt: number
  status: 'running' | 'stopped' | 'failed'
  /** 取消/失败原因，只用于 inline title，不弹大横幅。 */
  error?: string
  /** 重发同一句输入（取消/失败后点「重新生成」）。 */
  retry: () => Promise<void>
}

/** 过程面板标题：修复调用必须一眼看出不是主调用。 */
export function callLabelOf(call: Pick<JournalCall, 'stage' | 'kind'>): string {
  const title = contractOf(call.stage)?.title ?? call.stage
  if (call.kind === 'format-repair') return '格式修复 · ' + title
  if (call.kind === 'tool-repair') return '工具补调 · ' + title
  return stageProgress(call.stage)
}

export function understandingOf(pending: PendingVerdict | null): PendingUnderstanding | null {
  if (!pending) return null
  return {
    rawText: pending.rawText,
    targetText: pending.targetText,
    conclusionText: pending.conclusionText,
    citedEvidenceIds: [...pending.citedEvidenceIds],
    unmappedQuotes: [...pending.unmappedQuotes],
    reason: pending.reason,
    missingEvidenceIds: [...pending.missingEvidenceIds],
  }
}

export function persistJournal(session: GameSession): string | null {
  if (!session.caseInstanceId) return null
  const ok = saveGameJournal(journalOf(session), session.caseInstanceId, session.runId)
  if (!ok) return '本局运行记录未能保存（本地存储可能已满）'
  return getJournalStorageError()
}

export function processFromJournal(journal: GameJournal): ProcessEntry[] {
  const calls: ProcessEntry[] = journal.calls.map((call, index) => {
    const startedAt = Date.parse(call.startedAt)
    const started = Number.isFinite(startedAt) ? startedAt : Date.now() + index
    const error = call.ok ? undefined : call.response?.error
    return {
      id: 'journal-' + call.turnId + '-' + call.stage + '-' + index,
      stage: call.stage,
      label: callLabelOf(call),
      kind: call.kind === 'format-repair' || call.kind === 'tool-repair' ? 'repair' as const : 'call' as const,
      status: call.ok ? 'done' : (error?.includes('已取消') ? 'stopped' : 'failed'),
      startedAt: started,
      endedAt: started + (call.durationMs ?? 0),
      durationMs: call.durationMs,
      tools: call.tools,
      call,
      error,
    }
  })
  const validations: ProcessEntry[] = journal.events
    .filter((event) => event.kind === 'validation')
    .map((event, index) => {
      const raw = (event.detail ?? {}) as Record<string, unknown>
      const stage = String(raw.stage ?? '')
      const ok = raw.ok !== false
      const errors = Array.isArray(raw.errors) ? raw.errors.map(String) : []
      const warnings = Array.isArray(raw.warnings) ? raw.warnings.map(String) : []
      const detail = String(raw.detail ?? '')
      const label = event.label || '程序校验'
      return {
        id: 'journal-validation-' + event.ts + '-' + index,
        stage: 'validate:' + stage,
        label,
        kind: 'validation' as const,
        status: ok ? 'done' as const : 'failed' as const,
        startedAt: Date.parse(event.ts) || Date.now() + index,
        endedAt: Date.parse(event.ts) || Date.now() + index,
        note: ok ? (warnings.join('；') || '通过') : undefined,
        error: ok ? undefined : (errors.join('；') || label + '未通过'),
        validation: { stage, label: label.replace(/^程序校验 · /, ''), ok, errors, warnings, detail },
      }
    })
  return [...calls, ...validations].sort((a, b) =>
    a.startedAt - b.startedAt || processOrderRank(a) - processOrderRank(b),
  )
}

/**
 * 每个 run 最近一次的「实时过程条目」。
 *
 * 抽屉里的过程既包含已完成调用（journal 里有），也包含**正在进行**的那一条
 * （journal 要等调用结束才记）。换分支 / 换案件再回来时，如果只按 journal 重建，
 * 正在进行的那段就凭空消失了；这里按 runId 留一份内存快照，回来时接着显示。
 * 只在同一个页面会话里有效（刷新后由 journal 重建），条目数按 run 做上限。
 */
export const liveProcessByRun = new Map<string, ProcessEntry[]>()
const MAX_LIVE_PROCESS_RUNS = 12

export function rememberLiveProcess(runId: string, entries: ProcessEntry[]): void {
  if (!runId) return
  liveProcessByRun.delete(runId)
  liveProcessByRun.set(runId, entries)
  while (liveProcessByRun.size > MAX_LIVE_PROCESS_RUNS) {
    const oldest = liveProcessByRun.keys().next().value
    if (!oldest) break
    liveProcessByRun.delete(oldest)
  }
}

export function journalOf(session: GameSession): GameJournal {
  return {
    calls: [...session.journal.calls],
    turns: [...session.journal.turns],
    events: [...session.journal.events],
  }
}
