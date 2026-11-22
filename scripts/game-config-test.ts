/**
 * 模型启用/停用与选择回退测试。
 * 重点是：停用的模型不能出现在选择结果里，当前选择要自动回退到启用模型。
 */

import {
  normalizeLlmProfile,
  saveLlmProfiles,
  loadLlmProfiles,
  selectLlmModel,
  setLlmModelEnabled,
  setLlmProfileEnabled,
  resolveLlmChoice,
  saveLlmRouting,
  describeLlmStageRoute,
  normalizeBaseUrl,
  sanitizeApiKey,
  apiKeyIssue,
  getLlmConfig,
  modelProtocolOf,
  modelParamsOf,
  mergePickedModels,
  isLlmChoiceUsable,
  firstEnabledModelId,
  captureLlmSnapshot,
} from '../src/config'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

const memory = new Map<string, string>()
;(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, value) },
  removeItem: (key: string) => { memory.delete(key) },
}

console.log('\n=== 1. 归一化保留停用标记 ===')
const profile = normalizeLlmProfile({
  id: 'p1',
  name: '测试配置',
  baseUrl: 'https://example.com/v1',
  apiKey: '',
  models: [
    { id: 'model-a' },
    { id: 'model-b', enabled: false },
  ],
})
check('启用模型缺省 enabled', profile.models[0]?.enabled === undefined)
check('停用模型保留 enabled=false', profile.models[1]?.enabled === false)

console.log('\n=== 2. 停用当前模型自动回退 ===')
const enabledProfile = normalizeLlmProfile({
  id: 'p1',
  name: '测试配置',
  baseUrl: 'https://example.com/v1',
  apiKey: '',
  models: [{ id: 'model-a' }, { id: 'model-b' }],
})
saveLlmProfiles({ profiles: [enabledProfile], selection: { profileId: 'p1', model: 'model-a' } })
let state = loadLlmProfiles()
check('初始选择 model-a', state.selection?.model === 'model-a')
state = setLlmModelEnabled('p1', 'model-a', false)
check('停用当前模型后回退到 model-b', state.selection?.model === 'model-b', JSON.stringify(state.selection))
let loaded = loadLlmProfiles()
check('回退结果已持久化', loaded.selection?.model === 'model-b')
check('停用标记已持久化', loaded.profiles[0]?.models.find((m) => m.id === 'model-a')?.enabled === false)

console.log('\n=== 3. 全部停用后不返回模型 ===')
state = setLlmModelEnabled('p1', 'model-b', false)
check('全部停用后 selection 为空', state.selection === null)
check('resolveLlmChoice 返回 null', resolveLlmChoice() === null)

console.log('\n=== 4. 停用模型不能通过 API 选中 ===')
selectLlmModel('p1', 'model-a')
loaded = loadLlmProfiles()
check('selectLlmModel 不会选中停用模型', loaded.selection?.model !== 'model-a', JSON.stringify(loaded.selection))

console.log('\n=== 5. 直接保存停用选择也会回退 ===')
state = setLlmModelEnabled('p1', 'model-a', true)
state = setLlmModelEnabled('p1', 'model-b', true)
saveLlmProfiles({ profiles: state.profiles, selection: { profileId: 'p1', model: 'model-a' } })
loaded = loadLlmProfiles()
check('重新启用后可选中 model-a', loaded.selection?.model === 'model-a')
saveLlmProfiles({ profiles: state.profiles.map((p) => ({ ...p, models: p.models.map((m) => m.id === 'model-a' ? { ...m, enabled: false } : m) })), selection: { profileId: 'p1', model: 'model-a' } })
loaded = loadLlmProfiles()
check('保存时停用选择回退到启用模型', loaded.selection?.model === 'model-b', JSON.stringify(loaded.selection))


console.log('\n=== 6. 停用整个站点 ===')
const second = normalizeLlmProfile({
  id: 'p2',
  name: '备用站点',
  baseUrl: 'https://backup.example.com/v1',
  apiKey: '',
  models: [{ id: 'model-c' }],
})
saveLlmProfiles({ profiles: [...loadLlmProfiles().profiles, second], selection: { profileId: 'p1', model: 'model-b' } })
state = setLlmProfileEnabled('p1', false)
check('停用当前站点后回退到其它站点', state.selection?.profileId === 'p2' && state.selection?.model === 'model-c', JSON.stringify(state.selection))
check('站点停用标记已持久化', loadLlmProfiles().profiles.find((p) => p.id === 'p1')?.enabled === false)
state = setLlmProfileEnabled('p2', false)
check('所有站点停用后 selection 为空', state.selection === null)
check('所有站点停用后 resolve 为空', resolveLlmChoice() === null)


