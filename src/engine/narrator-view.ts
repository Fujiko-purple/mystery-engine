import type { CaseTruth, CaseAccessPath } from './types'
import type { EvidenceView } from '../domain/evidence-registry'

/**
 * NarratorView:叙事 AI 需要的完整世界事实。
 * 与 PlayerView 的区别:
 * - 允许看到 truth / method / NPC secret / 未发现证据内容;
 * - 不允许看到 verdictCriteria / 胜负判据 / 审查结论。
 * 这样自由行动不会瞎编,但叙事 AI 也不知道怎么判玩家赢。
 */
export function formatNarratorView(truth: CaseTruth, evidence: readonly EvidenceView[]): string {
  const lines: string[] = []
  lines.push('【案件世界事实·叙事者视图】')
  lines.push('你是这个世界的主持人/演员调度,必须按以下事实演绎;但不得把未解锁真相直接告诉玩家。')
  lines.push('- 形态:' + (truth.caseType === 'murder' ? '凶案' : truth.caseType === 'mystery' ? '悬疑谜案' : '日常轻推理'))
  lines.push('- 核心谜题:' + truth.premise)
  lines.push('- 世界真相:' + truth.truth)
  if (truth.murderer) lines.push('- 凶手:' + truth.murderer.identity + ';动机:' + truth.murderer.motive)
  if (truth.method?.trick) lines.push('- 手法/机制:' + truth.method.trick + (truth.method.preparation ? ';准备:' + truth.method.preparation : ''))
  lines.push('- 关键角色(含秘密与行为原则;不得主动泄露):')
  for (const n of Array.isArray(truth.npcs) ? truth.npcs : []) {
    lines.push('  · ' + n.name + '(' + n.identity + ')' + (n.secret ? ';秘密:' + n.secret : '') + ';被追问时按人物立场、难度和当前场景自然回应,不预写固定台词')
  }
  lines.push('- 关键证据(未解锁内容只作为你的导演知识,不要在正文主动说出):')
  const visible = evidence.filter((e) => e.disclosure !== 'director-only')
  // 证据 ID -> 设计期解锁路径:旧真相缺省 id 时按 ev-N 对齐 EvidenceRegistry。
  // 只用于叙事参考(玩家可以从哪里问到/查到),不参与运行时死锁检测。
  const accessPathsByEvidenceId = new Map<string, CaseAccessPath[]>()
  for (const [index, item] of (Array.isArray(truth.keyEvidence) ? truth.keyEvidence : []).entries()) {
    if (!Array.isArray(item?.accessPaths) || item.accessPaths.length === 0) continue
    const id = String(item.id ?? '').trim() || `ev-${index + 1}`
    accessPathsByEvidenceId.set(id, item.accessPaths)
  }
  for (const e of visible) {
    // 带稳定 ID:模型在 submit_turn.unlockedEvidenceIds 里必须引用这个 ID
    lines.push('  · [' + e.id + '] [' + (e.discovered ? '已发现' : e.disclosure) + '] ' + e.label + ' —— ' + e.description)
    for (const path of accessPathsByEvidenceId.get(e.id) ?? []) {
      const sourceType = String(path?.sourceType ?? '').trim()
      const sourceId = String(path?.sourceId ?? '').trim()
      const conditionText = String(path?.conditionText ?? '').trim()
      if (!sourceType || !sourceId || !conditionText) continue
      lines.push('    ↳ 解锁路径：[' + sourceType + ']' + sourceId + ' — ' + conditionText + (path.blockedWhenHostile ? '（敌对时阻断）' : ''))
    }
  }
  if (truth.redHerrings?.length) {
    lines.push('- 误导线索(可以维持烟幕,但不得编造新事实):')
    for (const r of truth.redHerrings) lines.push('  · ' + r)
  }
  if (truth.timeline?.length) {
    lines.push('- 剧情时间线:')
    for (const t of truth.timeline) lines.push('  · ' + t.phase + ':' + t.goal)
  }
  lines.push('【演绎纪律】')
  lines.push('1. 玩家没问到、没查到的事,不要主动揭示;NPC 只能用符合其秘密/立场的回答。')
  lines.push('2. 未解锁证据只能在玩家触发对应调查/对话时逐步显露;不得在普通对话里顺手说出。')
  lines.push('3. 你可以在心里知道真相,但正文只写玩家当前能看到、听到、做到的结果。')
  lines.push('4. 不要输出胜负判断、内部审查意见或系统标签。')
  return lines.join('\n')
}
