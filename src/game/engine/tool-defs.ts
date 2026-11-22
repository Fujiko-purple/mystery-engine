/**
 * 六工具静态契约（JSON Schema + 阶段白名单）。
 *
 * 铁律：
 * - 不依赖旧 engine 的 ToolDef / LlmTool，避免 被旧路径污染；
 * - 只暴露 6 个原子工具，模型不再看到旧版碎片工具；
 * - 阶段白名单是硬边界：executor 必须按 getStageTools(stage) 校验；
 * - Schema 只描述「允许提交什么」，语义校验与状态落地在 state-reducer / executor。
 */

import { isStageId, type StageId } from '../domain/stage-meta'

export type JsonSchema = {
  [key: string]: unknown
}

export interface GameToolDef {
  type: 'function'
  function: {
    name: ToolName
    description: string
    parameters: JsonSchema
  }
}

export const TOOL_NAMES = [
  'set_scene_options',
  'save_case_outline',
  'start_game',
  'submit_turn',
  'feedback_mind_palace',
  'submit_verdict',
] as const

export type ToolName = (typeof TOOL_NAMES)[number]

/* ------------------------------------------------------------------ */
/* Schema helpers                                                      */
/* ------------------------------------------------------------------ */

function stringSchema(description: string, options: { minLength?: number; maxLength?: number; enum?: string[] } = {}): JsonSchema {
  const schema: JsonSchema = { type: 'string', description }
  if (options.minLength !== undefined) schema.minLength = options.minLength
  if (options.maxLength !== undefined) schema.maxLength = options.maxLength
  if (options.enum) schema.enum = [...options.enum]
  return schema
}

function integerSchema(description: string, options: { minimum?: number; maximum?: number; enum?: number[] } = {}): JsonSchema {
  const schema: JsonSchema = { type: 'integer', description }
  if (options.minimum !== undefined) schema.minimum = options.minimum
  if (options.maximum !== undefined) schema.maximum = options.maximum
  if (options.enum) schema.enum = [...options.enum]
  return schema
}

function booleanSchema(description: string): JsonSchema {
  return { type: 'boolean', description }
}

function arraySchema(items: JsonSchema, description: string, options: { minItems?: number; maxItems?: number } = {}): JsonSchema {
  const schema: JsonSchema = { type: 'array', description, items }
  if (options.minItems !== undefined) schema.minItems = options.minItems
  if (options.maxItems !== undefined) schema.maxItems = options.maxItems
  return schema
}

function objectSchema(
  description: string,
  properties: Record<string, JsonSchema>,
  required: string[] = [],
): JsonSchema {
  return {
    type: 'object',
    description,
    properties,
    required,
    additionalProperties: false,
  }
}

const stringListSchema = (description: string, minItems = 0): JsonSchema =>
  arraySchema(stringSchema('列表项'), description, { minItems })

/* ------------------------------------------------------------------ */
/* CaseBlueprint Schema（save_case_outline 的完整参数）                 */
/* ------------------------------------------------------------------ */

const uiTerminologySchema = objectSchema(
  '题材自适应 UI 话术（避免日常/悬疑案出现「凶手」等出戏词）',
  {
    actionLabel: stringSchema('终局按钮文案', { minLength: 1 }),
    targetLabel: stringSchema('指认对象标签', { minLength: 1 }),
    conclusionLabel: stringSchema('结论标签', { minLength: 1 }),
  },
  ['actionLabel', 'targetLabel', 'conclusionLabel'],
)

const timelineEventSchema = objectSchema(
  '时间线事件',
  {
    time: stringSchema('时间点', { minLength: 1 }),
    event: stringSchema('事件', { minLength: 1 }),
    actors: stringListSchema('涉及人物名称'),
  },
  ['time', 'event', 'actors'],
)

