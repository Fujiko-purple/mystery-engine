/**
 * V4 领域 + 投影确定性测试（纯逻辑，不调 API、不碰网络）
 * 运行：npx tsx scripts/v4-domain-test.ts
 *
 * 覆盖：
 * 1. L0 零剧透（worldTruth / secret / hiddenDetails / pressureRule / 未解锁证据 / isRedHerring）
 * 2. L1 不含 verdictSpec / tropeFingerprint / Reviewer 意见 / 历史 options / tool JSON
 * 3. L3 不含 transcript，L2 含完整蓝图与历史指纹
 * 4. Risk 上限、证据去重、NPC 态度、JSON 可序列化
 * 5. 旧 CaseTruth/GameState 迁移（AP 丢弃、final-call、negativeImpacts、clues 分流）
 * 6. 空 NPC / 0 NPC 案件
 */

import type { CaseBlueprint } from '../src/game/domain/blueprint'
import {
  RISK_MAX_BY_DIFFICULTY,
  defaultUiTerminology,
  hasProtagonistContent,
  isCaseType,
  isRiskInBand,
  maxRiskForDifficulty,
  riskBandForDifficulty,
  riskBandText,
} from '../src/game/domain/blueprint'
import type { GameState } from '../src/game/domain/state'
import {
  GAME_PHASES,
  createInitialGameState,
  isGamePhase,
  mergeDiscoveredEvidence,
} from '../src/game/domain/state'
import { applyRiskDelta, clampRisk } from '../src/game/domain/risk'
import { isTranscriptStepType, TRANSCRIPT_STEP_TYPES } from '../src/game/domain/transcript'
import { migrateCase } from '../src/game/domain/migrate'
import type { PlayerClaim } from '../src/game/domain/views'
import {
  toJudgeView,
  toNarratorStaticView,
  toNarratorTurnView,
  toPlayerView,
} from '../src/game/engine/projection'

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

function json(value: unknown): string {
  return JSON.stringify(value)
}

