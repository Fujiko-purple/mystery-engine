import defaultPackJson from '../data/default-constraint-pack.json'

/**
 * 场景约束包：玩家可编辑的独立词条桶。
 * 约束包只提供创作边界，不决定 NPC 数量、证据数量或具体剧情。
 */
export interface SceneConstraintBucket {
  id: string
  label: string
  entries: string[]
}

export interface SceneConstraintPack {
  schemaVersion: 1
  name: string
  enabled: boolean
  buckets: SceneConstraintBucket[]
  exclusions: string[]
}

export interface SampledSceneConstraints {
  values: Record<string, string>
  lines: string[]
}

const DEFAULT_PACK = defaultPackJson as unknown as SceneConstraintPack

export function createEmptyConstraintPack(name: string): SceneConstraintPack {
  const base = createDefaultConstraintPack()
  return {
    ...base,
    name: name.trim() || '新约束包',
    enabled: true,
    buckets: base.buckets.map((bucket) => ({ ...bucket, entries: [] })),
    exclusions: [],
  }
}

export function createDefaultConstraintPack(): SceneConstraintPack {
  return {
    schemaVersion: 1,
    name: DEFAULT_PACK.name,
    enabled: DEFAULT_PACK.enabled !== false,
    buckets: DEFAULT_PACK.buckets.map((bucket) => ({ ...bucket, entries: [...bucket.entries] })),
    exclusions: [...DEFAULT_PACK.exclusions],
  }
}

function text(value: unknown, max = 120): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
}

export function normalizeConstraintPack(raw: unknown): SceneConstraintPack {
  const fallback = createDefaultConstraintPack()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fallback
  const value = raw as Record<string, unknown>
  const buckets: SceneConstraintBucket[] = []
  // 区分「没提供 buckets」与「显式给出空数组/全非法项」：前者回退内置默认，后者是玩家明确要的空约束包。
  const bucketsProvided = Array.isArray(value.buckets)
  for (const item of bucketsProvided ? value.buckets as unknown[] : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const bucket = item as Record<string, unknown>
    const id = text(bucket.id, 40)
    const label = text(bucket.label, 40)
    const entries = [...new Set((Array.isArray(bucket.entries) ? bucket.entries : []).map((entry) => text(entry, 80)).filter(Boolean))].slice(0, 80)
    // 显式给出的空桶是合法的“空约束包”，不能回填默认词条。
    if (id && label) buckets.push({ id, label, entries })
  }
  const exclusions = [...new Set((Array.isArray(value.exclusions) ? value.exclusions : []).map((item) => text(item, 80)).filter(Boolean))].slice(0, 80)
  return {
    schemaVersion: 1,
    name: text(value.name, 80) || fallback.name,
    enabled: value.enabled !== false,
    buckets: bucketsProvided ? buckets.slice(0, 12) : fallback.buckets,
    exclusions,
  }
}

function shuffled<T>(items: readonly T[]): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const temp = result[i]
    result[i] = result[j]
    result[j] = temp
  }
  return result
}

/** 从每个桶按顺序抽 3 个不同词条；桶条目不足时循环复用。 */
export function sampleSceneConstraints(pack: SceneConstraintPack, count = 3): SampledSceneConstraints[] {
  const buckets = pack.buckets.filter((bucket) => bucket.entries.length > 0)
  if (buckets.length === 0) return []
  const picks = buckets.map((bucket) => ({ bucket, values: shuffled(bucket.entries) }))
  return Array.from({ length: Math.max(1, Math.min(6, count)) }, (_, index) => {
    const values: Record<string, string> = {}
    const lines: string[] = []
    for (const pick of picks) {
      const value = pick.values[index % pick.values.length]
      values[pick.bucket.id] = value
      lines.push(pick.bucket.label + '=' + value)
    }
    return { values, lines }
  })
}

export function renderConstraintPlan(samples: readonly SampledSceneConstraints[], exclusions: readonly string[]): string {
  if (samples.length === 0) return ''
  const lines = ['【本次程序采样的场景约束】']
  samples.forEach((sample, index) => {
    lines.push(String.fromCharCode(65 + index) + '. ' + sample.lines.join('；'))
  })
  if (exclusions.length > 0) lines.push('【排除项】' + exclusions.join('、'))
  lines.push('三个候选必须分别使用 A/B/C 的约束，不得合并、交换或写成同一题材换皮。')
  return lines.join('\n')
}