const worldTruthSchema = objectSchema(
  '世界客观真相（只进 L1/L2/L3，绝不进 L0）',
  {
    summary: stringSchema('完整真相总述', { minLength: 1 }),
    coreMechanism: stringSchema('诡计/误会/秘密的运作机制', { minLength: 1 }),
    motiveOrRootCause: stringSchema('动机或事件根本成因', { minLength: 1 }),
    timeline: arraySchema(timelineEventSchema, '真相时间线'),
  },
  ['summary', 'coreMechanism', 'motiveOrRootCause', 'timeline'],
)

const protagonistSchema = objectSchema(
  '玩家身份：唯一权威入口，必须承接玩家选择的 playerHook；不写姓名、不写固定性别、不剧透',
  {
    role: stringSchema('一句可直接展示给玩家的身份描述（身份 + 在场理由，像 NPC 的 publicIdentity；不写姓名/性别/秘密）', { minLength: 1 }),
    connection: stringSchema('与案件或核心人物的关系', { minLength: 1 }),
    stake: stringSchema('为什么必须把这件事查下去（介入理由）', { minLength: 1 }),
    access: stringSchema('凭什么能进入现场、询问人物、翻看记录', { minLength: 1 }),
    limits: stringSchema('明确不知道什么（知识边界，防止玩家全知）', { minLength: 1 }),
  },
  ['role', 'connection', 'stake', 'access', 'limits'],
)

const premiseSchema = objectSchema(
  '玩家可见起点；Reviewer 必须确认绝对无剧透',
  {
    sceneName: stringSchema('初始场景名', { minLength: 1 }),
    sceneDesc: stringSchema('初始场景描述', { minLength: 1 }),
    openingHook: stringSchema('开场悬念引子', { minLength: 1 }),
    initialLocationId: stringSchema('初始地点 ID', { minLength: 1 }),
    protagonist: protagonistSchema,
    caseName: stringSchema('与顶层 caseName 同步的冗余字段（可选）'),
  },
  ['sceneName', 'sceneDesc', 'openingHook', 'initialLocationId', 'protagonist'],
)

const locationSchema = objectSchema(
  '空间舞台',
  {
    id: stringSchema('地点 ID', { minLength: 1 }),
    name: stringSchema('地点名', { minLength: 1 }),
    publicDesc: stringSchema('L0 可见描述', { minLength: 1 }),
    hiddenDetails: stringSchema('L1 可见隐藏细节'),
    connectedIds: stringListSchema('可直达地点 ID 列表'),
  },
  ['id', 'name', 'publicDesc', 'hiddenDetails', 'connectedIds'],
)

const personalitySchema = objectSchema(
  '精简 CharacterKernel',
  {
    traits: stringListSchema('3-4 个性格关键词', 1),
    speechStyle: stringSchema('一句话腔调', { minLength: 1 }),
    valuesAndFears: stringSchema('最看重什么 & 最怕暴露什么', { minLength: 1 }),
  },
  ['traits', 'speechStyle', 'valuesAndFears'],
)

const pressureRuleSchema = objectSchema(
  '分压力情境的反应倾向',
  {
    calm: stringSchema('温和询问', { minLength: 1 }),
    pressed: stringSchema('被证据逼近', { minLength: 1 }),
    exposed: stringSchema('被当众铁证戳穿', { minLength: 1 }),
    wronglyAccused: stringSchema('被无端冤枉', { minLength: 1 }),
  },
  ['calm', 'pressed', 'exposed', 'wronglyAccused'],
)

const relationshipSchema = objectSchema(
  'NPC 关系',
  {
    targetNpcId: stringSchema('目标 NPC ID', { minLength: 1 }),
    relation: stringSchema('关系描述', { minLength: 1 }),
    attitudeNote: stringSchema('态度备注', { minLength: 1 }),
  },
  ['targetNpcId', 'relation', 'attitudeNote'],
)