console.log('\n=== 7. 阶段路由来源与回退（开局核验面板用） ===')
const routeProfile = normalizeLlmProfile({
  id: 'p3',
  name: '核验站点',
  baseUrl: 'https://route.example.com/v1',
  apiKey: 'sk-route',
  models: [{ id: 'model-x' }, { id: 'model-y' }],
})
saveLlmProfiles({ profiles: [routeProfile], selection: { profileId: 'p3', model: 'model-y' } })
saveLlmRouting({
  roles: { narrator: { profileId: 'p3', model: 'model-y' } },
  stages: {
    scene_generate: { profileId: 'p3', model: 'model-x' },
    state_sync: { profileId: 'p3', model: 'model-missing' },
  },
  params: {},
})
const stageRoute = describeLlmStageRoute('scene_generate')
check('阶段绑定优先于角色/顶部', stageRoute.source === 'stage' && stageRoute.model === 'model-x', JSON.stringify(stageRoute))
check('阶段绑定标记 explicit', stageRoute.explicit === true)
const turnRoute = describeLlmStageRoute('turn')
check('没有阶段绑定时回退角色', turnRoute.source === 'role' && turnRoute.model === 'model-y', JSON.stringify(turnRoute))
const epilogueRoute = describeLlmStageRoute('epilogue')
check('没有角色映射时回退顶部选择', epilogueRoute.source === 'selection' && epilogueRoute.model === 'model-y', JSON.stringify(epilogueRoute))
check('顶部回退不算显式绑定', epilogueRoute.explicit === false)
const staleRoute = describeLlmStageRoute('state_sync')
check('阶段绑定失效时继续回退', staleRoute.source === 'selection' && staleRoute.model === 'model-y', JSON.stringify(staleRoute))
check('失效的阶段绑定仍标记 explicit', staleRoute.explicit === true)
check('Key 非空时不报缺 Key', stageRoute.apiKeyMissing === false)
saveLlmProfiles({ profiles: [{ ...routeProfile, apiKey: '' }], selection: { profileId: 'p3', model: 'model-y' } })
check('Key 为空时给出提醒标记', describeLlmStageRoute('scene_generate').apiKeyMissing === true)
saveLlmProfiles({ profiles: [], selection: null })
check('没有档案时路由为 none', describeLlmStageRoute('scene_generate').source === 'none')

console.log('\n=== 8. 第 5 批：地址 / Key 清洗 ===')
check('B15 localhost 不写协议补 http', normalizeBaseUrl('localhost:11434/v1') === 'http://localhost:11434/v1', normalizeBaseUrl('localhost:11434/v1'))
check('B15 127.0.0.1 补 http', normalizeBaseUrl('127.0.0.1:1234/v1') === 'http://127.0.0.1:1234/v1')
check('B15 局域网 192.168 补 http', normalizeBaseUrl('192.168.1.5:8000/v1/') === 'http://192.168.1.5:8000/v1')
check('B15 公网域名仍补 https', normalizeBaseUrl('api.example.com/v1') === 'https://api.example.com/v1')
check('B15 已写 https 的本地地址不改', normalizeBaseUrl('https://localhost:8443/v1') === 'https://localhost:8443/v1')
check('B15 localhost 开头的公网域名不误判', normalizeBaseUrl('localhost.example.com/v1') === 'https://localhost.example.com/v1', normalizeBaseUrl('localhost.example.com/v1'))
check('B16 去掉 Bearer 前缀、零宽字符、换行与空格', sanitizeApiKey('  Bearer sk-ab\u200Bc\n ') === 'sk-abc', JSON.stringify(sanitizeApiKey('  Bearer sk-ab\u200Bc\n ')))
check('B16 全角空格也去掉', sanitizeApiKey('sk-abc\u3000') === 'sk-abc')
check('B16 正常 Key 没有提示', apiKeyIssue('sk-abc123') === null)
check('B16 含全角字符给提示', (apiKeyIssue('sk-ａｂｃ') ?? '').includes('全角'))
check('B16 保存时清洗 Key', normalizeLlmProfile({ id: 'k', name: 'k', baseUrl: 'https://k.example.com/v1', apiKey: 'Bearer sk-k\n', models: [] }).apiKey === 'sk-k')

