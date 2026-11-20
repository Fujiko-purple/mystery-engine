/**
 * 选项护栏：模型给出的「下一步行动建议」不得替玩家开天眼。
 *
 * 语义层面的剧透（暗示真相、引导去查某个没线索的人）只能靠提示词约束；
 * 这里做确定性兜底，专抓能用数据判定的事：
 * - 提到未发现的证据标题；
 * - 提到尚未出场的人物姓名；
 * - 含内部 ID（ev- / npc- / loc- / ap-）；
 * - 空、超长、重复。
 *
 * 被拦的选项不会静默消失：调用方把 removed 记进过程记录（程序校验 · 选项过滤）。
 */
import type { CaseBlueprint } from '../domain/blueprint'
import type { GameState } from '../domain/state'

export interface OptionsGuardInput {
  options: readonly string[]
  blueprint: CaseBlueprint
  state: GameState
  /** 最多保留几条，默认 4 */
  limit?: number
}

export interface RemovedOption {
  option: string
  reason: string
}

export interface OptionsGuardResult {
  options: string[]
  removed: RemovedOption[]
}

const INTERNAL_ID = /\b(?:ev|npc|loc|ap)-\d+\b/i
/** 单条选项长度上限：选项是「一句话方向」，不是行动计划书。 */
const MAX_OPTION_LENGTH = 40

/** 一个在场、已接触且未离开的 NPC 都没有时，退回现场类兜底。 */
export function fallbackOptions(state: GameState, blueprint: CaseBlueprint): string[] {
  const hasPresentNpc = (blueprint.npcs ?? []).some((npc) => {
    const runtime = state.npcStates?.[npc.id]
    return runtime?.met === true && runtime.locationId === state.currentLocationId && runtime.attitude !== 'fled'
  })
  return hasPresentNpc
    ? ['继续追问在场的人', '检查手边的细节', '整理已有线索']
    : ['再仔细检查现场', '整理已有线索', '想想刚才的对话']
}

export function guardOptions(input: OptionsGuardInput): OptionsGuardResult {
  const limit = input.limit ?? 4
  const discovered = new Set(Object.keys(input.state.discoveredEvidence ?? {}))
  const hiddenEvidenceTitles = (input.blueprint.keyEvidence ?? [])
    .filter((item) => !discovered.has(item.id))
    .map((item) => item.title.trim())
    .filter((title) => title.length >= 4)
  const unmetNpcs = (input.blueprint.npcs ?? [])
    .filter((npc) => input.state.npcStates?.[npc.id]?.met !== true)
    .map((npc) => npc.name.trim())
    .filter((name) => name.length >= 2)

  const kept: string[] = []
  const removed: RemovedOption[] = []
  const seen = new Set<string>()

  for (const raw of input.options) {
    const option = String(raw ?? '').trim().replace(/\s+/g, ' ')
    if (!option) {
      removed.push({ option: '（空）', reason: '空选项' })
      continue
    }
    if (option.length > MAX_OPTION_LENGTH) {
      removed.push({ option, reason: '过长' })
      continue
    }
    if (INTERNAL_ID.test(option)) {
      removed.push({ option, reason: '含内部 ID' })
      continue
    }
    if (hiddenEvidenceTitles.some((title) => option.includes(title))) {
      removed.push({ option, reason: '提到未发现的证据' })
      continue
    }
    if (unmetNpcs.some((name) => option.includes(name))) {
      removed.push({ option, reason: '提到尚未出场的人物' })
      continue
    }
    if (seen.has(option)) {
      removed.push({ option, reason: '重复' })
      continue
    }
    seen.add(option)
    kept.push(option)
    if (kept.length >= limit) break
  }

  if (kept.length === 0) {
    return { options: fallbackOptions(input.state, input.blueprint), removed }
  }
  return { options: kept, removed }
}
