/**
 * 过程抽屉 / 生成进度卡 / 运行记录里「哪些阶段带着真相」的唯一来源（纯函数，无 React）。
 *
 * 这些阶段的调用记录里带着导演视角的真相：发给模型的消息含世界真相 / 人物秘密 / 证据指向，
 * 真相三阶段、State-Sync 与裁决的输出本身就是真相或基于真相的判断。结局揭晓前展开即剧透。
 * 场景候选（还没有真相）和推理复盘（只拿 L0 玩家视图）不在其中。
 */

const TRUTH_STAGES: ReadonlySet<string> = new Set([
  'truth_generate',
  'truth_review',
  'truth_revise',
  'opening',
  'turn',
  'state_sync',
  'accuse',
  'accusation_rebound',
  'epilogue',
])

/** 输出本身就是真相（蓝图 / 审查意见 / 修正稿 / 补丁判断 / 裁决）的阶段：生成中的回复也不默认展开。 */
const TRUTH_OUTPUT_STAGES: ReadonlySet<string> = new Set(['truth_generate', 'truth_review', 'truth_revise', 'state_sync', 'accuse'])

export function stageContainsTruth(stage: string): boolean {
  return TRUTH_STAGES.has(stage)
}

export function stageOutputIsTruth(stage: string): boolean {
  return TRUTH_OUTPUT_STAGES.has(stage)
}

/** 结局真正揭晓给玩家了没有：破案（win）或在结局卡上点过「揭晓完整真相」。 */
export function isTruthRevealed(ending: { outcome: string; truthRevealedToPlayer?: boolean } | null | undefined): boolean {
  return !!ending && (ending.outcome === 'win' || ending.truthRevealedToPlayer === true)
}
