/**
 * 游戏控制器 · 行动回合与终局裁决共用的小型归一化工具（NPC / Risk 增量、疑点去重键、可引用 id）。
 * 从 game-controller.ts 原样拆出；单独成文件是为了让 turn 与 verdict 互不依赖。
 */

import type { GameState } from '../../domain/state'
import type { NpcDeltaInput, RiskDeltaInput } from '../../engine/state-reducer'

export function normalizeNpcDeltas(value: unknown): NpcDeltaInput[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => item && typeof item === 'object' ? item as NpcDeltaInput : null)
    .filter((item): item is NpcDeltaInput => !!item && typeof item.npcId === 'string')
}

export function normalizeRiskDelta(value: unknown): RiskDeltaInput | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return { delta: value }
  if (value && typeof value === 'object') {
    const raw = value as { delta?: unknown; reason?: unknown }
    const delta = Number(raw.delta)
    if (Number.isFinite(delta)) return { delta, reason: raw.reason === undefined ? undefined : String(raw.reason) }
  }
  return undefined
}

/** 疑点去重键：压缩空白后比较，避免同一句话因空格不同被当成两条。 */
export function normalizeSuspicionKey(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** links 只能引用玩家看得见的东西：已发现证据、笔记，外加本轮刚解锁的证据。 */
export function visibleLinkIdsOf(state: GameState, extra: readonly string[] = []): Set<string> {
  return new Set<string>([
    ...Object.keys(state.discoveredEvidence),
    ...state.notes.map((note) => note.id),
    ...extra,
  ])
}
