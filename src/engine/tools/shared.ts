/**
 * 工具共享函数(下沉到这里打破 import 循环)
 * 只依赖 types.ts——被 7 个工具文件与 state.ts 的 applyTool 复用。
 * 注意:nextId 的 seq 计数器必须是模块级单例(一处),否则各工具 id 递增序列独立、破坏同局唯一。
 */

import type { GameState, GameOption, EndingInfo, CaseTruth } from '../types'

/** accessPaths 允许的来源类型(设计审查用;运行时不做死锁检测) */
const ACCESS_PATH_SOURCE_TYPES: readonly string[] = ['npc', 'location', 'item_combine']

/** 简单自增 id 生成(保证同局内唯一) */
let seq = 0
export const nextId = (prefix: string) => `${prefix}${++seq}${Date.now().toString(36)}`

/** 数字钳制到 [min, max] */
export const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)

/**
 * 真相结构校验(确定性代码,AI 无自评空间)
 * 最小完整集:形态无关字段必填;仅 murder(凶案)额外要求凶手+手法;
 * mystery(悬疑谜案)允许无凶手(纯谜案/机关/超自然)——AI 曾因被强制
 * 要求凶手而纠结(见 schema 描述);数量零强制——轻推理一条关键证据、
 * 一个角色也成立
 */
export function validateTruth(t: CaseTruth): string | null {
  if (!t || typeof t !== 'object') return '参数必须是对象'
  if (!t.caseType || !['murder', 'mystery', 'daily'].includes(t.caseType)) return 'caseType 必须是 murder/mystery/daily'
  if (!t.caseName?.trim()) return 'caseName 不能为空'
  if (!t.premise?.trim() || t.premise.trim().length < 5) return 'premise(核心谜题)不能为空或过短'
  if (!t.truth?.trim() || t.truth.trim().length < 10) return 'truth(真相解释)不能为空或过短'
  if (!Array.isArray(t.keyEvidence) || t.keyEvidence.length < 1) return 'keyEvidence 至少 1 条'
  const evidenceIds = new Set<string>()
  for (const [index, e] of t.keyEvidence.entries()) {
    if (!e?.evidence?.trim() || !e?.pointsTo?.trim()) return 'keyEvidence 每条必须包含 evidence 与 pointsTo'
    const id = String(e.id ?? '').trim() || `ev-${index + 1}`
    if (evidenceIds.has(id)) return `keyEvidence 证据 ID 重复: ${id}`
    evidenceIds.add(id)
    if (e.accessPaths !== undefined) {
      if (!Array.isArray(e.accessPaths)) return `keyEvidence[${index}].accessPaths 必须是数组`
      // 全空项由 executor 落盘前过滤;校验层容忍 null/全空项,其余必须结构完整
      const pathIds = new Set<string>()
      for (const [pathIndex, rawPath] of e.accessPaths.entries()) {
        if (rawPath === null || rawPath === undefined) continue
        if (typeof rawPath !== 'object' || Array.isArray(rawPath)) return `keyEvidence[${index}].accessPaths[${pathIndex}] 必须是对象`
        const pathId = String(rawPath.id ?? '').trim()
        const sourceType = String(rawPath.sourceType ?? '').trim()
        const sourceId = String(rawPath.sourceId ?? '').trim()
        const conditionText = String(rawPath.conditionText ?? '').trim()
        if (!pathId && !sourceType && !sourceId && !conditionText) continue
        if (!ACCESS_PATH_SOURCE_TYPES.includes(sourceType)) return `keyEvidence[${index}].accessPaths[${pathIndex}].sourceType 必须是 npc/location/item_combine`
        if (!sourceId) return `keyEvidence[${index}].accessPaths[${pathIndex}].sourceId 不能为空`
        if (!conditionText) return `keyEvidence[${index}].accessPaths[${pathIndex}].conditionText 不能为空`
        if (pathId) {
          if (pathIds.has(pathId)) return `keyEvidence[${index}].accessPaths 的 id 重复: ${pathId}`
          pathIds.add(pathId)
        }
      }
    }
  }
  if (t.minEvidenceFloor !== undefined && (!Number.isInteger(t.minEvidenceFloor) || t.minEvidenceFloor < 0)) return 'minEvidenceFloor 必须是非负整数'
  if (t.requiredEvidenceIds !== undefined && !Array.isArray(t.requiredEvidenceIds)) return 'requiredEvidenceIds 必须是数组'
  for (const ref of t.requiredEvidenceIds ?? []) {
    const id = String(ref ?? '').trim()
    if (id && !evidenceIds.has(id)) return `requiredEvidenceIds 引用了不存在的证据 ID: ${id}`
  }
  // 最小解法路径:可选(兼容旧档案/测试夹具);一旦提供必须能支撑「至少一条完整可玩解法」
  if (t.minimalSolutionPath !== undefined) {
    const solution = t.minimalSolutionPath
    if (!solution || typeof solution !== 'object' || Array.isArray(solution)) return 'minimalSolutionPath 必须是对象'
    if (!String(solution.description ?? '').trim()) return 'minimalSolutionPath.description 不能为空'
    if (!Array.isArray(solution.requiredEvidenceIds)) return 'minimalSolutionPath.requiredEvidenceIds 必须是数组'
    for (const ref of solution.requiredEvidenceIds) {
      const id = String(ref ?? '').trim()
      if (!id) return 'minimalSolutionPath.requiredEvidenceIds 不能包含空证据 ID'
      if (!evidenceIds.has(id)) return `minimalSolutionPath.requiredEvidenceIds 引用了不存在的证据 ID: ${id}`
    }
    if (solution.estimatedAp !== undefined) {
      if (typeof solution.estimatedAp !== 'number' || !Number.isFinite(solution.estimatedAp) || solution.estimatedAp <= 0) {
        return 'minimalSolutionPath.estimatedAp 必须是大于 0 的数字'
      }
    }
  }
  if (!Array.isArray(t.npcs)) return 'npcs 必须是数组(允许为空)'
  for (const n of t.npcs) {
    if (!n?.name?.trim() || !n?.identity?.trim()) return 'npcs 每个必须包含 name 与 identity'
  }
  // 形态相关:仅凶案必须能解释「是谁干的+怎么干的」
  if (t.caseType === 'murder') {
    if (!t.murderer?.identity?.trim() || !t.murderer?.motive?.trim()) return 'murder 形态必须提供 murderer(身份+动机)'
    if (!t.method?.trick?.trim()) return 'murder 形态必须提供 method.trick(手法机制)'
  }
  return null
}

