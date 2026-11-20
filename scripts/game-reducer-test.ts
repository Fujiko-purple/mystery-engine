/**
 * V4 状态归约 + 六工具契约确定性测试（纯逻辑，不调 API、不碰网络）
 * 运行：npx tsx scripts/v4-reducer-test.ts
 *
 * 覆盖：
 * - 没有 AP 字段；开局原子写入 phase/options/首批证据/笔记/疑点/地点
 * - 证据 ID 校验与去重、笔记去重、疑点新增/解决、links 可见性
 * - NPC 合法 ID / 态度 / trust-hostility 夹取；单个 NPC 翻脸不结束
 * - risk 整数 -1..1、clamp、触顶 social_fail
 * - 场景移动直连校验、visited 更新
 * - 思维殿堂不推进 turnCount / 不结束
 * - 终局裁决 cited 必须已发现、minEvidenceFloor 硬边界、强制 lose_insufficient
 * - clearTurnFlags 只清 isNew；所有函数不修改入参
 * - 六工具名称/阶段白名单/关键 Schema 字段
 */

import type { CaseBlueprint, KeyEvidence } from '../src/game/domain/blueprint'
import type { GameState } from '../src/game/domain/state'
import {
  GAME_PHASES,
  createInitialGameState,
} from '../src/game/domain/state'
import type { TurnContext, VerdictInput, StartGameInput } from '../src/game/engine/state-reducer'
import {
  StateReducerError,
  applyAccusationCaseClosed,
  applyFailedAccusation,
  applyMindPalace,
  applyStartGame,
  applyTurnPatch,
  applyVerdict,
  clearTurnFlags,
  endingCopyFor,
} from '../src/game/engine/state-reducer'
import type { JsonSchema } from '../src/game/engine/tool-defs'
import { fallbackOptions, guardOptions } from '../src/game/engine/options-guard'
import {
  ACCUSATION_REBOUND_TOOL,
  STAGE_TOOL_WHITELIST,
  TOOL_DEFS,
  TOOL_NAMES,
  getStageToolDefs,
  getStageTools,
  getToolDef,
  isToolAllowed,
} from '../src/game/engine/tool-defs'

let pass = 0
let fail = 0

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++
    console.log('  ✅ ' + label)
  } else {
    fail++
    console.log('  ❌ ' + label + (detail ? '  ' + detail : ''))
  }
}

function hasKey(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) {
      const child = (value as Record<string, unknown>)[key]
      if (child && typeof child === 'object' && !Object.isFrozen(child)) deepFreeze(child)
    }
  }
  return value
}

function expectThrows(label: string, fn: () => unknown, code?: StateReducerError['code']): void {
  try {
    fn()
    check(label, false, '没有抛出异常')
  } catch (error) {
    const hit = error instanceof StateReducerError
    check(label, hit && (!code || error.code === code), hit ? 'code=' + error.code : String(error))
  }
}

/* ------------------------------------------------------------------ */
/* 蓝图 / 初始状态                                                     */
/* ------------------------------------------------------------------ */

function evidence(id: string, title: string, isRedHerring = false): KeyEvidence {
  return {
    id,
    title,
    category: isRedHerring ? '矛盾' : '物证',
    evidence: title + '的事实内容',
    pointsTo: title + '指向的推论',
    isRedHerring,
    accessPaths: [
      {
        id: 'ap-' + id,
        sourceType: 'location',
        sourceId: 'loc-1',
        conditionText: '调查' + title,
        ...(id === 'ev-1' ? { requiredLocationId: 'loc-1' } : { allowProxy: true }),
      },
    ],
  }
}

