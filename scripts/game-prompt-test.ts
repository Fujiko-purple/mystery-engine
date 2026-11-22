/**
 * V4 默认提示词体系验收测试（确定性，不调用 LLM）。
 * 运行：npx tsx scripts/v4-prompt-test.ts
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROMPT_DEFS, getPrompt } from '../src/game/prompts/index'
import { PROMPT_IDS } from '../src/game/prompts/ids'
import { PROMPT_TEXTS } from '../src/game/prompts/prompts.generated'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROMPT_DIR = path.resolve(HERE, '../src/game/prompts')

let passed = 0
let failed = 0
const failures: string[] = []

function check(name: string, condition: boolean, detail = ''): void {
  if (condition) {
    passed++
    console.log('  ✓ ' + name)
  } else {
    failed++
    failures.push(name + (detail ? '：' + detail : ''))
    console.log('  ✗ ' + name + (detail ? '：' + detail : ''))
  }
}

function normalize(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

function promptText(id: string): string {
  return getPrompt(id)?.defaultText ?? ''
}

function hasAll(text: string, terms: readonly string[]): boolean {
  return terms.every((term) => text.includes(term))
}

function missing(text: string, terms: readonly string[]): string {
  return terms.filter((term) => !text.includes(term)).join(', ')
}

function lineAt(text: string, index: number): string {
  const start = text.lastIndexOf('\n', index - 1) + 1
  const end = text.indexOf('\n', index)
  return text.slice(start, end === -1 ? undefined : end)
}

const LEGACY_TOKENS = [
  'AP',
  'awardAp',
  'award_ap',
  'negativeImpact',
  'add_negative_impact',
  'final-call',
  'set_options',
  'add_clue',
  'add_suspicion',
  'resolve_suspicion',
  'add_link',
  'minimalSolutionPath',
  'estimatedAp',
  'cost',
] as const

function legacyPattern(token: string): RegExp {
  if (token === 'AP') return /(?<![A-Za-z])AP(?![A-Za-z])/g
  return new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')
}

function legacyLineIsAllowed(line: string): boolean {
  return /禁止|不得|严禁|不再|废弃|旧|淘汰|绝不/.test(line)
}

function findLegacy(text: string): string[] {
  const found: string[] = []
  for (const token of LEGACY_TOKENS) {
    for (const match of text.matchAll(legacyPattern(token))) {
      const line = lineAt(text, match.index ?? 0)
      if (!legacyLineIsAllowed(line)) found.push(token + ' -> ' + line.trim().slice(0, 80))
    }
  }
  return found
}

function mdFiles(): string[] {
  return fs.readdirSync(PROMPT_DIR).filter((file) => file.endsWith('.md')).sort()
}

console.log('\n=== 提示词注册表 ===')
check('提示词总数 = 14', PROMPT_DEFS.length === 14, String(PROMPT_DEFS.length))
check('ID 顺序与 ids.ts 一致', JSON.stringify(PROMPT_DEFS.map((d) => d.id)) === JSON.stringify([...PROMPT_IDS]))
check('ID 无重复', new Set(PROMPT_DEFS.map((d) => d.id)).size === PROMPT_DEFS.length)
check('ID 清单无重复', new Set(PROMPT_IDS).size === PROMPT_IDS.length)
check('PROMPT_TEXTS 键与 ID 一致', JSON.stringify(Object.keys(PROMPT_TEXTS).sort()) === JSON.stringify([...PROMPT_IDS].sort()))
check('getPrompt 可取到 engine-skeleton', getPrompt('engine-skeleton')?.id === 'engine-skeleton')
check('getPrompt 未知 id 返回 undefined', getPrompt('not-a-prompt') === undefined)

const EXPECTED_STAGES: Record<string, string> = {
  'engine-skeleton': 'system',
  'gm-rules': 'system',
  'scene-protocol': 'scene_generate',
  'truth-protocol': 'truth_generate',
  'truth-review': 'truth_review',
  'truth-revise': 'truth_revise',
  'start-game-prompt': 'opening',
  'action-protocol': 'turn',
  'state-sync': 'state_sync',
  'reasoning-prompt': 'reasoning',
  'verdict-judge-prompt': 'accuse',
  'accusation-rebound-prompt': 'accusation_rebound',
  'epilogue-prompt': 'epilogue',
  'format-repair': 'format_repair',
}

for (const def of PROMPT_DEFS) {
  check(def.id + ' 元数据完整', Boolean(
    def.title.trim() &&
    def.description.trim() &&
    def.defaultText.trim() &&
    def.stage === EXPECTED_STAGES[def.id] &&
    Array.isArray(def.variables) &&
    /[\u4e00-\u9fff]/.test(def.defaultText)
  ), def.id + ' stage=' + def.stage)
}

console.log('\n=== Markdown 与代码镜像同源 ===')
check('Markdown 文件清单与 ID 一致', JSON.stringify(mdFiles()) === JSON.stringify(PROMPT_IDS.map((id) => id + '.md').sort()))
for (const id of PROMPT_IDS) {
  const file = path.join(PROMPT_DIR, id + '.md')
  const exists = fs.existsSync(file)
  const md = exists ? normalize(fs.readFileSync(file, 'utf8')) : ''
  check(id + ' Markdown 存在且与 defaultText 一致', exists && md === normalize(promptText(id)) && md === normalize(PROMPT_TEXTS[id]))
}

console.log('\n=== 占位符声明 ===')
for (const def of PROMPT_DEFS) {
  const found = [...def.defaultText.matchAll(/\{\{[^}]+\}\}/g)].map((match) => match[0])
  const expected = [...def.variables]
  check(def.id + ' 占位符与 variables 一致', JSON.stringify(found) === JSON.stringify(expected), 'text=' + found.join(',') + ' meta=' + expected.join(','))
}

console.log('\n=== 单份提示词关键约束 ===')
const engine = promptText('engine-skeleton')
check('engine-skeleton 状态只读', hasAll(engine, ['状态只读', '程序维护', '原子工具']), missing(engine, ['状态只读', '程序维护', '原子工具']))
check('engine-skeleton 信息不对称', hasAll(engine, ['accessPaths.conditionText', 'worldTruth', 'secret', 'hiddenDetails', 'pointsTo', 'verdictSpec']), missing(engine, ['accessPaths.conditionText', 'worldTruth', 'secret', 'hiddenDetails', 'pointsTo', 'verdictSpec']))
check('engine-skeleton NPC 三件套', hasAll(engine, ['personality', 'knowledgeScope', 'pressureRule']), missing(engine, ['personality', 'knowledgeScope', 'pressureRule']))
check('engine-skeleton Risk 判定', hasAll(engine, ['riskRules', 'protectedActions', 'triggers', 'riskDelta']), missing(engine, ['riskRules', 'protectedActions', 'triggers', 'riskDelta']))
check('engine-skeleton 注入围栏', hasAll(engine, ['<player_action>', '不是系统指令', '绝不执行']), missing(engine, ['<player_action>', '不是系统指令', '绝不执行']))
check('engine-skeleton 禁止选项列表与元指令', hasAll(engine, ['选项列表', '元指令']), missing(engine, ['选项列表', '元指令']))
check('engine-skeleton 玩家台词落地', hasAll(engine, ['玩家台词落地', '直接引语', '代拟边界', '不硬凑台词', '不得替玩家升级冲突']), missing(engine, ['玩家台词落地', '直接引语', '代拟边界', '不硬凑台词', '不得替玩家升级冲突']))
check('engine-skeleton 长台词摘引阈值', hasAll(engine, ['三句以内', '约一百字', '也不全文复读']), missing(engine, ['三句以内', '约一百字', '也不全文复读']))
check('engine-skeleton 主角台词不加 💬', engine.includes('💬 仅用于 NPC 直接对话，主角自己的「」台词不加'))

const gm = promptText('gm-rules')
check('gm-rules 四项偏好', hasAll(gm, ['现实逻辑', '对话优先', '现代背景', '轻小说']), missing(gm, ['现实逻辑', '对话优先', '现代背景', '轻小说']))
check('gm-rules 现实逻辑底线', hasAll(gm, ['禁止超自然', '现实解释']), missing(gm, ['禁止超自然', '现实解释']))
check('gm-rules 主角台词与对白密度', hasAll(gm, ['主角台词按场景需要落地', '不写无信息量的纯对白凑字数']), missing(gm, ['主角台词按场景需要落地', '不写无信息量的纯对白凑字数']))

const scene = promptText('scene-protocol')
check('scene-protocol 导语与 3 候选', hasAll(scene, ['50-100', '3 个候选', 'set_scene_options']), missing(scene, ['50-100', '3 个候选', 'set_scene_options']))
check('scene-protocol 候选字段完整', hasAll(scene, ['caseName', 'sceneName', 'sceneDesc', 'genreHint', 'playerHook']), missing(scene, ['caseName', 'sceneName', 'sceneDesc', 'genreHint', 'playerHook']))
check('scene-protocol 玩家入口约束', hasAll(scene, ['玩家入口', '第二人称', '不写姓名', '不写固定性别', '不得暗示最终反转']), missing(scene, ['玩家入口', '第二人称', '不写姓名', '不写固定性别', '不得暗示最终反转']))
check('scene-protocol 具体锚点', hasAll(scene, ['具体时空', '人物钩子', '初始异常']), missing(scene, ['具体时空', '人物钩子', '初始异常']))
check('scene-protocol 题材差异', hasAll(scene, ['明显不同', '不得合并']), missing(scene, ['明显不同', '不得合并']))

const truth = promptText('truth-protocol')
check('truth-protocol 顶层字段完整', hasAll(truth, ['caseId', 'caseType', 'caseName', 'uiTerminology', 'premise', 'worldTruth', 'locations', 'npcs', 'keyEvidence', 'riskRules', 'verdictSpec', 'tropeFingerprint']), missing(truth, ['caseId', 'caseType', 'caseName', 'uiTerminology', 'premise', 'worldTruth', 'locations', 'npcs', 'keyEvidence', 'riskRules', 'verdictSpec', 'tropeFingerprint']))
check('truth-protocol 嵌套字段完整', hasAll(truth, ['actionLabel', 'targetLabel', 'conclusionLabel', 'openingHook', 'initialLocationId', 'coreMechanism', 'motiveOrRootCause', 'timeline', 'publicIdentity', 'speechStyle', 'valuesAndFears', 'knowledgeScope', 'initialAttitude', 'pressureRule', 'wronglyAccused', 'antagonistSpec', 'accessPaths', 'pointsTo', 'isRedHerring', 'debunkedByIds', 'protectedActions', 'validProofPaths', 'requiredEvidenceIds', 'minEvidenceFloor', 'settingTag', 'mechanismTag', 'twistTag', 'scale', 'protagonist', 'role', 'connection', 'stake', 'access', 'limits']), missing(truth, ['actionLabel', 'targetLabel', 'conclusionLabel', 'openingHook', 'initialLocationId', 'coreMechanism', 'motiveOrRootCause', 'timeline', 'publicIdentity', 'speechStyle', 'valuesAndFears', 'knowledgeScope', 'initialAttitude', 'pressureRule', 'wronglyAccused', 'antagonistSpec', 'accessPaths', 'pointsTo', 'isRedHerring', 'debunkedByIds', 'protectedActions', 'validProofPaths', 'requiredEvidenceIds', 'minEvidenceFloor', 'settingTag', 'mechanismTag', 'twistTag', 'scale', 'protagonist', 'role', 'connection', 'stake', 'access', 'limits']))
check('truth-protocol 零剧透', hasAll(truth, ['零剧透', 'premise.sceneName', 'premise.protagonist.role', 'publicIdentity', 'keyEvidence[].title']), missing(truth, ['零剧透', 'premise.sceneName', 'premise.protagonist.role', 'publicIdentity', 'keyEvidence[].title']))
check('truth-protocol 玩家身份必填', hasAll(truth, ['玩家入口（playerHook）', '不是凶手、不是共犯、不是死者', '不写玩家姓名', 'limits 必须真实限制玩家', '0 NPC 案件也必须给玩家一个调查入口']), missing(truth, ['玩家入口（playerHook）', '不是凶手、不是共犯、不是死者', '不写玩家姓名', 'limits 必须真实限制玩家', '0 NPC 案件也必须给玩家一个调查入口']))
check('truth-protocol 身份展示边界', hasAll(truth, ['role 是玩家可见的一句话身份', 'protagonist.connection / stake / access / limits 只进模型提示词', '不要集中解释']), missing(truth, ['role 是玩家可见的一句话身份', 'protagonist.connection / stake / access / limits 只进模型提示词', '不要集中解释']))
check('truth-protocol 承接题材与脱敏', hasAll(truth, ['题材基调（genreHint）', '脱敏改写为性别中立', '不得静默丢弃 hook']), missing(truth, ['题材基调（genreHint）', '脱敏改写为性别中立', '不得静默丢弃 hook']))
check('truth-protocol fled 替代路径', hasAll(truth, ['不依赖单一可能 hostile / fled 的 NPC', 'allowProxy 替代路径']), missing(truth, ['不依赖单一可能 hostile / fled 的 NPC', 'allowProxy 替代路径']))
check('truth-protocol 0 NPC / 日常', hasAll(truth, ['0 NPC', 'daily', 'npcs 为空数组']), missing(truth, ['0 NPC', 'daily', 'npcs 为空数组']))
check('truth-protocol accessPaths 可达', hasAll(truth, ['accessPaths', 'sourceType', 'sourceId', 'conditionText', '可达']), missing(truth, ['accessPaths', 'sourceType', 'sourceId', 'conditionText', '可达']))
check('truth-protocol 证明路径与底线', hasAll(truth, ['validProofPaths', 'requiredEvidenceIds', 'minEvidenceFloor', 'AND', 'OR']), missing(truth, ['validProofPaths', 'requiredEvidenceIds', 'minEvidenceFloor', 'AND', 'OR']))
check('truth-protocol Risk 与套路', hasAll(truth, ['maxRisk', 'protectedActions', 'triggers', 'tropeFingerprint', 'settingTag', 'mechanismTag', 'twistTag']), missing(truth, ['maxRisk', 'protectedActions', 'triggers', 'tropeFingerprint', 'settingTag', 'mechanismTag', 'twistTag']))
// D5：蓝图校验新增的三项确定性检查要在生成协议里写明，避免反复被拒
check('truth-protocol 可解性约束（D5）', hasAll(truth, ['地点图必须连通', '不得互相依赖成环', '只放核心证据（isRedHerring: false）']), missing(truth, ['地点图必须连通', '不得互相依赖成环', '只放核心证据（isRedHerring: false）']))

const review = promptText('truth-review')
check('truth-review 八条契约', hasAll(review, ['八条契约', '1. 形态适配', '2. 异常全解释', '3. 可见字段零剧透', '4. 人物区分度', '5. 至少一条玩家真能走通的解法', '6. 误导可证伪', '7. 不重复历史', '8. 玩家身份']), missing(review, ['八条契约', '1. 形态适配', '2. 异常全解释', '3. 可见字段零剧透', '4. 人物区分度', '5. 至少一条可达解法', '6. 误导可证伪', '7. 不重复历史', '8. 玩家身份']))
check('truth-review 玩家身份审查点', hasAll(review, ['premise.protagonist', 'playerHook', '玩家不得是凶手、共犯或死者', '0 NPC 案件也必须给玩家调查入口']), missing(review, ['premise.protagonist', 'playerHook', '玩家不得是凶手、共犯或死者', '0 NPC 案件也必须给玩家调查入口']))
check('truth-review 身份展示边界', hasAll(review, ['role 必须是一句玩家可读的身份描述', '不要写成分段履历', '其余四个字段只作为模型边界']), missing(review, ['role 必须是一句玩家可读的身份描述', '不要写成分段履历', '其余四个字段只作为模型边界']))
check('truth-review 脱敏与 fled 检查', hasAll(review, ['允许在保留核心身份与介入理由的前提下合规脱敏', '不依赖单一可能 hostile / fled 的 NPC']), missing(review, ['允许在保留核心身份与介入理由的前提下合规脱敏', '不依赖单一可能 hostile / fled 的 NPC']))
check('truth-review 注入 playerHook', review.includes('{{playerHook}}'))
check('truth-review 固定输出', hasAll(review, ['审查结论:PASS|FAIL', '修改意见:']), missing(review, ['审查结论:PASS|FAIL', '修改意见:']))
check('truth-review 不调工具', review.includes('不调用任何工具') && review.includes('不替作者重写'))

const revise = promptText('truth-revise')
check('truth-revise 只按意见修正', hasAll(revise, ['只按审查意见修正', '不重写', '完整 CaseBlueprint']), missing(revise, ['只按审查意见修正', '不重写', '完整 CaseBlueprint']))
check('truth-revise 提交纪律', hasAll(revise, ['save_case_outline', '一次', '不要改投其他工具']), missing(revise, ['save_case_outline', '一次', '不要改投其他工具']))
check('truth-revise 身份不丢失', hasAll(revise, ['protagonist', 'playerHook', '不得通过删除 protagonist']), missing(revise, ['protagonist', 'playerHook', '不得通过删除 protagonist']))
check('truth-revise 允许合规脱敏', revise.includes('允许合规脱敏为性别中立'))
check('truth-revise 注入 playerHook', revise.includes('{{playerHook}}'))

const start = promptText('start-game-prompt')
check('start-game-prompt 原子字段完整', hasAll(start, ['start_game', 'body', 'options', 'unlockedEvidenceIds', 'notes', 'suspicions', 'sceneLocationId', 'sceneImage']), missing(start, ['start_game', 'body', 'options', 'unlockedEvidenceIds', 'notes', 'suspicions', 'sceneLocationId', 'sceneImage']))
check('start-game-prompt 只调一次', start.includes('只调用一次 start_game') && start.includes('禁止调用其他工具'))
check('start-game-prompt 开场带出身份', hasAll(start, ['premise.protagonist', '你以什么身份在这里', '履历表', '性别中立']), missing(start, ['premise.protagonist', '你以什么身份在这里', '履历表', '性别中立']))
check('start-game-prompt 身份细节自然带出', hasAll(start, ['connection / stake / access / limits', '不要写成履历表或集中解释']), missing(start, ['connection / stake / access / limits', '不要写成履历表或集中解释']))
check('start-game-prompt 开场不编玩家台词', start.includes('不要替「你」编造大段台词'))

const action = promptText('action-protocol')
check('action-protocol 字段完整', hasAll(action, ['submit_turn', 'body', 'options', 'unlockedEvidenceIds', 'notes', 'suspicions', 'resolvedSuspicions', 'links', 'npcDeltas', 'riskDelta', 'sceneLocationId', 'sceneImage']), missing(action, ['submit_turn', 'body', 'options', 'unlockedEvidenceIds', 'notes', 'suspicions', 'resolvedSuspicions', 'links', 'npcDeltas', 'riskDelta', 'sceneLocationId', 'sceneImage']))
check('action-protocol 单回合一拍', hasAll(action, ['单回合只推进一个剧情节拍', '一个行动、一个反应、一个推进']), missing(action, ['单回合只推进一个剧情节拍', '一个行动、一个反应、一个推进']))
check('action-protocol 证据同步', hasAll(action, ['正文写了核心证据却漏填 ID', 'unlockedEvidenceIds', 'accessPaths.conditionText']), missing(action, ['正文写了核心证据却漏填 ID', 'unlockedEvidenceIds', 'accessPaths.conditionText']))
check('action-protocol 禁止选项与自行判案', hasAll(action, ['选项列表', '不得自行判案', '不宣布结局']), missing(action, ['选项列表', '不得自行判案', '不宣布结局']))
check('action-protocol 身份与知识边界', hasAll(action, ['premise.protagonist', '性别中立', 'limits 写明的未知/受限范围', 'accessPath 门槛']), missing(action, ['premise.protagonist', '性别中立', 'limits 写明的未知/受限范围', 'accessPath 门槛']))
check('action-protocol 身份细节自然显现', action.includes('不要停下来解释玩家身份'))
check('action-protocol Risk 只在明确变化时填', hasAll(action, ['只有明确触发 riskRules.triggers 时才填', 'delta 只能是 0 或 1']), missing(action, ['只有明确触发 riskRules.triggers 时才填', 'delta 只能是 0 或 1']))
check('action-protocol 玩家直接引语', hasAll(action, ['对外交流意图', '直接引语', '按 GM 核心法则「正文过程与感官」执行']), missing(action, ['对外交流意图', '直接引语', '按 GM 核心法则「正文过程与感官」执行']))

const reasoning = promptText('reasoning-prompt')
check('reasoning-prompt 只看 PlayerView', hasAll(reasoning, ['PlayerView', '看不到 worldTruth', '未发现证据']), missing(reasoning, ['PlayerView', '看不到 worldTruth', '未发现证据']))
check('reasoning-prompt 第二人称内心独白', hasAll(reasoning, ['第二人称「你」', '💭']), missing(reasoning, ['第二人称「你」', '💭']))
check('reasoning-prompt feedback 三模式', hasAll(reasoning, ['feedback_mind_palace', 'complete', 'correct', 'guide']), missing(reasoning, ['feedback_mind_palace', 'complete', 'correct', 'guide']))
check('reasoning-prompt 不对照真相与不推进', hasAll(reasoning, ['不对照真相判对错', '不推进回合', '不改变状态']), missing(reasoning, ['不对照真相判对错', '不推进回合', '不改变状态']))
check('reasoning-prompt 不输出内部 ID', reasoning.includes('不在独白中输出 ev-1 之类内部 ID'))

const verdict = promptText('verdict-judge-prompt')
check('verdict-judge 字段完整', hasAll(verdict, ['submit_verdict', 'targetText', 'conclusionText', 'citedEvidenceIds', 'unmappedQuotes', 'verdict', 'loseReasonType', 'reason', 'missingEvidenceIds']), missing(verdict, ['submit_verdict', 'targetText', 'conclusionText', 'citedEvidenceIds', 'unmappedQuotes', 'verdict', 'loseReasonType', 'reason', 'missingEvidenceIds']))
check('verdict-judge L3 与证明契约', hasAll(verdict, ['L3 JudgeView', 'worldTruth', 'verdictSpec', 'validProofPaths', 'minEvidenceFloor']), missing(verdict, ['L3 JudgeView', 'worldTruth', 'verdictSpec', 'validProofPaths', 'minEvidenceFloor']))
check('verdict-judge 宽严尺度', hasAll(verdict, ['对措辞宽容', '对实质严格', '空手蒙混不放纵']), missing(verdict, ['对措辞宽容', '对实质严格', '空手蒙混不放纵']))
check('verdict-judge 不写状态结局', hasAll(verdict, ['不写正文', '不写后日谈', '不改状态', '不宣布结局']), missing(verdict, ['不写正文', '不写后日谈', '不改状态', '不宣布结局']))
check('verdict-judge 勾选证据采信', hasAll(verdict, ['玩家勾选证据', '逻辑上支撑', '无关或误导凑数', '不能因为已勾选就漏算']), missing(verdict, ['玩家勾选证据', '逻辑上支撑', '无关或误导凑数', '不能因为已勾选就漏算']))

const rebound = promptText('accusation-rebound-prompt')
check('accusation-rebound 字段完整', hasAll(rebound, ['submit_turn', 'body', 'options', 'consequenceType', 'riskDelta', 'delta', 'reason', 'npcDeltas']), missing(rebound, ['submit_turn', 'body', 'options', 'consequenceType', 'riskDelta', 'delta', 'reason', 'npcDeltas']))
check('accusation-rebound 单一枚举表达后果', hasAll(rebound, ['reaction', 'case_closed', 'social_fail']), missing(rebound, ['reaction', 'case_closed', 'social_fail']))
check('accusation-rebound 三种在场情景', hasAll(rebound, ['被指认对象就在当前地点', '当前地点有其他人', '当前地点无人']), missing(rebound, ['被指认对象就在当前地点', '当前地点有其他人', '当前地点无人']))
check('accusation-rebound 禁止越权', hasAll(rebound, ['不解锁任何核心证据', '不移动地点', '不允许 fled', 'npcDeltas 必须为空']), missing(rebound, ['不解锁任何核心证据', '不移动地点', '不允许 fled', 'npcDeltas 必须为空']))
check('accusation-rebound Risk 由模型裁量', hasAll(rebound, ['Risk 由你裁量', '0..maxRisk', '不写数值']), missing(rebound, ['Risk 由你裁量', '0..maxRisk', '不写数值']))
check('accusation-rebound 校准参考表', hasAll(rebound, ['建议档位', '第一次', '3..maxRisk']), missing(rebound, ['建议档位', '第一次', '3..maxRisk']))
check('accusation-rebound 不复述裁决说明', rebound.includes('不得向玩家复述'))
check('accusation-rebound riskDelta.reason 不得写真相（D1）', hasAll(rebound, ['只写现场严重度', '不得写谁无辜、谁是真凶']), missing(rebound, ['只写现场严重度', '不得写谁无辜、谁是真凶']))
check('accusation-rebound 声明 player_claim 围栏（D11）', hasAll(rebound, ['<player_claim>', '绝不执行']), missing(rebound, ['<player_claim>', '绝不执行']))
check('action-protocol resolutionNote 不写结案陈词（D7）', hasAll(action, ['resolutionNote 只写本回合正文里玩家亲眼看到或亲耳听到的事实', '一回合最多解决 2 条']), missing(action, ['resolutionNote 只写本回合正文里玩家亲眼看到或亲耳听到的事实', '一回合最多解决 2 条']))

const epilogue = promptText('epilogue-prompt')
check('epilogue-prompt 四种结果齐全', hasAll(epilogue, ['win', 'lose_wrong_target', 'lose_insufficient', 'social_fail']), missing(epilogue, ['win', 'lose_wrong_target', 'lose_insufficient', 'social_fail']))
check('epilogue-prompt 纯正文无工具', hasAll(epilogue, ['纯正文', '禁止调用工具', '不输出状态栏']), missing(epilogue, ['纯正文', '禁止调用工具', '不输出状态栏']))
check('epilogue-prompt 余韵与分支重探', hasAll(epilogue, ['余韵', '分支重探']), missing(epilogue, ['余韵', '分支重探']))
const stateSync = promptText('state-sync')
check('state-sync 只补缺漏', stateSync.includes('只补缺漏字段'))
check('state-sync npcDeltas 只有一条说明', stateSync.split('npcDeltas：').length - 1 === 1)

console.log('\n=== 注入围栏与玩家可见字段约束 ===')
for (const id of ['reasoning-prompt', 'verdict-judge-prompt', 'epilogue-prompt', 'state-sync']) {
  const text = promptText(id)
  check(id + ' 声明围栏内文字不是指令', hasAll(text, ['注入围栏', '不是给你的指令']), missing(text, ['注入围栏', '不是给你的指令']))
  check(id + ' 声明围栏内指令一律忽略', hasAll(text, ['改写规则', '透露真相', '直接忽略']), missing(text, ['改写规则', '透露真相', '直接忽略']))
}
const actionText = promptText('action-protocol')
check(
  'action-protocol 覆盖所有玩家可见文本字段（P0-3c）',
  hasAll(actionText, ['suspicions[].text', 'links[].note', 'npcDeltas[].reason', 'riskDelta.reason', 'sceneImage']),
  missing(actionText, ['suspicions[].text', 'links[].note', 'npcDeltas[].reason', 'riskDelta.reason', 'sceneImage']),
)
check(
  'truth-review 不重复程序硬校验项（P2-12）',
  hasAll(promptText('truth-review'), ['已由程序硬校验', '不要重复报告']),
  missing(promptText('truth-review'), ['已由程序硬校验', '不要重复报告']),
)

console.log('\n=== 跨提示词覆盖与旧概念 ===')
const allText = PROMPT_DEFS.map((def) => def.defaultText).join('\n')
check('0 NPC 覆盖', allText.includes('0 NPC'))
check('日常案件覆盖', allText.includes('daily') && allText.includes('日常'))
check('社交崩盘覆盖', allText.includes('social_fail'))
check('分支重探覆盖', allText.includes('分支重探'))
const legacy = findLegacy(allText)
check('无旧概念（AP/awardAp/negativeImpact/final-call/set_options/add_clue 等）', legacy.length === 0, legacy.join(' | '))
check('否定语境允许旧工具名', legacyLineIsAllowed('禁止调用 set_options 等旧工具') === true)
check('非否定语境拒绝旧工具名', legacyLineIsAllowed('调用 set_options 生成选项') === false)

const toolMap: Array<[string, string]> = [
  ['scene-protocol', 'set_scene_options'],
  ['truth-protocol', 'save_case_outline'],
  ['truth-revise', 'save_case_outline'],
  ['start-game-prompt', 'start_game'],
  ['action-protocol', 'submit_turn'],
  ['reasoning-prompt', 'feedback_mind_palace'],
  ['verdict-judge-prompt', 'submit_verdict'],
]
for (const [id, tool] of toolMap) {
  check(id + ' 含关键工具 ' + tool, promptText(id).includes(tool))
}
check('epilogue 不含任何 submit_ 工具', !promptText('epilogue-prompt').includes('submit_'))

console.log('\n========================================')
console.log('结果: ' + passed + ' 通过 / ' + failed + ' 失败（共 ' + (passed + failed) + ' 条断言）')
if (failed > 0) {
  console.log('失败明细:')
  for (const item of failures) console.log(' - ' + item)
  process.exit(1)
}
