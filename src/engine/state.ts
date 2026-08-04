/**
 * 状态机:工具调用的执行器
 * 所有游戏状态变更必须经过这里 —— 纯函数,不可变更新。
 * AI 的每个工具调用都会被解析成 { name, args },由 applyTool 执行并返回新状态。
 */

import type { GameState, ToolCall, ToolResult, Clue, Suspicion, ClueLink, GameOption, SceneOption, EndingInfo } from './types'
import { CLUE_ICONS, type ClueCategory, type Difficulty, type LinkRelation } from './types'

/** 简单自增 id 生成(保证同局内唯一) */
let seq = 0
const nextId = (prefix: string) => `${prefix}${++seq}${Date.now().toString(36)}`

/**
 * 真相结构校验(确定性代码,AI 无自评空间)
 * 最小完整集:形态无关字段必填;murder/mystery 额外要求凶手+手法;
 * 数量零强制——轻推理一条关键证据、一个角色也成立
 */
function validateTruth(t: import('./types').CaseTruth): string | null {
  if (!t || typeof t !== 'object') return '参数必须是对象'
  if (!t.caseType || !['murder', 'mystery', 'daily'].includes(t.caseType)) return 'caseType 必须是 murder/mystery/daily'
  if (!t.caseName?.trim()) return 'caseName 不能为空'
  if (!t.premise?.trim() || t.premise.trim().length < 5) return 'premise(核心谜题)不能为空或过短'
  if (!t.truth?.trim() || t.truth.trim().length < 10) return 'truth(真相解释)不能为空或过短'
  if (!Array.isArray(t.keyEvidence) || t.keyEvidence.length < 1) return 'keyEvidence 至少 1 条'
  for (const e of t.keyEvidence) {
    if (!e?.evidence?.trim() || !e?.pointsTo?.trim()) return 'keyEvidence 每条必须包含 evidence 与 pointsTo'
  }
  if (!Array.isArray(t.npcs) || t.npcs.length < 1) return 'npcs 至少 1 个'
  for (const n of t.npcs) {
    if (!n?.name?.trim() || !n?.identity?.trim()) return 'npcs 每个必须包含 name 与 identity'
  }
  // 形态相关:仅凶案必须能解释「是谁干的+怎么干的」;
  // mystery(悬疑谜案)允许无凶手(纯谜案,如鬼话/机关)——AI 曾因
  // mystery 被强制要求 murderer 而纠结(schema/校验与设计意图矛盾)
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
    mindPalace: { open: false, mode: null, feedback: '', accuseAvailable: false },
    caseTruth: null,
    lastText: '',
    lastReasoning: null,
    lastAction: '',
    lastReward: null,
    lastWarning: null,
    turnCount: 0,
    ending: null,
  }
}

/** 数字钳制到 [min, max] */
const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max)

