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

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