function hasKey(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

/* ------------------------------------------------------------------ */
/* 哨兵字符串：任何一层越界都会在 JSON 里暴露                            */
/* ------------------------------------------------------------------ */

const TRUTH_SENTINEL = '真相总述-绝不可出现在L0'
const SECRET_SENTINEL = 'NPC秘密-绝不可出现在L0'
const HIDDEN_SENTINEL = '暗格里的血衣-绝不可出现在L0'
const PRESSURE_SENTINEL = '被逼问时会摔杯-绝不可出现在L0'
const VERDICT_SENTINEL = '胜败判据-绝不可出现在L1'
const VERDICT_CONCLUSION_SENTINEL = '核心结论-绝不可出现在L1'
const TROPE_SENTINEL = '雾港-灯塔-双胞胎-绝不可出现在L1'
const TOOL_JSON_SENTINEL = '{"name":"submit_turn","arguments":{"body":"x"}}'
const REVIEWER_SENTINEL = '审查意见-绝不可出现在L1'
const OPTIONS_SENTINEL = '旧回合推荐选项-绝不可出现在L1'
const LOCKED_TITLE_SENTINEL = '未解锁证据标题-保险柜第二账册'
const TRANSCRIPT_SENTINEL = '玩家闲聊-绝不可出现在L3'
const NOTE_SENTINEL = '杯底茶渍-只在L0笔记'

/* ------------------------------------------------------------------ */
/* 固定夹具                                                            */
/* ------------------------------------------------------------------ */

const blueprint: CaseBlueprint = {
  caseId: 'case-v4-test',
  caseType: 'murder',
  caseName: '雾港测试案',
  scale: 'standard',
  uiTerminology: defaultUiTerminology('murder'),
  premise: {
    sceneName: '灯塔客厅',
    sceneDesc: '海雾漫进窗缝，壁炉只剩灰。',
    openingHook: '守塔人昨夜没有回港。',
    initialLocationId: 'loc-1',
    caseName: '雾港测试案',
  },
  worldTruth: {
    summary: TRUTH_SENTINEL,
    coreMechanism: '透镜折光制造延时机关',
    motiveOrRootCause: '掩盖工程事故',
    timeline: [{ time: '昨夜 23:00', event: '凶手登塔', actors: ['程砚'] }],
  },
  locations: [
    {
      id: 'loc-1',
      name: '灯塔客厅',
      publicDesc: '一张旧木桌，墙上挂着值夜表。',
      hiddenDetails: HIDDEN_SENTINEL,
      connectedIds: ['loc-2'],
    },
    {
      id: 'loc-2',
      name: '灯塔顶层',
      publicDesc: '透镜在风里轻轻震。',
      hiddenDetails: '透镜边缘有新鲜划痕',
      connectedIds: ['loc-1'],
    },
  ],
  npcs: [
    {
      id: 'npc-1',
      name: '程砚',
      publicIdentity: '建筑师',
      initialLocationId: 'loc-1',
      personality: {
        traits: ['克制', '自尊心强', '护短'],
        speechStyle: '句子很短，习惯反问。',
        valuesAndFears: '最看重名声，最怕旧事故被翻出。',
      },
      secret: SECRET_SENTINEL,
      knowledgeScope: '知道灯塔结构，不知道守塔人当晚去向。',
      initialAttitude: 'cooperative',
      pressureRule: {
        calm: '配合但回避细节。',
        pressed: PRESSURE_SENTINEL,
        exposed: '沉默后转移话题。',
        wronglyAccused: '冷脸否认。',
      },
      relationships: [{ targetNpcId: 'npc-2', relation: '旧同事', attitudeNote: '表面客气' }],
      antagonistSpec: {
        logic: '用专业能力掩盖过去。',
        breakingPoint: '透镜折痕与旧事故报告同时出现。',
        escapeCondition: '被当众指认且无退路时切断交流。',
      },
    },
    {
      id: 'npc-2',
      name: '老周',
      publicIdentity: '守塔人',
      initialLocationId: 'loc-2',
      personality: {
        traits: ['絮叨', '胆小'],
        speechStyle: '一句话里塞三件旧事。',
        valuesAndFears: '最怕再失业。',
      },
      secret: '他当晚擅自离岗',
      knowledgeScope: '只知道自己的班次。',
      initialAttitude: 'guarded',
      pressureRule: {
        calm: '絮絮叨叨。',
        pressed: '开始结巴。',
        exposed: '低头承认。',
        wronglyAccused: '急着辩解。',
      },
      relationships: [],
    },
  ],
  keyEvidence: [
    {
      id: 'ev-1',
      title: '撕裂的航海日志',
      category: '物证',
      evidence: '日志最后一页被撕去，纸茬很新。',
      pointsTo: '有人销毁登塔记录',
      isRedHerring: false,
      accessPaths: [
        { id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查木桌抽屉' },
      ],
    },
    {
      id: 'ev-2',
      title: LOCKED_TITLE_SENTINEL,
      category: '记录',
      evidence: '保险柜里藏着第二本账册。',
      pointsTo: '有人在改账',
      isRedHerring: false,
      accessPaths: [
        { id: 'ap-2', sourceType: 'npc', sourceId: 'npc-1', conditionText: '拿出日志质问程砚' },
      ],
    },
    {
      id: 'ev-3',
      title: '厨房的湿脚印',
      category: '矛盾',
      evidence: '脚印从后门走向厨房。',
      pointsTo: '有人在雨夜进出',
      isRedHerring: true,
      debunkedByIds: ['ev-1'],
      accessPaths: [
        { id: 'ap-3', sourceType: 'location', sourceId: 'loc-1', conditionText: '查看后门地面' },
      ],
    },
  ],
  riskRules: {
    maxRisk: 3,
    protectedActions: ['常规探索', '基于已获证据的质疑'],
    triggers: ['无据污蔑', '暴力威胁', '破坏现场'],
  },
  verdictSpec: {
    target: '程砚',
    coreConclusion: VERDICT_CONCLUSION_SENTINEL,
    validProofPaths: [{ description: VERDICT_SENTINEL, requiredEvidenceIds: ['ev-1', 'ev-2'] }],
    minEvidenceFloor: 1,
  },
  tropeFingerprint: {
    settingTag: TROPE_SENTINEL,
    mechanismTag: '透镜延时',
    twistTag: '旧事故重演',
  },
}

const state: GameState = {
  phase: 'playing',
  difficulty: '标准',
  sceneOptions: [],
  caseBlueprint: blueprint,
  currentLocationId: 'loc-1',
  sceneName: '灯塔客厅',
  sceneDesc: '海雾漫进窗缝。',
  // 故意越界：投影必须夹到 maxRisk，绝不把 9 暴露给玩家
  risk: 9,
  maxRisk: 3,
  lastRiskReason: '无端指责程砚',
  npcStates: {
    'npc-1': {
      npcId: 'npc-1',
      locationId: 'loc-1',
      attitude: 'hostile',
      recentNotes: ['被无端指责后翻脸'],
      met: true,
    },
    'npc-2': {
      npcId: 'npc-2',
      locationId: 'loc-2',
      attitude: 'guarded',
      recentNotes: [],
      met: false,
    },
  },
  discoveredEvidence: {
    'ev-1': {
      evidenceId: 'ev-1',
      title: '撕裂的航海日志',
      category: '物证',
      factText: '日志最后一页被撕去，纸茬很新。',
      discoveredAtTurnId: 'turn-1',
      sources: ['第1回合:检查木桌'],
      isNew: false,
    },
  },
  notes: [
    { id: 'note-1', category: '观察', text: NOTE_SENTINEL, turnId: 'turn-1', isNew: false },
  ],
  suspicions: [
    { id: 'susp-1', text: '谁动过日志？', resolved: false, isNew: false },
    { id: 'susp-2', text: '脚印是谁的？', resolved: true, resolutionNote: '是送奶工', isNew: false },
  ],
  links: [
    { fromId: 'ev-1', toId: 'note-1', relation: '支撑', note: '时间对不上', isNew: false },
    { fromId: 'ev-2', toId: 'note-1', relation: '关联', note: '未解锁证据不应出现', isNew: false },
  ],
  options: ['检查保险柜', '询问老周'],
  mindPalace: {
    mode: 'guide',
    feedback: '先把时间线排出来。',
    history: [{ hypothesis: '程砚在掩盖什么', mode: 'guide', feedback: '继续找物证', turnId: 'turn-1' }],
  },
  lastText: '风声压过了你的问话。',
  lastAction: '检查木桌',
  turnCount: 4,
  failedAccusationCount: 0,
  ending: null,
  visitedLocationIds: ['loc-1'],
}

const claim: PlayerClaim = {
  targetText: '程砚',
  conclusionText: '他用透镜做了延时机关',
  citedEvidenceIds: ['ev-1'],
  unmappedQuotes: ['那个晚上他一直在塔上'],
}

function main(): void {
  console.log('========== V4 领域 / 投影测试 ==========\n')

  console.log('── 1. L0 玩家视图：零剧透 ──')
  const player = toPlayerView({ blueprint, state, transcript: [] })
  const playerJson = json(player)
  check('玩家视图带案件名', player.caseName === '雾港测试案')
  check('玩家视图 phase 正确', player.phase === 'playing')
  check('玩家视图没有 worldTruth 字段', !hasKey(player, 'worldTruth'))
  check('玩家视图不泄露真相总述', !playerJson.includes(TRUTH_SENTINEL))
  check('玩家视图不泄露 NPC secret', !playerJson.includes(SECRET_SENTINEL))
  check('玩家视图不泄露 hiddenDetails', !playerJson.includes(HIDDEN_SENTINEL))
  check('玩家视图不泄露 pressureRule', !playerJson.includes(PRESSURE_SENTINEL))
  check('玩家视图不泄露 verdictSpec', !playerJson.includes(VERDICT_SENTINEL) && !playerJson.includes(VERDICT_CONCLUSION_SENTINEL))
  check('玩家视图不泄露 tropeFingerprint', !playerJson.includes(TROPE_SENTINEL))
  check('玩家视图不泄露未解锁证据标题', !playerJson.includes(LOCKED_TITLE_SENTINEL) && !playerJson.includes('ev-2'))
  check('玩家视图不含 isRedHerring 字段', !playerJson.includes('isRedHerring'))
  check('玩家视图不含 caseBlueprint', !hasKey(player, 'caseBlueprint'))
  check('玩家视图不含 keyEvidence', !hasKey(player, 'keyEvidence'))
  check('玩家视图只含已去地点', player.locations.length === 1 && player.locations[0].id === 'loc-1')
  check('玩家视图地点只带 publicDesc', player.locations[0].publicDesc === '一张旧木桌，墙上挂着值夜表。')
  check('未接触 NPC 不出现在 L0', player.npcs.length === 1 && player.npcs[0].id === 'npc-1')
  check('NPC 只暴露公开身份与态度', player.npcs[0].publicIdentity === '建筑师' && player.npcs[0].attitude === 'hostile')
  check('NPC 不暴露 trust / hostility', !playerJson.includes('"trust"') && !playerJson.includes('"hostility"'))
  check('只投影已发现证据', player.discoveredEvidence.length === 1 && player.discoveredEvidence[0].evidenceId === 'ev-1')
  check('玩家视图 risk 被夹到 maxRisk', player.risk === 3 && player.maxRisk === 3)
  check('options 是纯文本数组（无 cost）', player.options.join(',') === '检查保险柜,询问老周' && !playerJson.includes('"cost"'))
  check('关联边过滤未解锁端点', player.links.length === 1 && player.links[0].toId === 'note-1')
  check('笔记正常进入 L0', player.notes.length === 1 && player.notes[0].text === NOTE_SENTINEL)
  check('疑点保留解决说明', player.suspicions.length === 2 && player.suspicions[1].resolutionNote === '是送奶工')
  check('uiTerminology 随题材变化', player.uiTerminology.actionLabel === '最终指控')

  // D12：人物栏不凭空出现没见过的人，也不暴露 NPC 在玩家背后去了哪里
  const movedIn = toPlayerView({ blueprint, transcript: [], state: {
    ...state,
    npcStates: { ...state.npcStates, 'npc-2': { ...state.npcStates['npc-2'], locationId: 'loc-1', met: false } },
  } })
  check('从没照面的 NPC 被挪进去过的房间：不出现在人物栏', movedIn.npcs.every((npc) => npc.id !== 'npc-2'))
  const legacyNpc = { ...state.npcStates['npc-2'], locationId: 'loc-1' }
  delete legacyNpc.met
  const legacyMovedIn = toPlayerView({ blueprint, transcript: [], state: { ...state, npcStates: { ...state.npcStates, 'npc-2': legacyNpc } } })
  check('旧档（无 met）只按初始所在地推断：初始地没去过就不出现', legacyMovedIn.npcs.every((npc) => npc.id !== 'npc-2'))
  const legacyVisited = toPlayerView({ blueprint, transcript: [], state: {
    ...state,
    visitedLocationIds: ['loc-1', 'loc-2'],
    npcStates: { ...state.npcStates, 'npc-2': { ...legacyNpc, locationId: 'loc-2' } },
  } })
  check('旧档（无 met）去过初始所在地：照常出现', legacyVisited.npcs.some((npc) => npc.id === 'npc-2'))
  check('不同处一地的 NPC 不给实时位置', legacyVisited.npcs.find((npc) => npc.id === 'npc-2')?.locationId === null)
  const walkedAway = toPlayerView({ blueprint, transcript: [], state: {
    ...state,
    npcStates: { ...state.npcStates, 'npc-1': { ...state.npcStates['npc-1'], locationId: 'loc-2' } },
  } })
  check('见过的 NPC 走到别处：仍在人物栏，但位置不再实时暴露', walkedAway.npcs.some((npc) => npc.id === 'npc-1' && npc.locationId === null))
  check('同处一地的 NPC 给出当前位置', player.npcs[0].locationId === 'loc-1')

  console.log('\n── 2. L1 叙事静态视图：无胜败判据 ──')
  const dirtyBlueprint = {
    ...blueprint,
    toolCalls: [{ name: 'submit_turn', arguments: TOOL_JSON_SENTINEL }],
    historicalOptions: [OPTIONS_SENTINEL],
    reviewerNotes: REVIEWER_SENTINEL,
  } as unknown as CaseBlueprint
  const narratorStatic = toNarratorStaticView(dirtyBlueprint)
  const narratorStaticJson = json(narratorStatic)
  check('L1 可见完整世界真相', narratorStatic.worldTruth.summary === TRUTH_SENTINEL)
  check('L1 可见 hiddenDetails', narratorStatic.locations[1].hiddenDetails === '透镜边缘有新鲜划痕')
  check('L1 可见 NPC secret', narratorStatic.npcs[0].secret === SECRET_SENTINEL)
  check('L1 可见 pressureRule', narratorStatic.npcs[0].pressureRule.pressed === PRESSURE_SENTINEL)
  check('L1 可见全部证据（含未解锁标题）', narratorStatic.keyEvidence.length === 3 && narratorStatic.keyEvidence[1].title === LOCKED_TITLE_SENTINEL)
  check('L1 可见 accessPaths', narratorStatic.keyEvidence[0].accessPaths[0].conditionText === '检查木桌抽屉')
  check('L1 不含 verdictSpec 字段', !hasKey(narratorStatic, 'verdictSpec'))
  check('L1 不含胜败判据文本', !narratorStaticJson.includes(VERDICT_SENTINEL) && !narratorStaticJson.includes(VERDICT_CONCLUSION_SENTINEL))
  check('L1 不含 tropeFingerprint', !narratorStaticJson.includes(TROPE_SENTINEL) && !hasKey(narratorStatic, 'tropeFingerprint'))
  check('L1 不含 Reviewer 意见', !narratorStaticJson.includes(REVIEWER_SENTINEL))
  check('L1 不含历史 options', !narratorStaticJson.includes(OPTIONS_SENTINEL))
  check('L1 不含 tool JSON', !narratorStaticJson.includes(TOOL_JSON_SENTINEL))
  check('L1 静态视图与状态无关（两次调用字节一致）', json(toNarratorStaticView(blueprint)) === json(narratorStatic))

  console.log('\n── 3. L1 回合快照 ──')
  const narratorTurn = toNarratorTurnView({ blueprint, state })
  const narratorTurnJson = json(narratorTurn)
  check('回合快照给当前地点', narratorTurn.currentLocationName === '灯塔客厅' && narratorTurn.currentLocationId === 'loc-1')
  check('回合快照 risk 不越界', narratorTurn.risk === 3 && narratorTurn.maxRisk === 3)
  check('回合快照含全部 NPC 实时态度', narratorTurn.npcs.length === 2 && narratorTurn.npcs[0].attitude === 'hostile')
  check('回合快照只给已发现证据 ID+标题', narratorTurn.discoveredEvidence.length === 1 && !json(narratorTurn.discoveredEvidence).includes('纸茬'))
  check('回合快照只给未解决疑点', narratorTurn.unresolvedSuspicions.length === 1 && narratorTurn.unresolvedSuspicions[0].id === 'susp-1')
  check('回合快照不泄露 secret / hiddenDetails', !narratorTurnJson.includes(SECRET_SENTINEL) && !narratorTurnJson.includes(HIDDEN_SENTINEL))
  check('回合快照不夹带旧 options', !narratorTurnJson.includes(OPTIONS_SENTINEL))

  console.log('\n── 5. L3 裁判视图：不看 transcript ──')
  const judge = toJudgeView({ blueprint, state, claim })
  const judgeJson = json(judge)
  check('L3 含世界真相', judge.worldTruth.summary === TRUTH_SENTINEL)
  check('L3 含胜败判据', judge.verdictSpec.validProofPaths[0].requiredEvidenceIds.join(',') === 'ev-1,ev-2')
  check('L3 只含已发现证据', judge.discoveredEvidence.length === 1 && judge.discoveredEvidence[0].evidenceId === 'ev-1')
  check('L3 保留玩家主张', judge.claim.targetText === '程砚' && judge.claim.citedEvidenceIds.join(',') === 'ev-1')
  check('L3 不含 transcript 字段', !hasKey(judge, 'transcript'))
  check('L3 不含多轮闲聊正文', !judgeJson.includes(TRANSCRIPT_SENTINEL))
  check('L3 不含笔记内容', !judgeJson.includes(NOTE_SENTINEL))

  console.log('\n── 6. JSON 可序列化 ──')
  check('PlayerView 可 JSON 往返', json(JSON.parse(json(player))) === json(player))
  check('NarratorStaticView 可 JSON 往返', json(JSON.parse(json(narratorStatic))) === json(narratorStatic))
  check('NarratorTurnView 可 JSON 往返', json(JSON.parse(json(narratorTurn))) === json(narratorTurn))
  check('JudgeView 可 JSON 往返', json(JSON.parse(json(judge))) === json(judge))

  console.log('\n── 7. Risk 上限 / 阶段 / 转录约束 ──')
  check('难度 Risk 基数表', RISK_MAX_BY_DIFFICULTY['简单'] === 4 && RISK_MAX_BY_DIFFICULTY['标准'] === 3 && RISK_MAX_BY_DIFFICULTY['困难'] === 2)
  check('maxRiskForDifficulty 返回基数', maxRiskForDifficulty('困难') === 2)
  check('风险带：困难 2–5', riskBandForDifficulty('困难').min === 2 && riskBandForDifficulty('困难').max === 5)
  check('风险带文案：标准 3–6', riskBandText('标准') === '3–6')
  check('风险带校验：困难 5 合法 / 6 越界', isRiskInBand(5, '困难') && !isRiskInBand(6, '困难'))
  check('clampRisk 夹住上限', clampRisk(9, 3) === 3)
  check('clampRisk 夹住负数', clampRisk(-5, 3) === 0)
  check('applyRiskDelta 触顶标记', applyRiskDelta(2, 1, 3).risk === 3 && applyRiskDelta(2, 1, 3).maxed === true)
  check('applyRiskDelta 不接受降低', applyRiskDelta(2, -1, 3).risk === 2)
  check('applyRiskDelta 不越界', applyRiskDelta(3, 5, 3).risk === 3)
  check('初始状态 risk=0 且 maxRisk 来自蓝图', (() => { const s = createInitialGameState(blueprint, '标准'); return s.risk === 0 && s.maxRisk === 3 })())
  check('GamePhase 只有五态且无 final-call', GAME_PHASES.length === 5 && !(GAME_PHASES as readonly string[]).includes('final-call'))
  check('isGamePhase 拒绝 final-call', !isGamePhase('final-call'))
  check('transcript 允许五种 stepType', TRANSCRIPT_STEP_TYPES.join(',') === 'opening,action,reasoning,failed_accusation,epilogue')
  check('isTranscriptStepType 接受指认失败', isTranscriptStepType('failed_accusation'))
  check('isTranscriptStepType 拒绝 accuse', !isTranscriptStepType('accuse') && isTranscriptStepType('opening'))
  check('isCaseType 守卫', isCaseType('daily') && !isCaseType('horror'))

  console.log('\n── 8. 证据去重 / NPC 态度 ──')
  const firstEvidence = state.discoveredEvidence['ev-1']
  const merged = mergeDiscoveredEvidence(state.discoveredEvidence, {
    ...firstEvidence,
    sources: ['第4回合:询问老周'],
    isNew: true,
  })
  check('同一证据只保留一张卡', Object.keys(merged).length === 1)
  check('多次发现合并 sources', merged['ev-1'].sources.length === 2 && merged['ev-1'].sources[1] === '第4回合:询问老周')
  check('合并是纯函数（原对象不变）', state.discoveredEvidence['ev-1'].sources.length === 1)
  check('投影保留 NPC 四态之一', player.npcs[0].attitude === 'hostile')
  check('投影不把未接触 NPC 计入', player.npcs.every((npc) => npc.id !== 'npc-2'))

  console.log('\n── 8b. 玩家身份兜底 ──')
  check('身份任一字段有内容即可展示', hasProtagonistContent({ role: '鉴定人' }))
  check('身份全空不展示', !hasProtagonistContent({ role: '  ', connection: '' }))
  check('身份缺失不展示', !hasProtagonistContent(undefined))

  console.log('\n── 9. 旧档迁移：CaseTruth + GameState ──')
  const legacy = {
    state: {
      phase: 'final-call',
      difficulty: '困难',
      caseName: '旧灯塔案',
      sceneName: '灯塔顶层',
      sceneDesc: '风声很大。',
      ap: 0,
      maxAp: 8,
      negativeImpacts: 4,
      maxNegativeImpacts: 3,
      clues: [
        { id: 'c1', category: '物证', text: '透镜有折痕', isKey: true, isNew: false, evidenceId: 'ev-lens' },
        { id: 'c2', category: '推理', text: '有人伪造了日志', isKey: false, isNew: true },
        { id: 'c3', category: '证言', text: '守塔人说话矛盾', isKey: true, evidenceId: 'ev-missing' },
      ],
      suspicions: [{ id: 's1', text: '谁动过透镜？', resolved: false, isNew: false }],
      clueLinks: [{ fromId: 'ev-lens', toId: 'c2', relation: '⊗', note: '时间冲突' }],
      options: [
        { id: 'o1', kind: 'action', text: '检查透镜', cost: 1 },
        { id: 'o2', kind: 'free', text: '自由行动', cost: 0 },
      ],
      mindPalace: { mode: 'guide', feedback: '再想想', accuseAvailable: false },
      turnCount: 5,
      ending: null,
    },
    caseTruth: {
      caseType: 'murder',
      caseName: '旧灯塔案',
      premise: '守塔人失踪。',
      truth: '程砚用透镜制造延时机关。',
      keyEvidence: [
        { id: 'ev-lens', evidence: '透镜上有新鲜折痕', pointsTo: '有人转动过透镜', category: '物证' },
        { id: 'ev-log', evidence: '值班日志被撕去一页', pointsTo: '有人掩盖登塔记录', category: '物证' },
      ],
      npcs: [{ name: '程砚', identity: '建筑师', secret: '他伪造了事故', scene: '灯塔顶层' }],
      murderer: { identity: '程砚', motive: '掩盖工程事故' },
      method: { trick: '透镜与潮汐延时机关' },
      redHerrings: ['厨房的湿脚印'],
      requiredEvidenceIds: ['ev-lens'],
      minEvidenceFloor: 1,
      targetAliases: ['程砚'],
    },
  }
  const migrated = migrateCase(legacy)
  check('迁移识别为旧档', migrated.source === 'legacy-v3')
  check('caseTruth -> blueprint', migrated.blueprint.caseName === '旧灯塔案' && migrated.blueprint.worldTruth.summary.includes('延时机关'))
  check('旧 NPC 映射为 CharacterKernel', migrated.blueprint.npcs.length === 1 && migrated.blueprint.npcs[0].secret === '他伪造了事故')
  check('旧证据 + 误导线索成为证据节点', migrated.blueprint.keyEvidence.length === 3 && migrated.blueprint.keyEvidence.some((item) => item.isRedHerring))
  check('旧证据 title 自动截取', migrated.blueprint.keyEvidence[0].title.length > 0 && migrated.blueprint.keyEvidence[0].title.length <= 21)
  check('困难难度 Risk 上限=2', migrated.blueprint.riskRules.maxRisk === 2)
  check('verdictSpec 从旧字段推导', migrated.blueprint.verdictSpec.target === '程砚' && migrated.blueprint.verdictSpec.minEvidenceFloor === 1)
  check('final-call 迁移为 playing', migrated.state.phase === 'playing')
  check('negativeImpacts 迁移为 risk 且夹到上限', migrated.state.risk === 2)
  check('AP 字段被彻底丢弃', !hasKey(migrated.state, 'ap') && !hasKey(migrated.state, 'maxAp'))
  check('clues -> discoveredEvidence（按 evidenceId）', migrated.state.discoveredEvidence['ev-lens']?.factText === '透镜有折痕')
  check('无法匹配的线索转笔记', migrated.state.notes.length === 2 && migrated.state.notes.some((note) => note.text.includes('伪造')))
  check('旧 options 对象转纯文本', migrated.state.options.join(',') === '检查透镜,自由行动')
  check('旧关系符号 -> 关系枚举', migrated.state.links[0].relation === '矛盾')
  check('旧疑点保留', migrated.state.suspicions.length === 1 && migrated.state.suspicions[0].resolved === false)
  check('旧档 failedAccusationCount 默认 0', migrated.state.failedAccusationCount === 0)
  check('迁移结果可 JSON 序列化', json(JSON.parse(json(migrated.state))) === json(migrated.state))
  check('迁移 warnings 是可读数组', Array.isArray(migrated.warnings) && migrated.warnings.length > 0)
  check('旧档迁移不补写玩家身份', !('protagonist' in migrated.blueprint.premise))
  check('旧档 PlayerView 不伪造身份', !('protagonist' in toPlayerView({ blueprint: migrated.blueprint, state: migrated.state }).premise))

  console.log('\n── 10. 迁移容错 / 边界 ──')
  const nullMigration = migrateCase(null)
  check('null 输入不抛错', nullMigration.state.phase === 'lobby' && nullMigration.blueprint.caseName === '未命名案件')
  const stringMigration = migrateCase('not-an-object')
  check('字符串输入不抛错', stringMigration.source === 'unknown')
  const emptyMigration = migrateCase({})
  check('空对象不抛错', emptyMigration.blueprint.locations.length === 1)
  const brokenState = migrateCase({ state: { phase: 'playing', clues: 'not-an-array', npcStates: 42, ending: 'bad' }, caseTruth: { caseName: '坏档' } })
  check('字段类型错乱不抛错', brokenState.blueprint.caseName === '坏档' && brokenState.state.phase === 'playing')

  const duplicateClues = migrateCase({
    state: {
      phase: 'playing',
      clues: [
        { id: 'c1', category: '物证', text: '透镜折痕A', evidenceId: 'ev-lens' },
        { id: 'c2', category: '证言', text: '透镜折痕B', evidenceId: 'ev-lens' },
      ],
    },
    caseTruth: {
      keyEvidence: [{ id: 'ev-lens', evidence: '透镜折痕', pointsTo: '有人动过' }],
    },
  })
  check('迁移时重复证据去重', Object.keys(duplicateClues.state.discoveredEvidence).length === 1)
  check('迁移时 sources 合并', duplicateClues.state.discoveredEvidence['ev-lens'].sources.length === 2)

  const socialFail = migrateCase({
    state: { phase: 'ended', ending: { result: 'social-fail', title: '被逐出灯塔', summary: '你被赶了出去' } },
    caseTruth: { caseName: '社交崩盘案' },
  })
  check('旧 social-fail 映射为 social_fail', socialFail.state.ending?.outcome === 'social_fail')
  check('旧 lose 映射为 lose_insufficient', migrateCase({ state: { phase: 'ended', ending: { result: 'lose', title: '失败' } }, caseTruth: { caseName: '失败案' } }).state.ending?.outcome === 'lose_insufficient')
  check('结局缺失时 phase 修正为 ended', migrateCase({ state: { phase: 'playing', ending: { result: 'win', title: '赢' } }, caseTruth: { caseName: '结局案' } }).state.phase === 'ended')

  console.log('\n── 11. 0 NPC 案件 ──')
  const zeroNpcBlueprint: CaseBlueprint = {
    ...blueprint,
    caseName: '空塔日志案',
    npcs: [],
    keyEvidence: [blueprint.keyEvidence[0]],
    verdictSpec: { ...blueprint.verdictSpec, validProofPaths: [{ description: '物证链', requiredEvidenceIds: ['ev-1'] }] },
  }
  const zeroNpcState: GameState = {
    ...state,
    caseBlueprint: zeroNpcBlueprint,
    npcStates: {},
    discoveredEvidence: {},
    notes: [],
    suspicions: [],
    links: [],
  }
  const zeroStatic = toNarratorStaticView(zeroNpcBlueprint)
  const zeroPlayer = toPlayerView({ blueprint: zeroNpcBlueprint, state: zeroNpcState })
  const zeroTurn = toNarratorTurnView({ blueprint: zeroNpcBlueprint, state: zeroNpcState })
  check('0 NPC 静态视图不抛错', zeroStatic.npcs.length === 0 && zeroStatic.keyEvidence.length === 1)
  check('0 NPC 玩家视图人物为空', zeroPlayer.npcs.length === 0)
  check('0 NPC 回合快照为空', zeroTurn.npcs.length === 0)
  check('0 NPC 证据链仍可投影', zeroPlayer.discoveredEvidence.length === 0 && zeroStatic.keyEvidence[0].id === 'ev-1')
  check('0 NPC 案件可 JSON 往返', json(JSON.parse(json(zeroPlayer))) === json(zeroPlayer))

  console.log('\n========== 结果 ==========')
  console.log('通过: ' + pass + '，失败: ' + fail)
  if (fail > 0) process.exitCode = 1
}

main()