/** 通用构建选项工具(指控入口由「推理复盘区」常驻提供,不占选项位) */
function makeOptions(custom: Array<{ text: string; cost: number }>): GameOption[] {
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

/** 每个工具执行后的「硬规则」检查:胜负边界由引擎保证,AI 无法绕过 */
function enforceHardRules(state: GameState): GameState {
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

/**
 * 回合收尾的 AP 耗尽检查(由 runTurn 在回合结束时调用)
 * 注意:必须在「最终 AP」上判定——若在工具中途检查,回合内先 spend_ap 扣到 0、
 * 随后 award_ap 加回来(1→0→2)会误触发「行动点已耗尽」弹窗且不撤销(实测 bug)
 */
export function checkApExhausted(state: GameState): GameState {
  if (state.ap <= 0 && state.phase === 'playing' && !state.mindPalace.accuseAvailable) {
    return {
      ...state,
      ap: 0,
      mindPalace: {
        ...state.mindPalace,
        accuseAvailable: true,
        // 文案按案件形态适配(凶案=指认凶手;无凶手=揭示真相)
        feedback:
          state.mindPalace.feedback ||
          (state.caseTruth?.murderer
            ? '行动点已耗尽。这是你的最后机会:请给出完整的推理(凶手 / 手法 / 决定性证据)。正确则胜利,错误则案件就此终结。'
            : '行动点已耗尽。这是你的最后机会:请给出完整的结论(真相 / 关键依据)。正确则胜利,错误则案件就此终结。'),
      },
    }
  }
  return state
}

/** 统一结算入口 */
function finishGame(state: GameState, ending: EndingInfo): GameState {
  return {
    ...state,
    phase: 'ended',
    ending,
    options: [],
    mindPalace: { ...state.mindPalace, open: false },
  }
}

/** 工具执行器表:name → 执行函数 */
export const executors: Record<
  string,
  (state: GameState, args: Record<string, unknown>) => { state: GameState; result: ToolResult }
> = {
  /**
   * 开局/切换场景:提供三个全新场景选项,并重置游戏状态
   */
  set_scene_options(state, args) {
    // 数组元素判空:AI 可能输出 [null, {...}](JSON schema 对多数提供商非强校验),
    // 不做防御会抛 TypeError 中断整个回合且残留残缺工具链(下回合 API 400)
    const list = args.options as Array<{ category?: string; name?: string; desc?: string } | null | undefined>
    if (!Array.isArray(list) || list.length < 3) {
      return { state, result: { ok: false, error: '必须提供至少 3 个场景选项' } }
    }
    const sceneOptions: SceneOption[] = list.slice(0, 3).map((o, i) => ({
      index: i + 1,
      category: String(o?.category ?? '悬疑'),
      name: String(o?.name ?? `场景 ${i + 1}`),
      desc: String(o?.desc ?? ''),
    }))
    return {
      // 场景选项就绪 → 进入场景选择(不能停留在 lobby)
      state: { ...createInitialState(), phase: 'scene-select', sceneOptions },
      result: { ok: true },
    }
  },

  /**
   * 玩家选定场景后:确认难度,进入游戏
   * 幂等:游戏已开始时重复调用直接放行,不重置状态
   */
  start_game(state, args) {
    if (state.phase === 'playing') {
      return { state, result: { ok: true } }
    }
    // 终局守卫:已结束的游戏不允许复活——否则 AI 在同一响应批次里
    // [accuse, start_game] 会撤销胜负、重置 AP/负面、导致结局不归档
    if (state.phase === 'ended') {
      return { state, result: { ok: false, error: '游戏已结束,不能重新开始' } }
    }
    const difficulty = String(args.difficulty ?? '')
    if (difficulty !== '简单' && difficulty !== '标准' && difficulty !== '困难') {
      return { state, result: { ok: false, error: '难度必须是 简单/标准/困难' } }
    }
    return {
      state: {
        ...state,
        phase: 'playing',
        difficulty: difficulty as Difficulty,
        ap: 5,
        negativeImpacts: 0,
        sceneName: String(args.sceneName ?? state.sceneName),
        sceneDesc: String(args.sceneDesc ?? state.sceneDesc),
      },
      result: { ok: true },
    }
  },

  /**
   * 更新当前场景(移动/环境变化)
   */
  set_scene(state, args) {
    return {
      state: {
        ...state,
        sceneName: String(args.name ?? state.sceneName),
        sceneDesc: String(args.desc ?? state.sceneDesc),
      },
      result: { ok: true },
    }
  },

  /**
   * 奖励行动点(触发 🎯 关键发现)
   * 同时自动登记一条「关键发现」线索(🔑)——防止 🎯 只出现在正文里回合结束就消失,
   * 玩家在状态栏也能看到这次关键突破
   */
  award_ap(state, args) {
    // NaN 兜底:AI 传非数值(如 'abc')时 Number()=NaN,clamp 对 NaN 不设防
    // (Math.min(Math.max(NaN,1),max) 恒 NaN)→ AP 永久变 NaN、耗尽机制失效。
    // 显式 Number.isFinite 兜底为 1
    const raw = Number(args.amount ?? 1)
    const amount = Number.isFinite(raw) ? clamp(raw, 1, state.maxAp - state.ap) : 1
    const reason = String(args.reason ?? '关键发现')
    const clue: Clue = {
      id: nextId('c'),
      category: '关键发现',
      text: reason,
      isKey: true,
      isNew: true,
    }
    return {
      state: {
        ...state,
        ap: state.ap + amount,
        // AP 已满时 clamp 得 0,不显示「+0 行动点」的尴尬提示(关键线索仍照常登记)
        lastReward: amount > 0 ? `🎯 关键发现!${reason} +${amount} 行动点` : `🎯 关键发现!${reason}`,
        clues: [...state.clues, clue],
      },
      result: { ok: true },
    }
  },

  /**
   * 添加线索(带分类图标)
   */
  add_clue(state, args) {
    const category = String(args.category ?? '物证') as ClueCategory
    if (!(category in CLUE_ICONS)) {
      return { state, result: { ok: false, error: `分类必须是:${Object.keys(CLUE_ICONS).join('/')}` } }
    }
    const clue: Clue = {
      id: nextId('c'),
      category,
      text: String(args.text ?? ''),
      isKey: Boolean(args.isKey),
      isNew: true,
    }
    if (!clue.text) return { state, result: { ok: false, error: '线索内容不能为空' } }
    return { state: { ...state, clues: [...state.clues, clue] }, result: { ok: true } }
  },

  /**
   * 添加疑点
   */
  add_suspicion(state, args) {
    const text = String(args.text ?? '')
    if (!text) return { state, result: { ok: false, error: '疑点内容不能为空' } }
    const suspicion: Suspicion = { id: nextId('s'), text, resolved: false, isNew: true }
    return { state: { ...state, suspicions: [...state.suspicions, suspicion] }, result: { ok: true } }
  },

  /**
   * 解决疑点(参数是疑点编号,来自状态快照 [1][2]...)
   */
  resolve_suspicion(state, args) {
    const index = Number(args.index) - 1
    const target = state.suspicions[index]
    if (!target) return { state, result: { ok: false, error: `疑点编号无效:${args.index}` } }
    const suspicions = state.suspicions.map((s, i) => (i === index ? { ...s, resolved: true, isNew: true } : s))
    return { state: { ...state, suspicions }, result: { ok: true } }
  },

  /**
   * 建立线索关系(参数是线索编号,来自状态快照 [1][2]...)
   */
  add_link(state, args) {
    const from = Number(args.from) - 1
    const to = Number(args.to) - 1
    if (!state.clues[from] || !state.clues[to]) {
      return { state, result: { ok: false, error: '线索编号无效,请检查状态快照中的编号' } }
    }
    const relation = String(args.relation ?? '→') as LinkRelation
    const link: ClueLink = {
      fromId: state.clues[from].id,
      toId: state.clues[to].id,
      relation,
      note: args.note ? String(args.note) : undefined,
      isNew: true,
    }
    // 同 from/to/relation 去重:AI 会重复调 add_link(实测同一对出现两次)
    if (state.clueLinks.some((l) => l.fromId === link.fromId && l.toId === link.toId && l.relation === link.relation)) {
      return { state, result: { ok: true, feedback: '该线索关系已存在,无需重复添加' } }
    }
    return { state: { ...state, clueLinks: [...state.clueLinks, link] }, result: { ok: true } }
  },

  /**
   * 负面影响 +1(触发 ⚠️)
   */
  add_negative_impact(state, args) {
    if (state.negativeImpacts >= state.maxNegativeImpacts) {
      return { state, result: { ok: false, error: '负面影响已达上限,无法继续叠加' } }
    }
    return {
      state: {
        ...state,
        negativeImpacts: state.negativeImpacts + 1,
        lastWarning: `⚠️ ${String(args.reason ?? '你的行为引发了不良后果')} 负面影响 +1`,
      },
      result: { ok: true },
    }
  },

  /**
   * 设置本轮行动选项(引擎自动追加固定选项)
   */
  set_options(state, args) {
    // 数组元素判空:AI 可能输出 null 元素,防御避免 TypeError 中断回合(同 set_scene_options)
    const list = args.options as Array<{ text?: string; cost?: number } | null | undefined>
    if (!Array.isArray(list) || list.length < 1) {
      return { state, result: { ok: false, error: '至少提供 1 个选项' } }
    }
    const custom = list.slice(0, 4).map((o) => {
      const c = Number(o?.cost ?? 1)
      return {
        text: String(o?.text ?? ''),
        // NaN 兜底:AI 传非数值 cost 时 Number()=NaN,clamp 对 NaN 不设防会变免费选项
        cost: Number.isFinite(c) ? clamp(c, 0, 1) : 1,
      }
    })
    if (custom.some((o) => !o.text)) return { state, result: { ok: false, error: '选项文本不能为空' } }
    return {
      state: { ...state, options: makeOptions(custom) },
      result: { ok: true },
    }
  },

  /**
   * 真相预生成:提交本局案件真相(权威设定)
   * 校验 = 最小完整集:形态无关字段必填,数量零强制;
   * 形态相关字段按 caseType 要求(murder/mystery 需凶手+手法,daily 可无)
   */
  save_case_outline(state, args) {
    const t = args as unknown as import('./types').CaseTruth
    const err = validateTruth(t)
    if (err) return { state, result: { ok: false, error: `真相结构不完整: ${err}` } }
    // 结构修补:AI 输出的 timeline 条目可能缺 keyBeats(实测触发「Cannot read
    // properties of undefined (reading 'join')」崩溃)——最小完整集校验不管
    // 可选字段结构,落盘前规范化,导演备忘录构建永远安全
    const safeTruth = {
      ...t,
      timeline: Array.isArray(t.timeline)
        ? t.timeline.map((s) => ({
            ...s,
            phase: String(s?.phase ?? '推进'),
            goal: String(s?.goal ?? ''),
            keyBeats: Array.isArray(s?.keyBeats) ? s.keyBeats.map(String) : [],
          }))
        : t.timeline,
    }
    return { state: { ...state, caseTruth: safeTruth }, result: { ok: true, feedback: '真相已接收并锁定,本局所有回合按此演绎。' } }
  },

  /**
   * 思维殿堂反馈(玩家提交假说后 AI 的判定)
   */
  feedback_mind_palace(state, args) {
    const mode = String(args.mode ?? 'guide')
    if (mode !== 'guide' && mode !== 'correct' && mode !== 'complete') {
      return { state, result: { ok: false, error: 'mode 必须是 guide/correct/complete' } }
    }
    return {
      state: {
        ...state,
        mindPalace: {
          open: true,
          mode,
          feedback: String(args.feedback ?? ''),
          accuseAvailable: mode === 'complete' || state.mindPalace.accuseAvailable,
        },
      },
      result: { ok: true },
    }
  },

  /**
   * 最终指控结果:成功 → 胜利,失败 → 失败
   */
  accuse(state, args) {
    const success = args.result === 'success'
    const summary = String(args.summary ?? '')
    const keyClues = state.clues.filter((c) => c.isKey).length
    return {
      state: finishGame(state, {
        result: success ? 'win' : 'lose',
        title: success ? '真相大白' : '指认失败',
        summary,
        stats: { turnCount: state.turnCount, cluesFound: state.clues.length, keyCluesFound: keyClues },
      }),
      result: { ok: true },
    }
  },

  /**
   * 主动结束游戏(如玩家放弃/直接揭示真相)
   */
  end_game(state, args) {
    const result = String(args.result ?? 'lose')
    if (result !== 'win' && result !== 'lose') {
      return { state, result: { ok: false, error: 'result 必须是 win/lose' } }
    }
    return {
      state: finishGame(state, {
        result,
        title: result === 'win' ? '真相大白' : '调查终止',
        summary: String(args.summary ?? ''),
        stats: {
          turnCount: state.turnCount,
          cluesFound: state.clues.length,
          keyCluesFound: state.clues.filter((c) => c.isKey).length,
        },
      }),
      result: { ok: true },
    }
  },
}

/** 入口:执行工具调用 + 硬规则检查 */
export function applyTool(state: GameState, call: ToolCall): { state: GameState; result: ToolResult } {
  const executor = executors[call.name]
  if (!executor) return { state, result: { ok: false, error: `未知工具:${call.name}` } }
  const { state: next, result } = executor(state, call.args)
  if (!result.ok) return { state, result }
  return { state: enforceHardRules(next), result }
}

/**
 * 回合结束收尾:清除本轮临时标记(🔔 新增、🎯 奖励、⚠️ 警告)
 * isNew 语义 = 「本轮新增」——每回合清除,高亮只属于当轮
 * (用户确认:高亮持续到下一批会让玩家分不清新旧)。
 * 注意:lastReward/lastWarning 保留到下一回合开始才清(由 store 的 wrap 清),
 * 否则回放/归档的历史条目永远拿不到当轮的奖励与警告(实测 reward 恒为 null)
 */
export function clearTurnFlags(state: GameState): GameState {
  return {
    ...state,
    clues: state.clues.map((c) => ({ ...c, isNew: false })),
    suspicions: state.suspicions.map((s) => ({ ...s, isNew: false })),
    clueLinks: state.clueLinks.map((l) => ({ ...l, isNew: false })),
  }
}
