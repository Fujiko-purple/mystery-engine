/**
 * 案件归档:已完结案件的本地档案
 * 单一数据源 = 本地文件 saves/cases/<id>.json(经 vite 代理 /api/cases 读写)
 * 一局 = 一个文件:结局摘要 + 完整剧情回放 + 案件真相大纲(有真相预生成的局)。
 * 优点:换浏览器/清缓存不丢;文件可直接打开交给 AI/脚本分析。
 * localStorage 仅用于一次性迁移旧版本数据(见 migrateLegacyArchive)。
 */

/** 剧情回放条目(引擎快照不含,仅 UI 层记录) */
export interface TurnEntry {
  turn: number
  action: string
  text: string
  reward: string | null
  warning: string | null
}

/** 一局归档 */
export interface ArchiveEntry {
  id: string
  /** 归档日期 */
  date: string
  /** 案件名(新档案必填;旧档案缺失时回退 sceneName) */
  caseName?: string
  /** 结局发生时的地点(旧档案里也当案件名用过) */
  sceneName: string
  /** 场景描述(开局引言条;结局归档时存,供同案重玩复用) */
  sceneDesc?: string
  /** 案件原始场景描述(结局地点可能已变化;重玩优先用它) */
  caseSceneDesc?: string
  difficulty: string
  /** 结局类型:win/lose/ap-exhausted/social-fail */
  result: string
  /** 结局标题(如:真相大白) */
  title: string
  /** 结局摘要(AI 结局判定时写:剧情核心/手法诡计/核心人物/结构特点,防同质化注入用) */
  summary: string
  turns: number
  clues: number
  keyClues: number
  /** 完整剧情回放 */
  history: TurnEntry[]
  /** 案件真相大纲(真相预生成的局才有;结局时才落盘,中途退出不留文件) */
  truth?: import('./engine/types').CaseTruth
  /** 已发现证据 ID(EvidenceRegistry 快照;旧档案缺省=[]，读档时按空处理) */
  evidenceDiscovered?: string[]
  /** 本局场景图引用(结局时随案存到 <case>/images/,file 为文件名;档案库按需拉取) */
  images?: Array<{ scene: string; file: string }>
  /** 运行数据树关联(旧档案缺省):CaseInstance / Branch / Run */
  caseInstanceId?: string
  branchId?: string
  runId?: string
}

/** 旧版本 localStorage 存储键(仅迁移用) */
const STORAGE_KEY = 'mystery-archive'

/** 读取全部档案(新的在前)。读取失败返回 [] */
export async function getArchive(): Promise<ArchiveEntry[]> {
  try {
    const res = await fetch('/api/cases')
    if (!res.ok) return []
    const list = (await res.json()) as ArchiveEntry[]
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

/**
 * 新增一条档案(写入本地文件,每案一文件夹:<id>/case.json + images/ 图随案存)
 * 返回写盘后的最终档案(含后端生成的实际 id 与 images 引用列表),失败返回 null。
 * 调用方据此决定是否标记「已归档」——写盘失败不误标,否则刷新后档案凭空消失
 */
export async function saveArchiveEntry(
  entry: ArchiveEntry,
  images?: Array<{ scene: string; data: string }>,
): Promise<ArchiveEntry | null> {
  try {
    const res = await fetch('/api/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry, images: images ?? [] }),
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as { ok?: boolean; id?: string; entry?: ArchiveEntry } | null
    return data?.ok && data.entry ? data.entry : null
  } catch {
    return null
  }
}

/** 删除一条档案(返回是否成功,供 UI 决定是否刷新列表) */
export async function deleteArchiveEntry(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/cases?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    return res.ok
  } catch {
    return false
  }
}

/** 一次性迁移:旧版本存于 localStorage 的档案写入本地文件后清空 */
export async function migrateLegacyArchive(): Promise<void> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return
    const list = JSON.parse(raw) as ArchiveEntry[]
    if (Array.isArray(list) && list.length > 0) {
      for (const e of list) await saveArchiveEntry(e)
    }
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    /* 迁移失败不阻塞(旧数据仍在 localStorage,不会丢) */
  }
}

/**
 * 生成防同质化提示:已玩过的案件摘要列表(注入 AI 避免剧情雷同)
 * 摘要完整注入不截断(仅防异常数据截到 500 字);最多 10 条
 */
export function buildHistoryTopics(list: ArchiveEntry[]): string {
  if (list.length === 0) return ''
  // 同案多局(重玩)只保留最新一份摘要——否则新案真相生成被「别和《X》雷同」
  // 重复提示同案多局,反而混乱。list 已按新→旧排序,去重保留最新
  const seen = new Set<string>()
  const dedup = list.filter((a) => {
    const name = a.caseName || a.sceneName
    if (!name || seen.has(name)) return false
    seen.add(name)
    return true
  })
  const items = dedup
    .slice(0, 10)
    .map((a) => `《${a.caseName || a.sceneName}》(${a.difficulty}·${a.title}):${(a.summary ?? '').slice(0, 500)}`)
    .join('\n')
  return `【历史案件摘要】(以下剧情你都已主持过,新案件的诡计/核心人物/设定不得与其雷同,务必创新;允许变体,但手法机制与核心人物必须变化):\n${items}`
}

/**
 * 剧情彩蛋:从历史案件真相抽「旧案人物池」,随机选 1-2 个注入游戏回合上下文,
 * 让 AI 在正文中以「背景路人」身份自然客串(正文层,不进入案件结构)。
 * 约 50% 概率触发(有惊喜感,不每局都有)。AI 用时调 add_easter_egg 登记 🍀。
 */
export function buildEasterEggs(list: ArchiveEntry[]): string {
  const pool: Array<{ name: string; origin: string }> = []
  for (const a of list) {
    for (const n of a.truth?.npcs ?? []) {
      if (n?.name?.trim()) pool.push({ name: n.name.trim(), origin: a.caseName || a.sceneName || '旧案' })
    }
  }
  if (pool.length === 0) return ''
  // 约 50% 概率触发;随机抽 1-2 个候选,避免每局都有
  if (Math.random() < 0.5) return ''
  const candidates = [...pool].sort(() => Math.random() - 0.5).slice(0, 2)
  const lines = candidates.map((c) => `- ${c.name}(${c.origin})`).join('\n')
  return (
    '\n【彩蛋·可选】(非必需)可在正文叙事中让以下 1 个旧案人物以「背景路人」身份自然出现' +
    '(角落身影/路人/随口一提),纯叙事点缀——绝不登记为线索、绝不参与案件推理。' +
    '若在正文中让其出现,调用 add_easter_egg 登记(触发 🍀)。可不用。\n' +
    lines
  )
}
