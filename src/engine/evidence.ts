/**
 * 引擎 ↔ EvidenceRegistry 适配层(纯逻辑,不依赖 React / LLM)。
 *
 * 职责:
 * - 从 GameState.caseTruth + GameState.evidenceDiscovered 重建 Registry;
 * - 线索登记时按文本/别名匹配证据,写入 clue.evidenceId;
 * - 仅在 unlock 条件满足时把证据标记为 discovered;
 * - 生成叙事视图(narrative)与导演视图(director):
 *   narrative 才允许进入 prompt;director 只用于审查/调试。
 */

import type { Clue, GameState } from './types'
import {
  EvidenceRegistry,
  buildEvidenceUnlockContext,
  createEvidenceRegistry,
  normalizeEvidenceKey,
  type EvidenceView,
} from '../domain/evidence-registry'

/** 会话级证据快照(GameSession.evidenceSnapshot;不进入 state 序列化) */
export interface EvidenceSnapshot {
  discoveredIds: string[]
  /** 叙事可见 = discovered + hint(不含 director-only) */
  narrative: EvidenceView[]
  /** 导演/审查全量视图;不得注入叙事 prompt */
  director: EvidenceView[]
}

function bigrams(text: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < text.length - 1; i++) out.add(text.slice(i, i + 2))
  return out
}

/** 文本相似度:归一化精确/包含 = 1/0.95;否则 bigram 覆盖率与 Dice 取较大值 */
export function evidenceTextSimilarity(a: string, b: string): number {
  const left = normalizeEvidenceKey(a)
  const right = normalizeEvidenceKey(b)
  if (!left || !right) return 0
  if (left === right) return 1
  if (left.length >= 4 && right.length >= 4 && (left.includes(right) || right.includes(left))) return 0.95
  if (left.length < 2 || right.length < 2) return 0
  const leftGrams = bigrams(left)
  const rightGrams = bigrams(right)
  if (!leftGrams.size || !rightGrams.size) return 0
  let overlap = 0
  for (const gram of leftGrams) if (rightGrams.has(gram)) overlap++
  // 线索通常比关键证据短:用较短串的 bigram 覆盖率,避免长证据被短线索"稀释"
  const coverage = overlap / Math.min(leftGrams.size, rightGrams.size)
  const dice = (2 * overlap) / (leftGrams.size + rightGrams.size)
  return Math.max(coverage, dice)
}

/** 线索文本 → 证据 ID:只匹配可披露证据(label/别名),低置信或并列歧义返回 null */
export function matchEvidenceForText(registry: EvidenceRegistry, text: string): string | null {
  let bestId: string | null = null
  let bestScore = 0
  let tie = false
  for (const def of registry.list()) {
    if (def.disclosure === 'director-only') continue
    let score = 0
    for (const candidate of [def.label, ...def.aliases]) {
      score = Math.max(score, evidenceTextSimilarity(text, candidate))
    }
    if (score > bestScore + 1e-9) {
      bestScore = score
      bestId = def.id
      tie = false
    } else if (Math.abs(score - bestScore) <= 1e-9 && bestId && def.id !== bestId) {
      tie = true
    }
  }
  // 阈值 0.62:吸收「有新鲜折痕 / 有新鲜的折痕」这类措辞差异,又不至于命中无关线索
  return bestScore >= 0.62 && !tie ? bestId : null
}

/** 从状态重建 Registry(旧 truth 无 ID 时自动生成 ev-1/ev-2…) */
export function createEvidenceRegistryForState(state: GameState): EvidenceRegistry {
  const registry = state.caseTruth ? createEvidenceRegistry(state.caseTruth) : new EvidenceRegistry()
  if (state.evidenceDiscovered?.length) registry.restoreDiscovered(state.evidenceDiscovered)
  return registry
}

/** 给线索补 evidenceId(只补缺省值;已有 ID 不覆盖) */
function attachClueEvidenceIds(
  state: GameState,
  registry: EvidenceRegistry,
): { clues: Clue[]; changed: boolean } {
  let changed = false
  const clues = state.clues.map((clue) => {
    if (clue.evidenceId || clue.noEvidence) return clue
    const matched = matchEvidenceForText(registry, clue.text)
    if (!matched) return clue
    changed = true
    return { ...clue, evidenceId: matched }
  })
  return { clues, changed }
}

/**
 * 证据发现同步(确定性):
 * 1. 恢复 evidenceDiscovered;
 * 2. 所有线索补 evidenceId;
 * 3. 对「已被某条线索指向 + unlock 条件满足」的证据执行 discover;
 * 4. 前置证据链迭代到稳定(最多 defs 次,防循环);
 * 5. 把 discovered 写回 state.evidenceDiscovered。
 * 不改变 caseTruth,不产生外部副作用。
 */
