import { validateCaseBlueprint, containsLikelySpoiler } from '../src/game/engine/blueprint-validation'

let pass = 0
let fail = 0
function check(name: string, ok: boolean) {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name) }
}
function base(): Record<string, unknown> {
  return {
    caseId: 'case-test',
    caseType: 'daily',
    caseName: '雨天的失物',
    scale: 'micro',
    uiTerminology: { actionLabel: '说出真相', targetLabel: '关键缘由', conclusionLabel: '事情原委' },
    premise: {
      sceneName: '旧书店',
      sceneDesc: '雨夜,一本旧书里夹着陌生人的车票。',
      openingHook: '车票为什么在这里?',
      initialLocationId: 'loc-1',
      protagonist: {
        role: '受托整理旧书的临时店员',
        connection: '店主是介绍你来做临时工的老邻居',
        stake: '你想弄清这张车票为什么会被夹进店里要卖的书',
        access: '店主允许你整理柜台与借书登记',
        limits: '你不知道最近一周谁值过夜班',
      },
    },
    worldTruth: { summary: '店主误把书借给了常客。', coreMechanism: '借书登记写错行。', motiveOrRootCause: '一场误会。', timeline: [{ time: '傍晚', event: '常客借书', actors: [] }] },
    locations: [{ id: 'loc-1', name: '旧书店', publicDesc: '潮湿的旧书与木梯。', hiddenDetails: '柜台下有借书登记。', connectedIds: [] }],
    npcs: [],
    keyEvidence: [{
      id: 'ev-1', title: '借书登记上的错行', category: '记录', evidence: '登记表第七行与第八行写反了。', pointsTo: '书被常客借走。', isRedHerring: false,
      accessPaths: [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-1', conditionText: '检查柜台下的借书登记', requiredLocationId: 'loc-1' }],
    }],
    riskRules: { maxRisk: 3, protectedActions: ['常规探索'], triggers: ['破坏登记表'] },
    verdictSpec: { target: '借书登记错误', coreConclusion: '常客误拿', validProofPaths: [{ description: '找到登记错行', requiredEvidenceIds: ['ev-1'] }], minEvidenceFloor: 1 },
    tropeFingerprint: { settingTag: '旧书店', mechanismTag: '登记错误', twistTag: '误会' },
  }
}

console.log('\n── 1. 合法蓝图 ──')
{
  const r = validateCaseBlueprint(base())
  check('合法蓝图通过', r.ok)
  check('返回蓝图', !!r.blueprint)
  check('0 NPC 允许', r.blueprint?.npcs.length === 0)
  check('证据保留', r.blueprint?.keyEvidence[0]?.id === 'ev-1')
  check('accessPath 保留', r.blueprint?.keyEvidence[0]?.accessPaths.length === 1)
  check('minEvidenceFloor 保留', r.blueprint?.verdictSpec.minEvidenceFloor === 1)
}

console.log('\n── 2. 结构错误 ──')
{
  const r = validateCaseBlueprint(null)
  check('null 拒绝', !r.ok && r.errors.length > 0)
}
{
  const b = base(); b.caseType = 'romance'
  const r = validateCaseBlueprint(b)
  check('非法 caseType 拒绝', !r.ok)
}
{
  const b = base(); (b.premise as Record<string, unknown>).initialLocationId = 'loc-x'
  const r = validateCaseBlueprint(b)
  check('初始地点不存在拒绝', !r.ok && r.errors.some((e) => e.includes('initialLocationId')))
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = [{ id: 'ap-1', sourceType: 'location', sourceId: 'loc-x', conditionText: '看' }]
  const r = validateCaseBlueprint(b)
  check('accessPath 地点不存在拒绝', !r.ok)
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = []
  const r = validateCaseBlueprint(b)
  check('证据无 accessPath 拒绝', !r.ok)
}
{
  // document 路径（第 5 节补规范后）：sourceId 必须是已知地点，且必须写 requiredLocationId。
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = [{ id: 'ap-1', sourceType: 'document', sourceId: 'loc-404', conditionText: '翻报案卷' }]
  const r = validateCaseBlueprint(b)
  check('document 的 sourceId 必须是已知地点', !r.ok && r.errors.some((e) => e.includes('accessPaths[0].sourceId 指向不存在的地点')))
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = [{ id: 'ap-1', sourceType: 'document', sourceId: 'loc-1', conditionText: '在柜台翻到这份登记' }]
  const r = validateCaseBlueprint(b)
  check('document 必须写 requiredLocationId', !r.ok && r.errors.some((e) => e.includes('document 路径必须指向具体地点')))
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = [{ id: 'ap-1', sourceType: 'document', sourceId: 'loc-1', conditionText: '在柜台翻到这份登记', requiredLocationId: 'loc-1' }]
  const r = validateCaseBlueprint(b)
  check('document 补齐地点门槛后通过', r.ok && r.blueprint?.keyEvidence[0]?.accessPaths[0]?.sourceType === 'document')
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].accessPaths = [{ id: 'ap-1', sourceType: 'document', sourceId: 'loc-1', conditionText: '别人口头转述给他看', allowProxy: true }]
  const r = validateCaseBlueprint(b)
  check('allowProxy 仍可豁免 document 的地点门槛', r.ok)
}
{
  const b = base(); (b.verdictSpec as Record<string, unknown>).validProofPaths = [{ description: 'x', requiredEvidenceIds: ['ev-x'] }]
  const r = validateCaseBlueprint(b)
  check('证明路径引用不存在证据拒绝', !r.ok)
}
{
  const b = base(); (b.verdictSpec as Record<string, unknown>).minEvidenceFloor = 3
  const r = validateCaseBlueprint(b)
  check('门槛高于最短路径拒绝', !r.ok)
}
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>).push({ ...(b.keyEvidence as Array<Record<string, unknown>>)[0] })
  const r = validateCaseBlueprint(b)
  check('重复证据 ID 拒绝', !r.ok)
}

