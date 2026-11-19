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

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
