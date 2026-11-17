/**
 * Risk（警戒/鲁莽值）纯函数。
 *
 * Risk 是 V4 唯一全局压力指标：没有 AP，探索自由；
 * 只有明确踩线（无据污蔑、威胁暴力、破坏现场、拒客后死缠）才 +1，且不可降。
 * 上限来自蓝图 riskRules.maxRisk（难度基数 + 案件复杂度加成），达到 maxRisk 即社交崩盘。
 */

/** 把任意数值夹到 [0, maxRisk]；非有限数一律归零（纯函数） */
export function clampRisk(risk: number, maxRisk: number): number {
  const cap = Number.isFinite(maxRisk) ? Math.max(0, Math.trunc(maxRisk)) : 0
  if (!Number.isFinite(risk)) return 0
  return Math.min(cap, Math.max(0, Math.trunc(risk)))
}

/**
 * 应用一次 Risk 增量并返回是否触顶。
 * 纯函数：不修改入参；delta 为 0 时也返回归一化后的当前值。
 */
export function applyRiskDelta(
  current: number,
  delta: number,
  maxRisk: number,
): { risk: number; maxed: boolean } {
  const safeDelta = Number.isFinite(delta) ? Math.max(0, delta) : 0
  const next = clampRisk((Number.isFinite(current) ? current : 0) + safeDelta, maxRisk)
  return { risk: next, maxed: next >= Math.max(0, Math.trunc(maxRisk)) && next > 0 }
}
