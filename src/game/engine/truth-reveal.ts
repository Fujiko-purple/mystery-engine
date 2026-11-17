/**
 * 失败后的「揭晓完整真相」视图。
 *
 * PlayerView 永远不带 worldTruth / secret / verdictSpec；只有玩家在结局卡主动点击
 * 「揭晓完整真相」并把 ending.truthRevealedToPlayer 置为 true 后，才允许构造本视图。
 * 这不是游玩视图，不会进入叙事上下文，也不参与任何判定。
 */

import type { CaseBlueprint, KeyEvidence, NpcDefinition, WorldTruth } from '../domain/blueprint'

export interface TruthRevealView {
  caseName: string
  worldTruth: WorldTruth
  /** 全部核心与误导证据（含 pointsTo 与 redHerring 标记） */
  keyEvidence: KeyEvidence[]
  /** 全部 NPC 的秘密、知识边界与反派逻辑 */
  npcs: NpcDefinition[]
}

/**
 * 只有明确授权时才返回真相；未授权返回 null。
 * 纯函数，深拷贝关键字段，调用方修改视图不会污染蓝图。
 */
export function toTruthRevealView(blueprint: CaseBlueprint, playerAllowed: boolean): TruthRevealView | null {
  if (!playerAllowed) return null
  return {
    caseName: blueprint.caseName,
    worldTruth: {
      summary: blueprint.worldTruth.summary,
      coreMechanism: blueprint.worldTruth.coreMechanism,
      motiveOrRootCause: blueprint.worldTruth.motiveOrRootCause,
      timeline: blueprint.worldTruth.timeline.map((item) => ({ time: item.time, event: item.event, actors: [...item.actors] })),
    },
    keyEvidence: blueprint.keyEvidence.map((item) => ({
      ...item,
      accessPaths: item.accessPaths.map((path) => ({ ...path })),
      ...(item.debunkedByIds ? { debunkedByIds: [...item.debunkedByIds] } : {}),
    })),
    npcs: blueprint.npcs.map((npc) => ({
      ...npc,
      personality: { ...npc.personality, traits: [...npc.personality.traits] },
      pressureRule: { ...npc.pressureRule },
      relationships: npc.relationships.map((rel) => ({ ...rel })),
      ...(npc.antagonistSpec ? { antagonistSpec: { ...npc.antagonistSpec } } : {}),
    })),
  }
}