export function syncEvidenceDiscovery(state: GameState): GameState {
  if (!state.caseTruth) {
    return state.evidenceDiscovered?.length ? { ...state, evidenceDiscovered: [] } : state
  }
  const registry = createEvidenceRegistryForState(state)
  const attached = attachClueEvidenceIds(state, registry)
  let next: GameState = attached.changed ? { ...state, clues: attached.clues } : state

  let changed = true
  let guard = 0
  while (changed && guard++ <= registry.size + 1) {
    changed = false
    const context = buildEvidenceUnlockContext({
      clues: next.clues,
      sceneName: next.sceneName,
      discoveredEvidenceIds: registry.getDiscoveredIds(),
    })
    const citedByClues = new Set<string>()
    for (const clue of next.clues) {
      if (clue.noEvidence) continue
      const matched = clue.evidenceId ?? matchEvidenceForText(registry, clue.text)
      if (matched) citedByClues.add(matched)
    }
    for (const def of registry.list()) {
      if (registry.isDiscovered(def.id)) continue
      if (!citedByClues.has(def.id)) continue
      if (def.disclosure !== 'discoverable' && def.disclosure !== 'discovered') continue
      if (!registry.canDiscover(def.id, context)) continue
      const result = registry.discover(def.id, context)
      if (result.ok) changed = true
    }
  }

  // 线索已经进入玩家档案:它关联的证据必须视为已发现,不能因 unlock 判定循环遗漏
  for (const clue of next.clues) {
    if (clue.evidenceId && !clue.noEvidence) registry.markDiscovered(clue.evidenceId)
  }
  const discovered = registry.getDiscoveredIds()
  const before = state.evidenceDiscovered ?? []
  const same = discovered.length === before.length && discovered.every((id, i) => id === before[i])
  if (same && !attached.changed) return next
  return { ...next, evidenceDiscovered: discovered }
}

/** 登记一条新线索并做证据关联/发现(供 add_clue / submit_turn 共用) */
export function registerClueEvidence(state: GameState, clue: Clue): { state: GameState; evidenceId?: string } {
  if (!state.caseTruth) {
    return { state: { ...state, clues: [...state.clues, clue] } }
  }
  const probe: GameState = { ...state, clues: [...state.clues, clue] }
  const registry = createEvidenceRegistryForState(probe)
  const matched = matchEvidenceForText(registry, clue.text)
  const withId = matched
    ? {
        ...probe,
        clues: probe.clues.map((item) => (item.id === clue.id ? { ...item, evidenceId: matched } : item)),
      }
    : probe
  const synced = syncEvidenceDiscovery(withId)
  return {
    state: synced,
    evidenceId: synced.clues.find((item) => item.id === clue.id)?.evidenceId,
  }
}

/**
 * 本回合可发现的核心证据提示(只列当前条件已满足的):
 * 叙事 AI 从菜单里选 ID 填 submit_turn.unlockedEvidenceIds,避免"正文写了但没登记"。
 * 只用于叙事阶段;不包含 director-only,不包含未满足条件的证据。
 */
export function formatDiscoverableEvidenceHints(state: GameState): string {
  const truth = state.caseTruth
  if (!truth) return ''
  const registry = createEvidenceRegistryForState(state)
  const context = buildEvidenceUnlockContext({
    clues: state.clues,
    sceneName: state.sceneName,
    npcs: (truth.npcs ?? []).map((npc) => npc.name),
    discoveredEvidenceIds: registry.getDiscoveredIds(),
  })
  const lines: string[] = []
  for (const [index, evidence] of (truth.keyEvidence ?? []).entries()) {
    const id = String(evidence.id ?? '').trim() || `ev-${index + 1}`
    if (registry.isDiscovered(id)) continue
    if (!registry.canDiscover(id, context)) continue
    const paths = (evidence.accessPaths ?? [])
      .map((path) => `${path.sourceType}:${path.sourceId} — ${path.conditionText}`)
      .join('；')
    lines.push(`- ${id}｜${String(evidence.evidence ?? '').slice(0, 90)}${paths ? '｜解锁路径:' + paths : ''}`)
  }
  if (!lines.length) return ''
  return [
    '【本回合可发现的核心证据】(只列当前条件已满足的证据;仅当玩家本回合实际查到/问到/打开时,把对应 ID 填进 submit_turn.unlockedEvidenceIds;不要因为列表存在就提前泄露)',
    ...lines,
  ].join('\n')
}

/** 构建证据快照(叙事视图/导演视图分离) */
export function buildEvidenceSnapshot(state: GameState): EvidenceSnapshot {
  const registry = createEvidenceRegistryForState(state)
  return {
    discoveredIds: registry.getDiscoveredIds(),
    narrative: registry.visible(),
    director: registry.directorView(),
  }
}

/** 玩家指控文本中提到的已发现证据(用于 free-text 指控的引用推断) */
export function inferCitedEvidenceIds(state: GameState, text: string): string[] {
  const registry = createEvidenceRegistryForState(state)
  const cited: string[] = []
  const seen = new Set<string>()
  const add = (id: string | null | undefined) => {
    if (!id || seen.has(id)) return
    const resolved = registry.resolve(id) ?? id
    if (!registry.isDiscovered(resolved)) return
    seen.add(resolved)
    cited.push(resolved)
  }
  for (const clue of state.clues) {
    if (!clue.evidenceId) continue
    if (evidenceTextSimilarity(text, clue.text) >= 0.5) add(clue.evidenceId)
  }
  for (const def of registry.list()) {
    if (!registry.isDiscovered(def.id)) continue
    let best = 0
    for (const candidate of [def.label, ...def.aliases]) {
      best = Math.max(best, evidenceTextSimilarity(text, candidate))
    }
    if (best >= 0.5) add(def.id)
  }
  return cited
}