const antagonistSpecSchema = objectSchema(
  '仅真凶/核心主谋需要',
  {
    logic: stringSchema('行事逻辑', { minLength: 1 }),
    breakingPoint: stringSchema('心理崩溃的核心证据组合', { minLength: 1 }),
    escapeCondition: stringSchema('逃跑/切断交流的极端条件', { minLength: 1 }),
  },
  ['logic', 'breakingPoint', 'escapeCondition'],
)

const npcDefinitionSchema = objectSchema(
  'NPC 定义（允许 0 NPC）',
  {
    id: stringSchema('NPC ID', { minLength: 1 }),
    name: stringSchema('姓名', { minLength: 1 }),
    publicIdentity: stringSchema('L0 可见公开身份，严禁剧透', { minLength: 1 }),
    initialLocationId: stringSchema('初始地点 ID', { minLength: 1 }),
    personality: personalitySchema,
    secret: stringSchema('隐瞒的真相（L1+）', { minLength: 1 }),
    knowledgeScope: stringSchema('知道什么 / 绝不知道什么', { minLength: 1 }),
    initialAttitude: stringSchema('初始态度', { enum: ['cooperative', 'guarded'] }),
    pressureRule: pressureRuleSchema,
    relationships: arraySchema(relationshipSchema, '与其它 NPC 的关系'),
    antagonistSpec: antagonistSpecSchema,
  },
  [
    'id',
    'name',
    'publicIdentity',
    'initialLocationId',
    'personality',
    'secret',
    'knowledgeScope',
    'initialAttitude',
    'pressureRule',
    'relationships',
  ],
)

const accessPathSchema = objectSchema(
  '设计期解锁路径（叙事披露用，不是运行时死锁检测）',
  {
    id: stringSchema('路径 ID', { minLength: 1 }),
    sourceType: stringSchema('来源类型', { enum: ['location', 'npc', 'confront', 'document'] }),
    sourceId: stringSchema('locationId / npcId / 文档所属 locationId', { minLength: 1 }),
    conditionText: stringSchema('解锁所需玩家行动', { minLength: 1 }),
    requiredLocationId: stringSchema('纯物理证据：必须在该地点（可选）'),
    requiredNpcId: stringSchema('当面询问/对峙：NPC 必须在该地点且未 fled（可选）'),
    requiredEvidenceIds: stringListSchema('前置实锤证据 ID（AND，可选）'),
    allowProxy: booleanSchema('允许通过转述/间接获得；地点/NPC 条件不硬拒（可选）'),
  },
  ['id', 'sourceType', 'sourceId', 'conditionText'],
)

const keyEvidenceSchema = objectSchema(
  '核心/误导证据节点',
  {
    id: stringSchema('稳定证据 ID，如 ev-1', { minLength: 1 }),
    title: stringSchema('L0 可见标题，严格无剧透', { minLength: 1 }),
    category: stringSchema('证据分类', { enum: ['证言', '物证', '记录', '矛盾'] }),
    evidence: stringSchema('发现后记入档案的完整事实', { minLength: 1 }),
    pointsTo: stringSchema('真正指向的逻辑推论（L1+）', { minLength: 1 }),
    isRedHerring: booleanSchema('是否为误导'),
    debunkedByIds: stringListSchema('戳破该误导的证据 ID'),
    accessPaths: arraySchema(accessPathSchema, '解锁路径', { minItems: 1 }),
  },
  ['id', 'title', 'category', 'evidence', 'pointsTo', 'isRedHerring', 'accessPaths'],
)

const riskRulesSchema = objectSchema(
  '警戒/鲁莽规则（替代 AP 的唯一行为约束）',
  {
    maxRisk: integerSchema('Risk 上限', { minimum: 1, maximum: 10 }),
    protectedActions: stringListSchema('保护区动作'),
    triggers: stringListSchema('明确踩线规则'),
  },
  ['maxRisk', 'protectedActions', 'triggers'],
)