console.log('\n=== 9. 第 5 批：协议按模型判定 / 模型参数 ===')
const relay = normalizeLlmProfile({
  id: 'relay',
  name: '中转',
  baseUrl: 'https://relay.example.com/v1',
  apiKey: 'sk-relay',
  models: [
    { id: 'claude-sonnet-4' },
    { id: 'gpt-4.1', temperature: 0.3, maxTokens: 16000 },
    { id: 'deepseek-v3', temperature: 5, maxTokens: -1 },
    { id: 'claude-via-openai', protocol: 'openai' },
  ],
})
check('B9 混合站点的站点级协议（只管拉列表）是 openai', relay.protocol === 'openai', relay.protocol)
check('B9 claude 模型走 Anthropic', modelProtocolOf(relay, 'claude-sonnet-4') === 'anthropic')
check('B9 第一个是 claude 时 deepseek 仍走 OpenAI 兼容', modelProtocolOf(relay, 'deepseek-v3') === 'openai')
check('B9 模型条目上显式协议优先', modelProtocolOf(relay, 'claude-via-openai') === 'openai')
check('B5 模型参数保留', modelParamsOf(relay, 'gpt-4.1').temperature === 0.3 && modelParamsOf(relay, 'gpt-4.1').maxTokens === 16000)
check('B5 非法温度 / 输出上限视为没配', JSON.stringify(modelParamsOf(relay, 'deepseek-v3')) === '{}', JSON.stringify(modelParamsOf(relay, 'deepseek-v3')))
saveLlmProfiles({ profiles: [relay], selection: { profileId: 'relay', model: 'deepseek-v3' } })
saveLlmRouting({ roles: {}, stages: {}, params: {} })
check('B9 getLlmConfig 按选中模型给协议（deepseek → openai）', getLlmConfig('turn').protocol === 'openai')
selectLlmModel('relay', 'claude-sonnet-4')
check('B9 getLlmConfig 按选中模型给协议（claude → anthropic）', getLlmConfig('turn').protocol === 'anthropic')
check('B9 只有 claude 的站点拉列表走 anthropic', normalizeLlmProfile({ id: 'c', name: 'c', baseUrl: 'https://c.example.com', apiKey: '', models: [{ id: 'claude-opus-4-1' }] }).protocol === 'anthropic')

console.log('\n=== 10. 第 5 批：操作开始时的模型快照 ===')
selectLlmModel('relay', 'gpt-4.1')
const snapshot = captureLlmSnapshot()
selectLlmModel('relay', 'deepseek-v3')
check('B18 快照之后换模型：快照解析仍是开始时的模型', resolveLlmChoice('turn', snapshot)?.model === 'gpt-4.1', JSON.stringify(resolveLlmChoice('turn', snapshot)))
check('B18 快照里的 getLlmConfig 也是开始时的模型', getLlmConfig('turn', snapshot).model === 'gpt-4.1')
check('B18 不传快照时读最新选择', getLlmConfig('turn').model === 'deepseek-v3')

console.log('\n=== 11. 第 5 批：获取可用模型 → 应用 是合并 ===')
const existingModels = [{ id: 'gpt-4.1', label: '主力' }, { id: 'my-manual-model', enabled: false }, { id: 'old-listed' }]
const listedModels = [{ id: 'gpt-4.1', contextWindow: 128000 }, { id: 'old-listed' }, { id: 'new-one' }]
const merged = mergePickedModels(existingModels, ['gpt-4.1', 'my-manual-model', 'new-one'], listedModels)
check('B10 手动添加（列表里没有）的模型保留', merged.some((m) => m.id === 'my-manual-model' && m.enabled === false))
check('B10 列表里取消勾选的才删除', !merged.some((m) => m.id === 'old-listed'))
check('B10 原顺序保留、新勾选追加到末尾', merged.map((m) => m.id).join(',') === 'gpt-4.1,my-manual-model,new-one', merged.map((m) => m.id).join(','))
check('B10 显示名保留、补上上下文窗口', merged[0].label === '主力' && merged[0].contextWindow === 128000)
const failedFetch = mergePickedModels(existingModels, existingModels.map((m) => m.id), [])
check('B10 拉取失败（列表为空）时应用不改目录', failedFetch.map((m) => m.id).join(',') === existingModels.map((m) => m.id).join(','))

console.log('\n=== 12. 第 5 批：路由失效判定 ===')
const routeCheck = normalizeLlmProfile({ id: 'rc', name: 'rc', baseUrl: 'https://rc.example.com/v1', apiKey: '', models: [{ id: 'off', enabled: false }, { id: 'on' }] })
check('B19 选站点时自动填第一个启用的模型', firstEnabledModelId(routeCheck) === 'on')
check('B19 指向停用模型的路由判为失效', isLlmChoiceUsable([routeCheck], { profileId: 'rc', model: 'off' }) === false)
check('B19 指向已删除模型的路由判为失效', isLlmChoiceUsable([routeCheck], { profileId: 'rc', model: 'gone' }) === false)
check('B19 正常路由可用', isLlmChoiceUsable([routeCheck], { profileId: 'rc', model: 'on' }) === true)
check('B19 一个启用模型都没有时不填', firstEnabledModelId(normalizeLlmProfile({ id: 'z', name: 'z', baseUrl: 'https://z.example.com', apiKey: '', models: [{ id: 'x', enabled: false }] })) === '')

console.log('\n=== 13. 第 5 批：旧版单配置迁移保留显式协议 ===')
saveLlmProfiles({ profiles: [], selection: null })
memory.delete('mystery-llm-profiles')
memory.set('mystery-llm-config', JSON.stringify({ baseUrl: 'https://relay.example.com/v1', apiKey: 'sk-old', model: 'my-claude-proxy', provider: 'anthropic' }))
const migrated = loadLlmProfiles()
check('B9 旧版 provider=anthropic 迁移成模型上的显式协议', migrated.profiles[0]?.models[0]?.protocol === 'anthropic' && modelProtocolOf(migrated.profiles[0], 'my-claude-proxy') === 'anthropic', JSON.stringify(migrated.profiles[0]?.models))

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
