/**
 * NarrativeTranscript —— 完整叙事事实源(纯逻辑,不调用 LLM)。
 *
 * 契约(docs/新架构V2.md 3.3 / docs/全链路运行文档.md 2.1):
 * - 玩家选择的选项、自由输入原文、AI 完整正文永久保存;
 * - 不保存 AI 生成的选项列表、工具调用 JSON、引擎修正指令;
 * - 叙事阶段用 transcript 全量重建 messages;NarrativeMemory 只做索引,不替代正文。
 *
 * 这个模块只负责「条目 → OpenAI 消息」与「旧快照消息 → 条目」的确定性转换,
 * 方便回合提交、分支恢复、测试复用。
 */

import type { LlmMessage } from './llm'

export type TranscriptStage = 'opening' | 'turn' | 'reasoning' | 'accuse'

/** 一条完整叙事回合:玩家输入 + AI 正文(均为原文,不摘要) */
export interface TranscriptEntry {
  /** 回合身份(runId:stage:seq;旧快照重建时可为空串) */
  turnId: string
  /** 回合号(仅玩家行动回合递增;推理/指控沿用当前回合) */
  turnNumber: number
  stage: TranscriptStage
  /** 玩家输入原文(含【行动】/【推理】/【最终指控】/【开局】标签) */
  player: string
  /** AI 完整正文(不裁剪) */
  narration: string
  /** 提交时间(毫秒;旧快照重建时为 0) */
  createdAt: number
}

const LABELS: Record<TranscriptStage, string> = {
  opening: '【开局】',
  turn: '【行动】玩家:',
  reasoning: '【推理】玩家:',
  accuse: '【最终指控】玩家:',
}

/** 把玩家原文包装成 transcript 的 player 字段(标签只加一次)。 */
export function formatPlayerEntry(stage: TranscriptStage, text: string): string {
  const raw = String(text ?? '').trim()
  const label = LABELS[stage]
  return raw.startsWith(label) ? raw : label + raw
}

/** 追加一条叙事回合;返回新数组(不原地修改,便于回合回滚)。 */
export function appendTranscriptEntry(
  entries: readonly TranscriptEntry[] | undefined,
  entry: Omit<TranscriptEntry, 'createdAt'> & { createdAt?: number },
): TranscriptEntry[] {
  const list = Array.isArray(entries) ? entries.slice() : []
  list.push({
    turnId: String(entry.turnId ?? ''),
    turnNumber: Number.isFinite(entry.turnNumber) ? entry.turnNumber : 0,
    stage: entry.stage,
    player: String(entry.player ?? ''),
    narration: String(entry.narration ?? ''),
    createdAt: entry.createdAt ?? Date.now(),
  })
  return list
}

/** transcript → LLM 消息对(user/assistant),不含 tool_calls / 选项列表。 */
export function transcriptToMessages(entries: readonly TranscriptEntry[] | undefined): LlmMessage[] {
  const messages: LlmMessage[] = []
  for (const entry of entries ?? []) {
    const player = String(entry?.player ?? '').trim()
    const narration = String(entry?.narration ?? '')
    if (!player && !narration) continue
    if (player) messages.push({ role: 'user', content: player })
    if (narration.trim()) messages.push({ role: 'assistant', content: narration })
  }
  return messages
}

function inferStage(content: string): TranscriptStage {
  if (content.startsWith('【推理】')) return 'reasoning'
  if (content.startsWith('【最终指控】')) return 'accuse'
  if (content.startsWith('【开局】')) return 'opening'
  return 'turn'
}

function inferTurnNumber(content: string, index: number): number {
  if (content.startsWith('【开局】') || content.startsWith('【推理】') || content.startsWith('【最终指控】')) return index
  return index + 1
}

/**
 * 旧快照/旧分支恢复:从已经压缩过的「user/assistant 对」反推 transcript。
 * 只接受成对的文本消息;tool 消息与带 tool_calls 的 assistant 会被跳过,
 * 保证恢复后的 transcript 不含工具协议。
 */
export function transcriptFromMessages(messages: readonly LlmMessage[] | undefined): TranscriptEntry[] {
  const list = Array.isArray(messages) ? messages : []
  const entries: TranscriptEntry[] = []
  for (let i = 0; i < list.length; i++) {
    const message = list[i]
    if (!message || message.role !== 'user') continue
    const player = String(message.content ?? '').trim()
    if (!player) continue
    let narration = ''
    for (let j = i + 1; j < list.length; j++) {
      const next = list[j]
      if (!next) continue
      if (next.role === 'user') break
      if (next.role === 'assistant' && !next.tool_calls?.length && String(next.content ?? '').trim()) {
        narration = String(next.content ?? '')
        break
      }
    }
    const stage = inferStage(player)
    entries.push({
      turnId: '',
      turnNumber: inferTurnNumber(player, entries.length),
      stage,
      player,
      narration,
      createdAt: 0,
    })
  }
  return entries
}

/** 只取玩家输入(测试/审计/搜索用);保留完整原文。 */
export function transcriptPlayerTexts(entries: readonly TranscriptEntry[] | undefined): string[] {
  return (entries ?? []).map((entry) => String(entry?.player ?? ''))
}