function makeBlueprint(overrides: Partial<CaseBlueprint> = {}): CaseBlueprint {
  return {
    caseId: 'case-reducer',
    caseType: 'murder',
    caseName: '雾港归帆',
    scale: 'standard',
    uiTerminology: {
      actionLabel: '最终指控',
      targetLabel: '指认凶手',
      conclusionLabel: '作案手法与动机',
    },
    premise: {
      sceneName: '灯塔客厅',
      sceneDesc: '海雾漫进窗缝，壁炉只剩灰。',
      openingHook: '守塔人昨夜没有回港。',
      initialLocationId: 'loc-1',
    },
    worldTruth: {
      summary: '守塔人伪造失踪，掩盖旧案。',
      coreMechanism: '借退潮从维修梯离塔',
      motiveOrRootCause: '掩盖十年前沉船',
      timeline: [{ time: '昨夜 23:00', event: '熄灭灯塔', actors: ['沈望'] }],
    },
    locations: [
      {
        id: 'loc-1',
        name: '灯塔客厅',
        publicDesc: '旧木桌与值夜表。',
        hiddenDetails: '桌底有盐霜',
        connectedIds: ['loc-2'],
      },
      {
        id: 'loc-2',
        name: '灯塔顶层',
        publicDesc: '透镜在风里轻震。',
        hiddenDetails: '透镜边缘有划痕',
        connectedIds: ['loc-1'],
      },
      {
        id: 'loc-3',
        name: '潮汐洞',
        publicDesc: '潮水刚退。',
        hiddenDetails: '洞壁有鞋印',
        connectedIds: ['loc-2'],
      },
    ],
    npcs: [
      {
        id: 'npc-1',
        name: '沈望',
        publicIdentity: '灯塔守望人',
        initialLocationId: 'loc-1',
        personality: { traits: ['克制', '护短'], speechStyle: '短句', valuesAndFears: '怕旧案被翻出' },
        secret: '他当晚离岗',
        knowledgeScope: '知道灯塔结构',
        initialAttitude: 'cooperative',
        pressureRule: { calm: '配合', pressed: '回避', exposed: '沉默', wronglyAccused: '冷脸' },
        relationships: [{ targetNpcId: 'npc-2', relation: '旧同事', attitudeNote: '客气' }],
      },
      {
        id: 'npc-2',
        name: '林潮',
        publicIdentity: '渔港船工',
        initialLocationId: 'loc-2',
        personality: { traits: ['絮叨'], speechStyle: '一句话三件事', valuesAndFears: '怕失业' },
        secret: '看见有人下塔',
        knowledgeScope: '只知道自己的班次',
        initialAttitude: 'guarded',
        pressureRule: { calm: '絮叨', pressed: '结巴', exposed: '低头', wronglyAccused: '辩解' },
        relationships: [],
      },
    ],
    keyEvidence: [
      evidence('ev-1', '撕裂的航海日志'),
      evidence('ev-2', '潮汐洞的鞋印'),
      evidence('ev-3', '厨房湿脚印', true),
    ],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['无据污蔑', '暴力威胁'] },
    verdictSpec: {
      target: '沈望',
      coreConclusion: '他借退潮离塔',
      validProofPaths: [{ description: '日志+鞋印', requiredEvidenceIds: ['ev-1', 'ev-2'] }],
      minEvidenceFloor: 2,
    },
    tropeFingerprint: { settingTag: '灯塔', mechanismTag: '退潮', twistTag: '旧案' },
    ...overrides,
  }
}

const blueprint = makeBlueprint()
const initial = createInitialGameState(blueprint, '标准')

const startInput: StartGameInput = {
  body: '海雾贴着窗缝爬进来，你在值班桌前停下。',
  options: ['检查值班桌', '询问沈望'],
  unlockedEvidenceIds: ['ev-1'],
  notes: [{ category: '观察', text: '桌角有一小撮盐粒' }],
  suspicions: [{ text: '值班簿最后一页去哪了？' }],
}
const started = applyStartGame(initial, blueprint, startInput)

function turnContext(turnNumber: number, playerAction = '检查抽屉'): TurnContext {
  return { turnId: 'turn-' + turnNumber, turnNumber, playerAction }
}

function successfulTurn(): GameState {
  return applyTurnPatch(
    started,
    blueprint,
    {
      body: '你拉开抽屉，翻到一页被撕下的航海日志。',
      options: ['去灯塔顶层', '回值班桌继续翻找', '询问林潮'],
      unlockedEvidenceIds: ['ev-2', 'ev-1'],
      notes: [
        { category: '观察', text: '桌角有一小撮盐粒' },
        { category: '环境', text: '窗外有一盏渔火' },
      ],
      suspicions: [{ text: '鞋印是谁留下的？' }],
      resolvedSuspicions: [{ idOrText: '值班簿最后一页去哪了？', resolutionNote: '抽屉里找到残页' }],
      links: [
        { fromId: 'ev-1', toId: started.notes[0].id, relation: '支撑', note: '时间对不上' },
      ],
      npcDeltas: [
        { npcId: 'npc-1', attitude: 'hostile', reason: '被无端指责' },
      ],
      riskDelta: { delta: 0, reason: '' },
      sceneLocationId: 'loc-2',
    },
    turnContext(1),
  )
}

/* ------------------------------------------------------------------ */
/* 测试                                                                */
/* ------------------------------------------------------------------ */