console.log('\n── 3. NPC 与引用 ──')
{
  const b = base(); b.locations = [
    { id: 'loc-1', name: '书店', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-2'] },
    { id: 'loc-2', name: '后巷', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-1'] },
  ]
  b.npcs = [{ id: 'npc-1', name: '店主', publicIdentity: '旧书店老板', initialLocationId: 'loc-1', personality: { traits: ['谨慎'], speechStyle: '慢吞吞', valuesAndFears: '怕麻烦' }, secret: '写错了登记', knowledgeScope: '知道借书', initialAttitude: 'guarded', pressureRule: { calm: '敷衍', pressed: '紧张', exposed: '承认', wronglyAccused: '生气' }, relationships: [] }]
  const r = validateCaseBlueprint(b)
  check('合法 NPC 通过', r.ok)
  check('NPC 性格保留', r.blueprint?.npcs[0]?.personality.traits[0] === '谨慎')
}
{
  const b = base(); b.npcs = [{ id: 'npc-1', name: '店主', publicIdentity: '旧书店老板', initialLocationId: 'loc-1', personality: { traits: [], speechStyle: '', valuesAndFears: '' }, secret: '', knowledgeScope: '', initialAttitude: 'cooperative', pressureRule: { calm: '', pressed: '', exposed: '', wronglyAccused: '' }, relationships: [] }]
  const r = validateCaseBlueprint(b)
  check('NPC 缺性格/边界拒绝', !r.ok && r.errors.length >= 5)
}

console.log('\n── 4. 剧透词 ──')
check('标题含凶手视为疑似剧透', containsLikelySpoiler('凶手留下的杯子'))
check('中性标题不误报', !containsLikelySpoiler('杯底干涸的茶渍'))
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].title = '凶手留下的杯子'
  const r = validateCaseBlueprint(b)
  check('剧透标题只警告不硬失败', r.ok && r.warnings.some((w) => w.includes('剧透')))
}
{
  const b = base(); (b.locations as Array<Record<string, unknown>>)[0].publicDesc = '墙后藏着凶手脚印'
  const r = validateCaseBlueprint(b)
  check('地点公开描述剧透也警告', r.ok && r.warnings.some((w) => w.includes('locations[0].publicDesc')))
}

console.log('\n── 5. 玩家身份 ──')
{
  const r = validateCaseBlueprint(base())
  check('合法身份保留', r.blueprint?.premise.protagonist?.role === '受托整理旧书的临时店员')
}
{
  const b = base(); delete (b.premise as Record<string, unknown>).protagonist
  const r = validateCaseBlueprint(b)
  check('缺少玩家身份拒绝', !r.ok && r.errors.some((e) => e.includes('premise.protagonist')))
}
{
  const b = base(); ((b.premise as Record<string, unknown>).protagonist as Record<string, unknown>).limits = '   '
  const r = validateCaseBlueprint(b)
  check('身份字段为空拒绝', !r.ok && r.errors.some((e) => e.includes('protagonist.limits')))
}
{
  const b = base(); ((b.premise as Record<string, unknown>).protagonist as Record<string, unknown>).role = '真凶的帮手'
  const r = validateCaseBlueprint(b)
  check('身份剧透只警告不硬失败', r.ok && r.warnings.some((w) => w.includes('premise.protagonist.role')))
}
{
  const b = base(); ((b.premise as Record<string, unknown>).protagonist as Record<string, unknown>).stake = '  想弄清车票  '
  const r = validateCaseBlueprint(b)
  check('身份字段 trim', r.blueprint?.premise.protagonist?.stake === '想弄清车票')
}