const verdictProofPathSchema = objectSchema(
  '一条合法证明路径（组内证据是 AND）',
  {
    description: stringSchema('路径说明', { minLength: 1 }),
    requiredEvidenceIds: stringListSchema('组内必需证据 ID'),
  },
  ['description', 'requiredEvidenceIds'],
)

const verdictSpecSchema = objectSchema(
  '终局裁决标准（绝不进入 NarratorView）',
  {
    target: stringSchema('凶手 / 核心对象 / 真相症结', { minLength: 1 }),
    coreConclusion: stringSchema('核心机制与结论基准', { minLength: 1 }),
    validProofPaths: arraySchema(verdictProofPathSchema, '合法证明路径（OR 关系）'),
    minEvidenceFloor: integerSchema('至少需发现并援引的核心证据数', { minimum: 0 }),
  },
  ['target', 'coreConclusion', 'validProofPaths', 'minEvidenceFloor'],
)

const tropeFingerprintSchema = objectSchema(
  '跨局防重复指纹',
  {
    settingTag: stringSchema('场景指纹', { minLength: 1 }),
    mechanismTag: stringSchema('机制指纹', { minLength: 1 }),
    twistTag: stringSchema('反转指纹', { minLength: 1 }),
  },
  ['settingTag', 'mechanismTag', 'twistTag'],
)

export const CASE_BLUEPRINT_SCHEMA: JsonSchema = objectSchema(
  '完整 案件蓝图；不可变，全部分支共享',
  {
    caseId: stringSchema('案件稳定 ID', { minLength: 1 }),
    caseType: stringSchema('案件形态', { enum: ['murder', 'mystery', 'daily'] }),
    caseName: stringSchema('案件名', { minLength: 1 }),
    scale: stringSchema('案件规模提示（可选）', { enum: ['micro', 'standard', 'ensemble'] }),
    uiTerminology: uiTerminologySchema,
    premise: premiseSchema,
    worldTruth: worldTruthSchema,
    locations: arraySchema(locationSchema, '空间舞台列表', { minItems: 1 }),
    npcs: arraySchema(npcDefinitionSchema, 'NPC 列表（允许为空）'),
    keyEvidence: arraySchema(keyEvidenceSchema, '核心与误导证据（允许为空）'),
    riskRules: riskRulesSchema,
    verdictSpec: verdictSpecSchema,
    tropeFingerprint: tropeFingerprintSchema,
  },
  [
    'caseId',
    'caseType',
    'caseName',
    'uiTerminology',
    'premise',
    'worldTruth',
    'locations',
    'npcs',
    'keyEvidence',
    'riskRules',
    'verdictSpec',
    'tropeFingerprint',
  ],
)

/* ------------------------------------------------------------------ */
/* 六个工具 Schema                                                     */
/* ------------------------------------------------------------------ */

const noteSchema = objectSchema(
  '自由观察笔记',
  {
    category: stringSchema('分类，如 观察 / 环境 / 气味', { minLength: 1 }),
    text: stringSchema('笔记正文', { minLength: 1 }),
  },
  ['category', 'text'],
)

const suspicionSchema = objectSchema(
  '新疑点',
  { text: stringSchema('疑点文本', { minLength: 1 }) },
  ['text'],
)

const resolvedSuspicionSchema = objectSchema(
  '已解决疑点',
  {
    idOrText: stringSchema('疑点 ID 或原文', { minLength: 1 }),
    resolutionNote: stringSchema('解决依据（可选）'),
  },
  ['idOrText'],
)

const linkSchema = objectSchema(
  '证据/笔记之间的关系',
  {
    fromId: stringSchema('证据 ID 或笔记 ID', { minLength: 1 }),
    toId: stringSchema('证据 ID 或笔记 ID', { minLength: 1 }),
    relation: stringSchema('关系', { enum: ['支撑', '矛盾', '关联'] }),
    note: stringSchema('关系说明（可选）'),
  },
  ['fromId', 'toId', 'relation'],
)