function main(): void {
  console.log('========== V4 状态归约 / 六工具测试 ==========\n')

  console.log('── 1. applyStartGame ──')
  check('开局 phase=playing', started.phase === 'playing')
  check('开局 turnCount=0', started.turnCount === 0)
  check('开局 lastText=body', started.lastText === startInput.body)
  check('开局 options 写入', started.options.length === 2 && started.options[1] === '询问沈望')
  check('开局首批证据写入', started.discoveredEvidence['ev-1']?.title === '撕裂的航海日志')
  check('开局笔记写入', started.notes.length === 1 && started.notes[0].isNew === true)
  check('开局疑点写入', started.suspicions.length === 1 && started.suspicions[0].resolved === false)
  check('开局 currentLocationId=loc-1', started.currentLocationId === 'loc-1')
  check('开局 visited 含初始地点', started.visitedLocationIds.includes('loc-1'))
  check('开局 npcStates 初始化 2 个', Object.keys(started.npcStates).length === 2)
  check('同地点 NPC 标记已接触', started.npcStates['npc-1'].met === true)
  check('异地点 NPC 未标记已接触', started.npcStates['npc-2'].met === false)
  check('state 没有 ap 字段', !hasKey(started, 'ap') && !hasKey(started, 'maxAp'))
  check('phase 枚举没有 final-call', !GAME_PHASES.includes('final-call' as never))
  check('开局 risk=0 / maxRisk=3', started.risk === 0 && started.maxRisk === 3)
  check('applyStartGame 不修改入参', initial.discoveredEvidence['ev-1'] === undefined && initial.notes.length === 0)

  expectThrows(
    '开局非法证据 ID 被拒绝',
    () => applyStartGame(initial, blueprint, { ...startInput, unlockedEvidenceIds: ['ev-404'] }),
    'invalid_evidence_id',
  )
  expectThrows(
    '开局非法地点被拒绝',
    () => applyStartGame(initial, blueprint, { ...startInput, sceneLocationId: 'loc-404' }),
    'invalid_scene_location',
  )
  expectThrows(
    '开局 options 超过 4 条被拒绝',
    () => applyStartGame(initial, blueprint, { ...startInput, options: ['a', 'b', 'c', 'd', 'e'] }),
    'invalid_options',
  )
  expectThrows(
    '开局空 body 被拒绝',
    () => applyStartGame(initial, blueprint, { ...startInput, body: '   ' }),
    'invalid_body',
  )
  expectThrows(
    '开局 sceneImage 超过 200 字被拒绝',
    () => applyStartGame(initial, blueprint, { ...startInput, sceneImage: '图'.repeat(201) }),
    'invalid_scene_image',
  )

  const zeroNpcBlueprint = makeBlueprint({ npcs: [] })
  const zeroNpcStarted = applyStartGame(createInitialGameState(zeroNpcBlueprint, '简单'), zeroNpcBlueprint, {
    body: '房间里只有一台老式录音机。',
    options: ['按下播放键'],
  })
  check('0 NPC 案件可开局', Object.keys(zeroNpcStarted.npcStates).length === 0)
  check('0 NPC 案件 phase 正常', zeroNpcStarted.phase === 'playing')

  console.log('\n── 2. applyTurnPatch 原子应用 ──')
  const turn1 = successfulTurn()
  check('回合 lastText 更新', turn1.lastText === '你拉开抽屉，翻到一页被撕下的航海日志。')
  check('回合 turnCount 更新', turn1.turnCount === 1)
  check('回合 lastAction 来自 ctx.playerAction', turn1.lastAction === '检查抽屉')
  check('回合 options 更新', turn1.options.length === 3 && turn1.options[0] === '去灯塔顶层')
  check('回合新增证据 ev-2', turn1.discoveredEvidence['ev-2']?.title === '潮汐洞的鞋印')
  check('重复解锁 ev-1 合并 sources', turn1.discoveredEvidence['ev-1']?.sources.length === 2)
  check('重复笔记文本被去重', turn1.notes.length === 2)
  check('新笔记 category 写入', turn1.notes.some((note) => note.category === '环境'))
  check('新疑点写入', turn1.suspicions.some((suspicion) => suspicion.text === '鞋印是谁留下的？'))
  check(
    '疑点按原文解决',
    turn1.suspicions.some(
      (suspicion) => suspicion.text === '值班簿最后一页去哪了？' && suspicion.resolved === true,
    ),
  )
  check('links 写入证据-笔记关系', turn1.links.length === 1 && turn1.links[0].relation === '支撑')
  check('NPC 态度可变为 hostile', turn1.npcStates['npc-1'].attitude === 'hostile')
  check('NPC 翻脸不结束游戏', turn1.phase === 'playing' && turn1.ending === null)
  check('移动到 loc-2', turn1.currentLocationId === 'loc-2')
  check('移动后 sceneName 跟随地点', turn1.sceneName === '灯塔顶层')
  check('移动后 visited 追加', turn1.visitedLocationIds.includes('loc-2'))
  check('移动后目的地 NPC 标记已接触', turn1.npcStates['npc-2'].met === true)
  check('risk 仍为 0', turn1.risk === 0)
  check('applyTurnPatch 不修改入参', started.turnCount === 0 && started.discoveredEvidence['ev-2'] === undefined)
  check('applyTurnPatch 不修改入参 NPC', started.npcStates['npc-1'].attitude === 'cooperative')

  expectThrows(
    '回合非法证据 ID 被拒绝',
    () => applyTurnPatch(started, blueprint, { unlockedEvidenceIds: ['ev-404'] }, turnContext(1)),
    'invalid_evidence_id',
  )
  expectThrows(
    '回合非法链接被拒绝',
    () => applyTurnPatch(started, blueprint, { links: [{ fromId: 'ev-1', toId: 'note-404', relation: '关联' }] }, turnContext(1)),
    'invalid_link',
  )
  expectThrows(
    '回合未知疑点被拒绝',
    () => applyTurnPatch(started, blueprint, { resolvedSuspicions: [{ idOrText: '不存在的疑点' }] }, turnContext(1)),
    'unknown_suspicion',
  )
  expectThrows(
    '回合未知 NPC 被拒绝',
    () => applyTurnPatch(started, blueprint, { npcDeltas: [{ npcId: 'npc-404' }] }, turnContext(1)),
    'invalid_npc',
  )
  const movedNpc = applyTurnPatch(started, blueprint, {
    npcDeltas: [{ npcId: 'npc-1', locationId: 'loc-2', reason: '沈望上了顶层' }],
  }, turnContext(1))
  check('npcDeltas.locationId 更新 NPC 位置', movedNpc.npcStates['npc-1']?.locationId === 'loc-2')
  expectThrows(
    'npcDeltas.locationId 必须存在',
    () => applyTurnPatch(started, blueprint, { npcDeltas: [{ npcId: 'npc-1', locationId: 'loc-404' }] }, turnContext(1)),
    'invalid_npc_delta',
  )
  expectThrows(
    '回合非法态度被拒绝',
    () => applyTurnPatch(started, blueprint, { npcDeltas: [{ npcId: 'npc-1', attitude: 'furious' as never }] }, turnContext(1)),
    'invalid_attitude',
  )
  expectThrows(
    '回合不可直达地点被拒绝',
    () => applyTurnPatch(started, blueprint, { sceneLocationId: 'loc-3' }, turnContext(1)),
    'unreachable_location',
  )
  expectThrows(
    '回合 options 超过 4 条被拒绝',
    () => applyTurnPatch(started, blueprint, { options: ['a', 'b', 'c', 'd', 'e'] }, turnContext(1)),
    'invalid_options',
  )
  expectThrows(
    '回合空 body 被拒绝',
    () => applyTurnPatch(started, blueprint, { body: '   ' }, turnContext(1)),
    'invalid_body',
  )
  expectThrows(
    '回合非法 turnNumber 被拒绝',
    () => applyTurnPatch(started, blueprint, {}, { turnId: 'turn-x', turnNumber: -1 }),
    'invalid_turn',
  )
  expectThrows(
    '回合空 turnId 被拒绝',
    () => applyTurnPatch(started, blueprint, {}, { turnId: '   ', turnNumber: 1 }),
    'invalid_turn',
  )

  const frozen = deepFreeze(clone(started))
  const frozenSnapshot = JSON.stringify(frozen)
  const frozenTurn = applyTurnPatch(frozen, clone(blueprint), { body: '在冻结状态上提交' }, turnContext(1))
  check('冻结入参上仍可成功归约', frozenTurn.turnCount === 1 && frozenTurn.lastText === '在冻结状态上提交')
  check('成功归约后冻结入参完全未变', JSON.stringify(frozen) === frozenSnapshot)

  console.log('\n── 2b. accessPaths 物理/在场 gate ──')
  const gatedBlueprint = makeBlueprint({
    keyEvidence: [
      {
        ...blueprint.keyEvidence[0],
        accessPaths: [{
          id: 'ap-gated',
          sourceType: 'location',
          sourceId: 'loc-2',
          conditionText: '在灯塔顶层查看日志',
          requiredLocationId: 'loc-2',
        }],
      },
      blueprint.keyEvidence[1],
      blueprint.keyEvidence[2],
    ],
  })
  const gatedStart = applyStartGame(createInitialGameState(gatedBlueprint, '标准'), gatedBlueprint, {
    body: '海雾贴着窗缝爬进来。',
    options: ['在客厅查看'],
    unlockedEvidenceIds: [],
  })
  expectThrows(
    '不在地点不能解锁纯物理证据',
    () => applyTurnPatch(gatedStart, gatedBlueprint, { unlockedEvidenceIds: ['ev-1'] }, turnContext(1)),
    'evidence_locked',
  )
  const gatedMove = applyTurnPatch(gatedStart, gatedBlueprint, {
    unlockedEvidenceIds: ['ev-1'],
    sceneLocationId: 'loc-2',
    options: ['继续查看'],
  }, turnContext(1))
  check('到达 requiredLocationId 后可解锁', Boolean(gatedMove.discoveredEvidence['ev-1']))

  console.log('\n── 2c. 结局文案按题材/人数适配 ──')
  check('0 NPC 不再叫社交崩盘', endingCopyFor('daily', 0, 'social_fail').title === '现场失控')
  check('日常案风险触顶不叫社交崩盘', endingCopyFor('daily', 2, 'social_fail').title === '调查中断')
  check('凶案仍保留社交崩盘', endingCopyFor('murder', 2, 'social_fail').title === '社交崩盘')
  check('日常失败结论不用指认', endingCopyFor('daily', 1, 'lose_wrong_target').title === '结论有误')

  console.log('\n── 3. Risk / social_fail ──')
  const risk1 = applyTurnPatch(started, blueprint, { riskDelta: { delta: 1, reason: '威胁船工' } }, turnContext(1))
  check('riskDelta=1 累加', risk1.risk === 1)
  check('risk 未触顶不结束', risk1.phase === 'playing' && risk1.ending === null)
  check('risk 原因写入 lastRiskReason', risk1.lastRiskReason === '威胁船工')
  const risk2 = applyTurnPatch(risk1, blueprint, { riskDelta: 1 }, turnContext(2))
  const risk3 = applyTurnPatch(risk2, blueprint, { riskDelta: { delta: 1, reason: '破坏现场' } }, turnContext(3))
  check('risk 到上限进入 ended', risk3.phase === 'ended')
  check('risk 触顶 outcome=social_fail', risk3.ending?.outcome === 'social_fail')
  check('social_fail 标题正确', risk3.ending?.title === '社交崩盘')
  check('social_fail epilogueText 可空', risk3.ending?.epilogueText === '')
  check('social_fail 清空 options', risk3.options.length === 0)
  expectThrows(
    '已结束状态不能再提交回合',
    () => applyTurnPatch(risk3, blueprint, {}, turnContext(4)),
    'invalid_phase',
  )
  expectThrows(
    'riskDelta=-1 被拒绝（Risk 不可降）',
    () => applyTurnPatch(risk2, blueprint, { riskDelta: -1 }, turnContext(3)),
    'invalid_risk_delta',
  )
  expectThrows(
    'riskDelta=0.5 被拒绝',
    () => applyTurnPatch(started, blueprint, { riskDelta: { delta: 0.5 } }, turnContext(1)),
    'invalid_risk_delta',
  )
  expectThrows(
    'riskDelta=2 被拒绝',
    () => applyTurnPatch(started, blueprint, { riskDelta: { delta: 2 } }, turnContext(1)),
    'invalid_risk_delta',
  )
  expectThrows(
    'riskDelta=-2 被拒绝',
    () => applyTurnPatch(started, blueprint, { riskDelta: -2 }, turnContext(1)),
    'invalid_risk_delta',
  )
  const riskFlat = applyTurnPatch(started, blueprint, { riskDelta: 0 }, turnContext(1))
  check('riskDelta=0 不结束', riskFlat.phase === 'playing' && riskFlat.risk === 0)

  console.log('\n── 4. applyMindPalace ──')
  const palace = applyMindPalace(started, {
    mode: 'guide',
    feedback: '先把时间线排出来。',
    turnId: 'reason-1',
    hypothesis: '沈望在隐瞒什么',
  })
  check('mindPalace mode 写入', palace.mindPalace.mode === 'guide')
  check('mindPalace feedback 写入', palace.mindPalace.feedback === '先把时间线排出来。')
  check('mindPalace history 追加', palace.mindPalace.history.length === 1)
  check('mindPalace history 保存假说', palace.mindPalace.history[0].hypothesis === '沈望在隐瞒什么')
  check('mindPalace 不推进 turnCount', palace.turnCount === started.turnCount)
  check('mindPalace 不结束游戏', palace.phase === 'playing' && palace.ending === null)
  check('mindPalace 不修改入参', started.mindPalace.history.length === 0)
  expectThrows(
    'mindPalace 非法 mode 被拒绝',
    () => applyMindPalace(started, { mode: 'bogus' as never, feedback: 'x', turnId: 'r', hypothesis: 'h' }),
    'invalid_verdict',
  )
  expectThrows(
    'mindPalace 空 feedback 被拒绝',
    () => applyMindPalace(started, { mode: 'guide', feedback: '  ', turnId: 'r', hypothesis: 'h' }),
    'invalid_verdict',
  )
  expectThrows(
    '已结束状态不能推理复盘',
    () => applyMindPalace(risk3, { mode: 'guide', feedback: 'x', turnId: 'r', hypothesis: 'h' }),
    'invalid_phase',
  )

  console.log('\n── 5. applyVerdict 硬边界 ──')
  const winInput: VerdictInput = {
    outcome: 'win',
    summary: '你还原了完整真相。',
    citedEvidenceIds: ['ev-1', 'ev-2', 'ev-1'],
    missingEvidenceIds: ['ev-3', 'ev-404'],
    epilogueText: '潮声退去，灯塔重新亮起。',
  }
  const winState = applyVerdict(turn1, blueprint, winInput)
  check('win 结局 phase=ended', winState.phase === 'ended')
  check('win outcome=win', winState.ending?.outcome === 'win')
  check('win 标题为真相大白', winState.ending?.title === '真相大白')
  check('win summary 写入', winState.ending?.summary === '你还原了完整真相。')
  check('win epilogueText 写入', winState.ending?.epilogueText === '潮声退去，灯塔重新亮起。')
  check('missingEvidence 过滤未知 ID', winState.ending?.missedEvidenceIds.length === 1 && winState.ending?.missedEvidenceIds[0] === 'ev-3')
  check('win 清空 options', winState.options.length === 0)
  check('applyVerdict 不修改入参', turn1.phase === 'playing' && turn1.ending === null)

  const insufficient = applyVerdict(started, blueprint, {
    outcome: 'win',
    summary: '我觉得是沈望。',
    citedEvidenceIds: ['ev-1'],
  })
  check('证据数低于 floor 强制 lose_insufficient', insufficient.ending?.outcome === 'lose_insufficient')
  check('强制失败 phase=ended', insufficient.phase === 'ended')
  check('强制失败标题为证据不足', insufficient.ending?.title === '证据不足')

  const unknownCited = applyVerdict(turn1, blueprint, {
    outcome: 'win',
    summary: '我引用不存在的证据。',
    citedEvidenceIds: ['ev-1', 'ev-999'],
  })
  check('引用未发现证据强制 lose_insufficient', unknownCited.ending?.outcome === 'lose_insufficient')

  const unrelatedCited = applyVerdict(turn1, blueprint, {
    outcome: 'win',
    summary: '我引用了两条证据，但没有覆盖合法路径。',
    citedEvidenceIds: ['ev-1', 'ev-3'],
  })
  check('引用无关/误导证据凑数不能 win', unrelatedCited.ending?.outcome === 'lose_insufficient')

  const wrongTarget = applyVerdict(turn1, blueprint, {
    outcome: 'lose_wrong_target',
    summary: '你指认了林潮。',
    citedEvidenceIds: ['ev-1', 'ev-2'],
  })
  check('证据成立时保留 lose_wrong_target', wrongTarget.ending?.outcome === 'lose_wrong_target')
  check('lose_wrong_target 使用中性标题', wrongTarget.ending?.title === '结论有误')

  const social = applyVerdict(turn1, blueprint, {
    outcome: 'social_fail',
    summary: '你被逐出灯塔。',
    citedEvidenceIds: [],
  })
  check('applyVerdict 接受 social_fail', social.ending?.outcome === 'social_fail')

  const zeroFloorBlueprint = makeBlueprint({
    verdictSpec: { target: '沈望', coreConclusion: '真相', validProofPaths: [], minEvidenceFloor: 0 },
  })
  const zeroFloorState = applyStartGame(createInitialGameState(zeroFloorBlueprint, '简单'), zeroFloorBlueprint, {
    body: '开场',
    options: ['观察'],
  })
  const zeroFloorWin = applyVerdict(zeroFloorState, zeroFloorBlueprint, {
    outcome: 'win',
    summary: '直觉指认。',
    citedEvidenceIds: [],
  })
  check('floor=0 也硬拦截零引用盲猜', zeroFloorWin.ending?.outcome === 'lose_insufficient')

  expectThrows(
    '已结束状态不能重复裁决',
    () => applyVerdict(winState, blueprint, { outcome: 'win', summary: '再来一次' }),
    'invalid_phase',
  )
  expectThrows(
    '非法 outcome 被拒绝',
    () => applyVerdict(turn1, blueprint, { outcome: 'bogus' as never, summary: 'x' }),
    'invalid_verdict',
  )

  console.log('\n── 5b. 指认失败回弹纯函数 ──')
  const failedOnce = applyFailedAccusation(turn1)
  check('applyFailedAccusation 只加失败次数', failedOnce.failedAccusationCount === 1)
  check('applyFailedAccusation 不改 risk', failedOnce.risk === turn1.risk)
  check('applyFailedAccusation 不改 turnCount', failedOnce.turnCount === turn1.turnCount)
  check('applyFailedAccusation 不结束游戏', failedOnce.phase === 'playing' && failedOnce.ending === null)
  check('applyFailedAccusation 不修改入参', turn1.failedAccusationCount === 0)
  expectThrows(
    '已结束状态不能记录指认失败',
    () => applyFailedAccusation(winState),
    'invalid_phase',
  )

  const caseClosed = applyAccusationCaseClosed(turn1, blueprint)
  check('case_closed 落 lose_wrong_target', caseClosed.ending?.outcome === 'lose_wrong_target')
  check('case_closed phase=ended', caseClosed.phase === 'ended')
  check('case_closed 清空 options', caseClosed.options.length === 0)
  check(
    'case_closed 使用中性 summary',
    caseClosed.ending?.summary === endingCopyFor(blueprint.caseType, blueprint.npcs.length, 'lose_wrong_target').summary,
  )
  expectThrows(
    'case_closed 不能重复结案',
    () => applyAccusationCaseClosed(caseClosed, blueprint),
    'invalid_phase',
  )

  const leakyFailure = applyVerdict(turn1, blueprint, {
    outcome: 'lose_wrong_target',
    summary: '真凶是林潮，你漏掉了 ev-3。',
    citedEvidenceIds: ['ev-1', 'ev-2'],
  })
  check('失败结局不写入 judge.reason', leakyFailure.ending?.summary.includes('林潮') === false)
  check(
    '失败结局 summary 用中性文案',
    leakyFailure.ending?.summary === endingCopyFor(blueprint.caseType, blueprint.npcs.length, 'lose_wrong_target').summary,
  )

  console.log('\n── 6. clearTurnFlags ──')
  const cleared = clearTurnFlags(turn1)
  check('clearTurnFlags 清证据 isNew', Object.values(cleared.discoveredEvidence).every((item) => item.isNew === false))
  check('clearTurnFlags 清笔记 isNew', cleared.notes.every((item) => item.isNew === false))
  check('clearTurnFlags 清疑点 isNew', cleared.suspicions.every((item) => item.isNew === false))
  check('clearTurnFlags 清 links isNew', cleared.links.every((item) => item.isNew === false))
  check('clearTurnFlags 不改 turnCount', cleared.turnCount === turn1.turnCount)
  check('clearTurnFlags 不改 phase', cleared.phase === turn1.phase)
  check('clearTurnFlags 不修改入参', turn1.discoveredEvidence['ev-2'].isNew === true)

  console.log('\n── 7. 六工具契约 ──')
  check('TOOL_NAMES 恰好 6 个', TOOL_NAMES.length === 6)
  check('TOOL_DEFS 恰好 6 个', TOOL_DEFS.length === 6)
  check('工具名无重复', new Set(TOOL_NAMES).size === 6)
  check('工具定义 name 与 TOOL_NAMES 一致', TOOL_DEFS.every((tool) => (TOOL_NAMES as readonly string[]).includes(tool.function.name)))
  check('所有工具均为 function 类型', TOOL_DEFS.every((tool) => tool.type === 'function'))
  check('scene_generate 只允许 set_scene_options', getStageTools('scene_generate').join(',') === 'set_scene_options')
  check('truth_generate 只允许 save_case_outline', getStageTools('truth_generate').join(',') === 'save_case_outline')
  check('truth_revise 只允许 save_case_outline', getStageTools('truth_revise').join(',') === 'save_case_outline')
  check('opening 只允许 start_game', getStageTools('opening').join(',') === 'start_game')
  check('turn 只允许 submit_turn', getStageTools('turn').join(',') === 'submit_turn')
  check('accusation_rebound 只允许 submit_turn', getStageTools('accusation_rebound').join(',') === 'submit_turn')
  check('reasoning 只允许 feedback_mind_palace', getStageTools('reasoning').join(',') === 'feedback_mind_palace')
  check('accuse 只允许 submit_verdict', getStageTools('accuse').join(',') === 'submit_verdict')
  check('truth_review 不开放工具', getStageTools('truth_review').length === 0)
  check('epilogue 不开放工具', getStageTools('epilogue').length === 0)
  check('未知阶段返回空白名单', getStageTools('unknown-stage').length === 0)
  check('isToolAllowed 命中白名单', isToolAllowed('turn', 'submit_turn'))
  check('isToolAllowed 拒绝越界工具', !isToolAllowed('turn', 'start_game'))
  check('STAGE_TOOL_WHITELIST 含 10 个阶段', Object.keys(STAGE_TOOL_WHITELIST).length === 10)

  const submitTurn = getToolDef('submit_turn')
  check('getToolDef 能取到 submit_turn', !!submitTurn)
  const submitProps = (submitTurn?.function.parameters.properties ?? {}) as Record<string, JsonSchema>
  check('submit_turn 含 body', hasKey(submitProps, 'body'))
  check('submit_turn 含 unlockedEvidenceIds', hasKey(submitProps, 'unlockedEvidenceIds'))
  check('submit_turn 含 notes', hasKey(submitProps, 'notes'))
  check('submit_turn 含 suspicions', hasKey(submitProps, 'suspicions'))
  check('submit_turn 含 resolvedSuspicions', hasKey(submitProps, 'resolvedSuspicions'))
  check('submit_turn 含 links', hasKey(submitProps, 'links'))
  check('submit_turn 含 npcDeltas', hasKey(submitProps, 'npcDeltas'))
  check('submit_turn 含 riskDelta', hasKey(submitProps, 'riskDelta'))
  check('submit_turn 含 sceneLocationId', hasKey(submitProps, 'sceneLocationId'))
  check('submit_turn 含 sceneImage', hasKey(submitProps, 'sceneImage'))
  const riskSchema = submitProps.riskDelta as JsonSchema
  const riskProps = (riskSchema.properties ?? {}) as Record<string, JsonSchema>
  check('riskDelta.delta 枚举为 0/1', JSON.stringify(riskProps.delta.enum) === JSON.stringify([0, 1]))

  // 阶段专属 Schema：回弹的 submit_turn 与普通回合物理不同。
  const reboundStages = getStageToolDefs('accusation_rebound')
  check('getStageToolDefs 回弹只下发 submit_turn', reboundStages.length === 1 && reboundStages[0].function.name === 'submit_turn')
  check('回弹工具就是专属契约', reboundStages[0] === ACCUSATION_REBOUND_TOOL)
  const reboundProps = reboundStages[0].function.parameters.properties as Record<string, JsonSchema>
  check('回弹 Schema 含 consequenceType', hasKey(reboundProps, 'consequenceType'))
  check('回弹 Schema 含 riskDelta', hasKey(reboundProps, 'riskDelta'))
  check('回弹 Schema 不含 unlockedEvidenceIds', !hasKey(reboundProps, 'unlockedEvidenceIds'))
  check('回弹 Schema 不含 sceneLocationId', !hasKey(reboundProps, 'sceneLocationId'))
  const reboundRequired = (reboundStages[0].function.parameters.required ?? []) as string[]
  check('回弹必填 consequenceType', reboundRequired.includes('consequenceType'))
  check('回弹必填 riskDelta', reboundRequired.includes('riskDelta'))
  const reboundRiskProps = (reboundProps.riskDelta.properties ?? {}) as Record<string, JsonSchema>
  check('回弹 riskDelta.delta 最小 0', reboundRiskProps.delta.minimum === 0)
  check('回弹 riskDelta.delta 无 0/1 枚举', reboundRiskProps.delta.enum === undefined)
  const consequenceSchema = reboundProps.consequenceType as JsonSchema
  check(
    '回弹 consequenceType 枚举正确',
    JSON.stringify(consequenceSchema.enum) === JSON.stringify(['reaction', 'case_closed', 'social_fail']),
  )
  const turnOnlyDefs = getStageToolDefs('turn')
  check('普通回合仍用原 submit_turn 契约', turnOnlyDefs[0] === submitTurn)

  const startGame = getToolDef('start_game')
  const startProps = (startGame?.function.parameters.properties ?? {}) as Record<string, JsonSchema>
  const startOptions = startProps.options as JsonSchema
  check('start_game.options 最多 4 条', startOptions.maxItems === 4)
  check('start_game.options 至少 1 条', startOptions.minItems === 1)

  const saveOutline = getToolDef('save_case_outline')
  const outlineRequired = (saveOutline?.function.parameters.required ?? []) as string[]
  check('save_case_outline 必填 caseId', outlineRequired.includes('caseId'))
  check('save_case_outline 必填 keyEvidence', outlineRequired.includes('keyEvidence'))
  check('save_case_outline 必填 verdictSpec', outlineRequired.includes('verdictSpec'))

  const verdictTool = getToolDef('submit_verdict')
  const verdictRequired = (verdictTool?.function.parameters.required ?? []) as string[]
  check('submit_verdict 必填 verdict', verdictRequired.includes('verdict'))
  check('submit_verdict 必填 citedEvidenceIds', verdictRequired.includes('citedEvidenceIds'))
  check('submit_verdict 必填 reason', verdictRequired.includes('reason'))

  const mindTool = getToolDef('feedback_mind_palace')
  const mindProps = (mindTool?.function.parameters.properties ?? {}) as Record<string, JsonSchema>
  const modeSchema = mindProps.mode as JsonSchema
  check('feedback_mind_palace.mode 枚举正确', JSON.stringify(modeSchema.enum) === JSON.stringify(['guide', 'correct', 'complete']))

  console.log('\n── 选项护栏 ──')
  {
    const guardBlueprint = makeBlueprint()
    const guardBase = createInitialGameState(guardBlueprint, '标准')
    const withEvidence = {
      ...guardBase,
      discoveredEvidence: {
        'ev-1': { evidenceId: 'ev-1', title: '撕裂的航海日志', category: '物证', factText: '日志被撕掉了两页', discoveredAtTurnId: 't-1', sources: [], isNew: true },
      },
    } as GameState

    const hidden = guardOptions({ options: ['检查潮汐洞的鞋印'], blueprint: guardBlueprint, state: withEvidence })
    check('未发现的证据标题会被拦', hidden.removed[0]?.reason === '提到未发现的证据' && !hidden.options.includes('检查潮汐洞的鞋印'), JSON.stringify(hidden))

    const visible = guardOptions({ options: ['检查撕裂的航海日志'], blueprint: guardBlueprint, state: withEvidence })
    check('已发现证据可以写进选项', visible.options[0] === '检查撕裂的航海日志' && visible.removed.length === 0)

    const unmetNpc = guardOptions({ options: ['去找林潮问问'], blueprint: guardBlueprint, state: withEvidence })
    check('没出过场的人物会被拦', unmetNpc.removed[0]?.reason === '提到尚未出场的人物', JSON.stringify(unmetNpc))

    const metNpc = guardOptions({ options: ['询问沈望昨晚在哪'], blueprint: guardBlueprint, state: withEvidence })
    check('已出场人物可以写进选项', metNpc.options[0] === '询问沈望昨晚在哪')

    const internalId = guardOptions({ options: ['查看 ev-2 的内容'], blueprint: guardBlueprint, state: withEvidence })
    check('含内部 ID 的选项会被拦', internalId.removed[0]?.reason === '含内部 ID')

    const duplicated = guardOptions({ options: ['整理已知线索', '整理已知线索'], blueprint: guardBlueprint, state: withEvidence })
    check('重复选项只保留一条', duplicated.options.length === 1 && duplicated.removed[0]?.reason === '重复')

    const tooLong = guardOptions({ options: ['把这条长得离谱的选项'.repeat(5)], blueprint: guardBlueprint, state: withEvidence })
    check('过长选项会被拦', tooLong.removed[0]?.reason === '过长')

    const allBad = guardOptions({ options: ['检查潮汐洞的鞋印', '去找林潮问问'], blueprint: guardBlueprint, state: withEvidence })
    check('全部被拦时退回兜底选项', allBad.options.length > 0 && allBad.options.includes('继续追问在场的人'), JSON.stringify(allBad))

    const noNpc = { ...withEvidence, npcStates: { ...withEvidence.npcStates, 'npc-1': { ...withEvidence.npcStates['npc-1'], attitude: 'fled' as const } } }
    const noNpcFallback = fallbackOptions(noNpc, guardBlueprint)
    check('没有在场 NPC 时兜底不提对话对象', noNpcFallback.includes('再仔细检查现场') && !noNpcFallback.some((item) => item.includes('在场的人')), JSON.stringify(noNpcFallback))

    const limitFour = guardOptions({ options: ['检查桌子', '看看窗外', '整理线索', '回想刚才', '再查一遍'], blueprint: guardBlueprint, state: withEvidence })
    check('最多保留四条', limitFour.options.length === 4)
  }

  console.log('\n========== 结果：' + pass + ' 通过 / ' + fail + ' 失败 ==========')
  if (pass < 45) {
    console.log('断言数量不足 45：' + pass)
    fail++
  }
  if (fail > 0) process.exitCode = 1
}

main()