console.log('\n── 6. 规范化 ──')
{
  const b = base(); (b.keyEvidence as Array<Record<string, unknown>>)[0].title = '  错行  '
  const r = validateCaseBlueprint(b)
  check('标题 trim', r.blueprint?.keyEvidence[0]?.title === '错行')
  check('caseId 保留', r.blueprint?.caseId === 'case-test')
}

console.log('\n── 7. 可解性：地点可达 / 前置成环 / 证明路径（D5） ──')
function extraEvidence(id: string, opts: { redHerring?: boolean; requires?: string[] } = {}): Record<string, unknown> {
  return {
    id, title: '附加线索' + id, category: '记录', evidence: id + ' 的内容', pointsTo: id + ' 的推论', isRedHerring: opts.redHerring === true,
    accessPaths: [{ id: 'ap-' + id, sourceType: 'location', sourceId: 'loc-1', conditionText: '翻看柜台抽屉', requiredLocationId: 'loc-1', ...(opts.requires ? { requiredEvidenceIds: opts.requires } : {}) }],
  }
}
{
  const b = base(); b.locations = [
    { id: 'loc-1', name: '书店', publicDesc: '', hiddenDetails: '', connectedIds: [] },
    { id: 'loc-2', name: '后巷', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-1'] },
  ]
  const r = validateCaseBlueprint(b)
  check('从初始地点走不到的地点拒绝', !r.ok && r.errors.some((e) => e.includes('走不到') && e.includes('loc-2')))
  check('单向连接告警', r.warnings.some((w) => w.includes('单向') && w.includes('loc-2 → loc-1')))
}
{
  const b = base(); b.locations = [
    { id: 'loc-1', name: '书店', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-2'] },
    { id: 'loc-2', name: '后巷', publicDesc: '', hiddenDetails: '', connectedIds: [] },
  ]
  const r = validateCaseBlueprint(b)
  check('单向但可达：只告警不拒绝', r.ok && r.warnings.some((w) => w.includes('单向') && w.includes('loc-1 → loc-2')))
}
{
  const b = base(); b.locations = [
    { id: 'loc-1', name: '书店', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-2'] },
    { id: 'loc-2', name: '后巷', publicDesc: '', hiddenDetails: '', connectedIds: ['loc-1'] },
  ]
  const r = validateCaseBlueprint(b)
  check('双向连通不告警', r.ok && !r.warnings.some((w) => w.includes('单向')))
}
{
  const b = base()
  ;(b.keyEvidence as Array<Record<string, unknown>>).push(extraEvidence('ev-2', { redHerring: true }))
  ;(b.verdictSpec as Record<string, unknown>).validProofPaths = [{ description: '错行 + 误导', requiredEvidenceIds: ['ev-1', 'ev-2'] }]
  const r = validateCaseBlueprint(b)
  check('证明路径含误导证据拒绝', !r.ok && r.errors.some((e) => e.includes('误导证据') && e.includes('ev-2')))
}
{
  const b = base()
  ;(b.keyEvidence as Array<Record<string, unknown>>).push(extraEvidence('ev-2', { redHerring: true }))
  const r = validateCaseBlueprint(b)
  check('误导证据不在证明路径里照常通过', r.ok)
}
{
  const b = base()
  ;(b.keyEvidence as Array<Record<string, unknown>>).push(extraEvidence('ev-2', { requires: ['ev-3'] }), extraEvidence('ev-3', { requires: ['ev-2'] }))
  ;(b.verdictSpec as Record<string, unknown>).validProofPaths = [{ description: '错行 + 账页', requiredEvidenceIds: ['ev-1', 'ev-2'] }]
  const r = validateCaseBlueprint(b)
  check('前置证据成环拒绝', !r.ok && r.errors.some((e) => e.includes('成环') && e.includes('ev-2') && e.includes('ev-3')))
  check('证明路径依赖成环证据也指出', r.errors.some((e) => e.includes('validProofPaths[0]') && e.includes('拿不到')))
}
{
  const b = base()
  ;(b.keyEvidence as Array<Record<string, unknown>>).push(extraEvidence('ev-2', { requires: ['ev-1'] }))
  ;(b.verdictSpec as Record<string, unknown>).validProofPaths = [{ description: '先错行再账页', requiredEvidenceIds: ['ev-1', 'ev-2'] }]
  const r = validateCaseBlueprint(b)
  check('有先后顺序的前置链通过', r.ok)
}

console.log('\n========== 结果 ==========')
console.log('通过: ' + pass + '，失败: ' + fail)
if (fail > 0) process.exit(1)