const npcDeltaSchema = objectSchema(
  'NPC 态度/信任/敌意增量',
  {
    npcId: stringSchema('蓝图中的 NPC ID', { minLength: 1 }),
    attitude: stringSchema('新态度（可选）', { enum: ['cooperative', 'guarded', 'hostile', 'fled'] }),
    locationId: stringSchema('NPC 移动到哪个地点（可选，必须是蓝图地点 ID）'),
    reason: stringSchema('变化原因（可选）'),
  },
  ['npcId'],
)

const riskDeltaSchema = objectSchema(
  'Risk 增量；只有明确触发 riskRules.triggers 时才填 1；Risk 不可降',
  {
    delta: integerSchema('Risk 变化（只能 0 或 1）', { enum: [0, 1] }),
    reason: stringSchema('触发原因；填 1 时必填'),
  },
  ['delta'],
)

const optionListSchema = (description: string, minItems: number, maxItems: number): JsonSchema =>
  arraySchema(stringSchema('纯文本行动建议，不带 cost 字段', { minLength: 1 }), description, { minItems, maxItems })

const setSceneOptionsTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'set_scene_options',
    description: '场景生成阶段：提交 50-100 字导语与 3 个覆盖不同题材的场景候选。',
    parameters: objectSchema(
      '场景生成参数',
      {
        intro: stringSchema('50-100 字纯氛围导语', { minLength: 1 }),
        options: arraySchema(
          objectSchema(
            '场景候选',
            {
              caseName: stringSchema('案件名', { minLength: 1 }),
              sceneName: stringSchema('场景名', { minLength: 1 }),
              sceneDesc: stringSchema('场景描述', { minLength: 1 }),
              genreHint: stringSchema('题材提示', { minLength: 1 }),
              playerHook: stringSchema('玩家入口：一句话说明玩家以什么身份、为什么在这个现场（零剧透、不写姓名/性别）', { minLength: 1 }),
            },
            ['caseName', 'sceneName', 'sceneDesc', 'genreHint', 'playerHook'],
          ),
          '必须恰好 3 个场景候选',
          { minItems: 3, maxItems: 3 },
        ),
      },
      ['intro', 'options'],
    ),
  },
}

const saveCaseOutlineTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'save_case_outline',
    description: '真相生成/修正阶段：提交完整 CaseBlueprint（不可变世界事实与终局判据）。',
    parameters: CASE_BLUEPRINT_SCHEMA,
  },
}

const startGameTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'start_game',
    description: '开场阶段：一次原子提交开场正文、1-4 条纯文本选项、首批证据/笔记/疑点与初始地点。',
    parameters: objectSchema(
      '原子开场参数',
      {
        body: stringSchema('完整开场正文', { minLength: 1 }),
        options: optionListSchema('1-4 条纯文本行动建议：只能来自开场已出现的人、物、地点', 1, 4),
        unlockedEvidenceIds: stringListSchema('开场已实际触发的核心证据 ID'),
        notes: arraySchema(noteSchema, '开场风味观察'),
        suspicions: arraySchema(suspicionSchema, '开场自然产生的疑点'),
        sceneLocationId: stringSchema('蓝图中的地点 ID；省略=初始地点'),
        sceneImage: stringSchema('可选画面描述（<=200 字）', { maxLength: 200 }),
      },
      ['body', 'options'],
    ),
  },
}

const submitTurnTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'submit_turn',
    description: '行动回合：一次原子提交正文与状态增量；body 优先，其余字段只同步真实变化。',
    parameters: objectSchema(
      '行动回合参数',
      {
        body: stringSchema('完整叙事正文', { minLength: 1 }),
        options: optionListSchema('1-4 条纯文本行动建议：每条都要有本回合正文锚点，不得指向未发现内容', 0, 4),
        unlockedEvidenceIds: stringListSchema('本回合真实触发的核心证据 ID'),
        notes: arraySchema(noteSchema, '本回合新笔记'),
        suspicions: arraySchema(suspicionSchema, '本回合新疑点'),
        resolvedSuspicions: arraySchema(resolvedSuspicionSchema, '本回合解决的疑点'),
        links: arraySchema(linkSchema, '已发现证据/笔记之间的关系'),
        npcDeltas: arraySchema(npcDeltaSchema, 'NPC 状态增量'),
        riskDelta: riskDeltaSchema,
        sceneLocationId: stringSchema('目标地点 ID；必须与当前地点直连'),
        sceneImage: stringSchema('可选画面描述（<=200 字）', { maxLength: 200 }),
      },
      ['body'],
    ),
  },
}

const reboundNpcDeltaSchema = objectSchema(
  '回弹现场 NPC 的态度变化（不允许移动地点，不允许 fled；填写即要求态度与原因齐全）',
  {
    npcId: stringSchema('当前地点在场的 NPC ID', { minLength: 1 }),
    attitude: stringSchema('新态度（回弹阶段不允许 fled）', { enum: ['cooperative', 'guarded', 'hostile'] }),
    reason: stringSchema('变化原因'),
  },
  ['npcId', 'attitude', 'reason'],
)

const reboundRiskDeltaSchema = objectSchema(
  'Risk 增量：整数 0..maxRisk，必须说明理由；Risk 不可降',
  {
    delta: integerSchema('Risk 变化，0 到本局 maxRisk 的整数', { minimum: 0 }),
    reason: stringSchema('为什么是这个档位；即使填 0 也要写清为什么不升温', { minLength: 1 }),
  },
  ['delta', 'reason'],
)

/**
 * 指认回弹阶段专属的 submit_turn 契约。
 *
 * 与普通回合的差异是物理性的：
 * - 删掉 unlockedEvidenceIds / sceneLocationId，避免模型在回弹里顺手送核心证据或让玩家移动；
 * - riskDelta 从 0|1 放宽到 0..maxRisk（由后果 AI 裁量，程序只校验边界）；
 * - 新增 consequenceType，用单一枚举表达「还能继续 / 当场结案 / 社会性死亡」。
 * 工具名仍然是 submit_turn，不新增第 7 个工具。
 */
export const ACCUSATION_REBOUND_TOOL: GameToolDef = {
  type: 'function',
  function: {
    name: 'submit_turn',
    description: '指认回弹：一次提交被驳回后的现场反应、选项与 Risk 增量；不得解锁证据、不得移动地点、不得宣布结局。',
    parameters: objectSchema(
      '指认回弹参数',
      {
        body: stringSchema('被驳回后的现场反应正文', { minLength: 1 }),
        options: optionListSchema('1-4 条纯文本行动建议：只写现场能做的收场/转向/核实，不得指向未发现内容', 1, 4),
        consequenceType: stringSchema('这次驳回的后果类型', {
          enum: ['reaction', 'case_closed', 'social_fail'],
        }),
        riskDelta: reboundRiskDeltaSchema,
        notes: arraySchema(noteSchema, '现场观察笔记'),
        suspicions: arraySchema(suspicionSchema, '现场新疑点'),
        resolvedSuspicions: arraySchema(resolvedSuspicionSchema, '现场解开的疑点'),
        links: arraySchema(linkSchema, '已发现证据/笔记之间的关系'),
        npcDeltas: arraySchema(reboundNpcDeltaSchema, '当前地点在场 NPC 的态度变化'),
        sceneImage: stringSchema('可选画面描述（<=200 字）', { maxLength: 200 }),
      },
      ['body', 'consequenceType', 'riskDelta'],
    ),
  },
}

const feedbackMindPalaceTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'feedback_mind_palace',
    description: '推理复盘阶段：只给已发现证据的逻辑反馈，不推进回合、不结束游戏。',
    parameters: objectSchema(
      '思维殿堂反馈参数',
      {
        mode: stringSchema('反馈模式', { enum: ['guide', 'correct', 'complete'] }),
        feedback: stringSchema('面向玩家的第二人称推理反馈', { minLength: 1 }),
      },
      ['mode', 'feedback'],
    ),
  },
}

const submitVerdictTool: GameToolDef = {
  type: 'function',
  function: {
    name: 'submit_verdict',
    description: '终局裁决：一次完成玩家主张理解与语义判定；程序在应用前做引用证据与证据下限硬校验。',
    parameters: objectSchema(
      '终局裁决参数',
      {
        targetText: stringSchema('从玩家陈述中提取的指认对象/核心症结', { minLength: 1 }),
        conclusionText: stringSchema('从玩家陈述中提取的核心机制/真相阐述', { minLength: 1 }),
        citedEvidenceIds: stringListSchema('引用的已发现证据 ID'),
        unmappedQuotes: stringListSchema('无法匹配到已知证据的原句片段'),
        verdict: stringSchema('语义裁决', { enum: ['win', 'lose'] }),
        loseReasonType: stringSchema('失败类型（win 时省略）', {
          enum: ['wrong_target', 'wrong_mechanism', 'insufficient_evidence'],
        }),
        reason: stringSchema('对照 verdictSpec / validProofPaths 的判定说明', { minLength: 1 }),
        missingEvidenceIds: stringListSchema('玩家漏掉的关键拼图 ID'),
      },
      ['targetText', 'conclusionText', 'citedEvidenceIds', 'unmappedQuotes', 'verdict', 'reason'],
    ),
  },
}

export const TOOL_DEFS: readonly GameToolDef[] = [
  setSceneOptionsTool,
  saveCaseOutlineTool,
  startGameTool,
  submitTurnTool,
  feedbackMindPalaceTool,
  submitVerdictTool,
]

/* ------------------------------------------------------------------ */
/* 阶段白名单                                                          */
/* ------------------------------------------------------------------ */

export const STAGE_TOOL_WHITELIST: Readonly<Partial<Record<StageId, readonly ToolName[]>>> = {
  scene_generate: ['set_scene_options'],
  truth_generate: ['save_case_outline'],
  truth_revise: ['save_case_outline'],
  truth_review: [],
  opening: ['start_game'],
  turn: ['submit_turn'],
  accusation_rebound: ['submit_turn'],
  reasoning: ['feedback_mind_palace'],
  accuse: ['submit_verdict'],
  epilogue: [],
}

/** 同名工具在不同阶段的专属契约：目前只有 accusation_rebound 覆盖 submit_turn。 */
const STAGE_TOOL_OVERRIDES: Readonly<Partial<Record<StageId, Partial<Record<ToolName, GameToolDef>>>>> = {
  accusation_rebound: { submit_turn: ACCUSATION_REBOUND_TOOL },
}

export function getStageTools(stage: string): ToolName[] {
  if (!isStageId(stage)) return []
  return [...(STAGE_TOOL_WHITELIST[stage] ?? [])]
}

/**
 * 阶段实际下发的工具定义（含阶段专属 Schema）。
 * 过程面板必须记录这里真正发出去的 Schema，不能按工具名从 TOOL_DEFS 反推。
 */
export function getStageToolDefs(stage: string): GameToolDef[] {
  const overrides = isStageId(stage) ? (STAGE_TOOL_OVERRIDES[stage] ?? {}) : {}
  return getStageTools(stage)
    .map((name) => overrides[name] ?? getToolDef(name))
    .filter((tool): tool is GameToolDef => !!tool)
}

export function isToolAllowed(stage: string, toolName: string): boolean {
  return getStageTools(stage).includes(toolName as ToolName)
}

export function getToolDef(toolName: ToolName): GameToolDef | undefined {
  return TOOL_DEFS.find((tool) => tool.function.name === toolName)
}