/** 初始状态:主菜单(玩家点开始后才进入场景选择) */
export function createInitialState(): GameState {
  return {
    phase: 'lobby',
    difficulty: null,
    sceneOptions: [],
    caseName: '',
    sceneName: '',
    sceneDesc: '',
    ap: 5,
    maxAp: 5,
    negativeImpacts: 0,
    maxNegativeImpacts: 3,
    clues: [],
    suspicions: [],
    clueLinks: [],
    options: [],
    mindPalace: { mode: null, feedback: '', accuseAvailable: false },
    caseTruth: null,
    lastText: '',
    lastReasoning: null,
    lastAction: '',
    lastReward: null,
    lastWarning: null,
    easterEggs: [],
    scenePrompt: '',
    turnCount: 0,
    ending: null,
  }
}

/** 通用构建选项工具(指控入口由「推理复盘区」常驻提供,不占选项位) */
export function makeOptions(custom: Array<{ text: string; cost: number }>): GameOption[] {
  const base: GameOption[] = custom.map((o, i) => ({
    id: String.fromCharCode(65 + i), // A, B, C...
    kind: 'action',
    text: o.text,
    cost: o.cost,
  }))
  base.push(
    { id: 'free', kind: 'free', text: '✍️ 自由行动(描述你想做的事)', cost: 1 },
    { id: 'mind-palace', kind: 'mind-palace', text: '🧠 提交推理(整理思路,验证假说,不耗 AP)', cost: 0 },
    { id: 'switch-scene', kind: 'switch-scene', text: '🔄 切换场景(重置游戏)', cost: 0 },
  )
  return base
}

/** 统一结算入口 */
export function finishGame(state: GameState, ending: EndingInfo): GameState {
  return {
    ...state,
    phase: 'ended',
    ending,
    options: [],
    mindPalace: state.mindPalace,
  }
}

/** 每个工具执行后的「硬规则」检查:胜负边界由引擎保证,AI 无法绕过 */
export function enforceHardRules(state: GameState): GameState {
  // 硬规则 1:负面影响达到上限 → 社交失败(即时结算)
  if (state.negativeImpacts >= state.maxNegativeImpacts && state.phase === 'playing') {
    return finishGame(state, {
      result: 'social-fail',
      title: '社交失败',
      summary: '你的鲁莽行为让所有关键人物对你关上大门。调查无法继续,真相沉入黑暗。',
      stats: { turnCount: state.turnCount, cluesFound: state.clues.length, keyCluesFound: state.clues.filter((c) => c.isKey).length },
    })
  }
  return state
}
