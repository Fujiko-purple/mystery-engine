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

const DEFAULT_BUCKETS: SceneConstraintBucket[] = [
  { id: 'caseType', label: '案件类型', entries: ['daily 日常', 'mystery 悬疑', 'murder 本格/犯罪'] },
  { id: 'setting', label: '场景 / 空间', entries: ['半封闭空间', '开放城市', '边缘行业', '移动空间'] },
  { id: 'relationship', label: '关系结构', entries: ['熟人', '陌生人', '亲属', '交易关系', '旧同事'] },
  { id: 'anomaly', label: '异常载体', entries: ['记录矛盾', '时间缺口', '物件消失', '身份错位', '证词对不上'] },
  { id: 'tone', label: '基调', entries: ['日常轻推理', '悬疑', '本格', '非典型'] },
]

export function createDefaultConstraintPack(): SceneConstraintPack {
  return {
    schemaVersion: 1,
    name: '默认场景约束包',
    enabled: true,
    buckets: DEFAULT_BUCKETS.map((bucket) => ({ ...bucket, entries: [...bucket.entries] })),
    exclusions: ['雨夜旧公寓', '失忆', '双胞胎', '日记本'],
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
  for (const item of Array.isArray(value.buckets) ? value.buckets : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const bucket = item as Record<string, unknown>
    const id = text(bucket.id, 40)
    const label = text(bucket.label, 40)
    const entries = [...new Set((Array.isArray(bucket.entries) ? bucket.entries : []).map((entry) => text(entry, 80)).filter(Boolean))].slice(0, 80)
    if (id && label && entries.length > 0) buckets.push({ id, label, entries })
  }
  const exclusions = [...new Set((Array.isArray(value.exclusions) ? value.exclusions : []).map((item) => text(item, 80)).filter(Boolean))].slice(0, 80)
  return {
    schemaVersion: 1,
    name: text(value.name, 80) || fallback.name,
    enabled: value.enabled !== false,
    buckets: buckets.length > 0 ? buckets.slice(0, 12) : fallback.buckets,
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
