/**
 * V4 提示词覆盖与治理回归测试（纯逻辑，不调用 LLM）。
 * 运行：npx tsx scripts/v4-prompt-overrides-test.ts
 *
 * 覆盖：默认回退、保存/trim、版本递增、版本回退、50 条上限、损坏隔离、
 * reset、storage 注入隔离、不污染默认值、控制器读取覆盖。
 */
import { getPrompt } from '../src/game/prompts'
import { PROMPT_TEXTS } from '../src/game/prompts/prompts.generated'
import {
  MAX_V4_PROMPT_VERSIONS,
  V4_PROMPT_OVERRIDES_KEY,
  V4_PROMPT_PRESETS_KEY,
  V4_PROMPT_VERSIONS_KEY,
  activateV4PromptPreset,
  createV4PromptPreset,
  deleteV4PromptPreset,
  getV4PromptText,
  loadV4PromptPresetState,
  updateV4PromptPreset,
  listV4PromptVersions,
  loadV4PromptOverrides,
  resetV4PromptOverride,
  setV4PromptOverride,
  type V4PromptStorage,
} from '../src/game/prompts/overrides'
import { promptText as controllerPromptText } from '../src/game/runtime/game-controller'

interface MemoryStorage extends V4PromptStorage {
  map: Map<string, string>
}

function makeStorage(map = new Map<string, string>()): MemoryStorage {
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => { map.set(key, value) },
    removeItem: (key) => { map.delete(key) },
  }
}

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    pass++
    console.log('  ✅ ' + name)
  } else {
    fail++
    console.log('  ❌ ' + name + (detail ? ' — ' + detail : ''))
  }
}

function throws(fn: () => void): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

const PROMPT_ID = 'engine-skeleton'
const DEF = getPrompt(PROMPT_ID)
if (!DEF) throw new Error('缺少测试提示词 ' + PROMPT_ID)

console.log('========== V4 提示词覆盖测试 ==========\n')

console.log('── 默认值与空存储 ──')
check('默认提示词可从注册表读取', DEF.defaultText.length > 0)
check('默认正文与 prompts.generated 同源', DEF.defaultText === PROMPT_TEXTS[PROMPT_ID])
check('空存储加载结果为空对象', Object.keys(loadV4PromptOverrides(makeStorage())).length === 0)
check('无覆盖时 get 返回默认正文', getV4PromptText(PROMPT_ID, makeStorage()) === DEF.defaultText)
check('未知 prompt id 取文本抛错', throws(() => getV4PromptText('not-a-prompt', makeStorage())))

console.log('\n── 保存 / trim / 版本 ──')
const storage = makeStorage()
const first = setV4PromptOverride(PROMPT_ID, '  V4 覆盖正文 A  \n', storage)
check('保存结果 trim 首尾空白', first.text === 'V4 覆盖正文 A')
check('首次保存 version=1', first.version === 1)
check('updatedAt 是合法 ISO 时间', !Number.isNaN(Date.parse(first.updatedAt)))
check('get 立即读到覆盖（不缓存）', getV4PromptText(PROMPT_ID, storage) === 'V4 覆盖正文 A')
const loaded = loadV4PromptOverrides(storage)
check('load 返回该覆盖', loaded[PROMPT_ID]?.text === 'V4 覆盖正文 A')
check('覆盖记录自带 id', loaded[PROMPT_ID]?.id === PROMPT_ID)
check('覆盖记录结构含 text/version/updatedAt', !!loaded[PROMPT_ID]?.text && loaded[PROMPT_ID]?.version === 1 && !!loaded[PROMPT_ID]?.updatedAt)
const rawStored = JSON.parse(storage.getItem(V4_PROMPT_OVERRIDES_KEY) ?? '{}') as Record<string, unknown>
check('localStorage 主键按 id 存储记录对象', !!rawStored[PROMPT_ID] && typeof rawStored[PROMPT_ID] === 'object')
check('保存不修改默认正文', DEF.defaultText === PROMPT_TEXTS[PROMPT_ID])

const second = setV4PromptOverride(PROMPT_ID, 'V4 覆盖正文 B', storage)
check('第二次保存 version=2', second.version === 2)
check('get 读到最新覆盖', getV4PromptText(PROMPT_ID, storage) === 'V4 覆盖正文 B')
const versions = listV4PromptVersions(PROMPT_ID, storage)
check('版本历史累计 2 条', versions.length === 2)
check('版本历史按新到旧排序', versions[0]?.version === 2 && versions[1]?.version === 1)
check('版本历史保留旧正文', versions[1]?.text === 'V4 覆盖正文 A')
const versionsCopy = listV4PromptVersions(PROMPT_ID, storage)
versionsCopy.pop()
check('版本历史返回副本（外部修改不污染）', listV4PromptVersions(PROMPT_ID, storage).length === 2)
const overridesCopy = loadV4PromptOverrides(storage)
delete overridesCopy[PROMPT_ID]
check('覆盖 map 返回副本（外部删除不污染）', !!loadV4PromptOverrides(storage)[PROMPT_ID])
check('同 storage 其它 prompt 不受影响', getV4PromptText('gm-rules', storage) === getPrompt('gm-rules')!.defaultText)

console.log('\n── 异常与 reset ──')
check('空正文保存被拒绝', throws(() => setV4PromptOverride(PROMPT_ID, '   ', storage)))
check('未知 id 保存被拒绝', throws(() => setV4PromptOverride('not-a-prompt', 'x', storage)))
check('无 storage 保存被拒绝', throws(() => setV4PromptOverride(PROMPT_ID, 'x', null)))
check('未知 id 的版本列表为空', listV4PromptVersions('not-a-prompt', storage).length === 0)
const versionBeforeEmptySave = listV4PromptVersions(PROMPT_ID, storage).length
try { setV4PromptOverride(PROMPT_ID, '', storage) } catch { /* expected */ }
check('失败保存不追加版本', listV4PromptVersions(PROMPT_ID, storage).length === versionBeforeEmptySave)

resetV4PromptOverride(PROMPT_ID, storage)
check('reset 后 get 回到默认', getV4PromptText(PROMPT_ID, storage) === DEF.defaultText)
check('reset 后 load 不再包含覆盖', !loadV4PromptOverrides(storage)[PROMPT_ID])
check('reset 保留历史以支持回退', listV4PromptVersions(PROMPT_ID, storage).length === 2)
check('reset 不存在的覆盖是 no-op', !throws(() => resetV4PromptOverride('not-a-prompt', storage)) && !throws(() => resetV4PromptOverride(PROMPT_ID, storage)))
const afterReset = setV4PromptOverride(PROMPT_ID, 'V4 覆盖正文 C', storage)
check('reset 后版本仍单调递增', afterReset.version === 3)

console.log('\n── 50 条版本上限 ──')
const capStorage = makeStorage()
for (let i = 1; i <= 60; i++) setV4PromptOverride(PROMPT_ID, 'cap-' + i, capStorage)
const capped = listV4PromptVersions(PROMPT_ID, capStorage)
check('版本历史最多 50 条', capped.length === MAX_V4_PROMPT_VERSIONS)
check('保留的是最新 50 条（首条 v60）', capped[0]?.version === 60)
check('最旧一条是 v11', capped[capped.length - 1]?.version === 11)
check('最新正文正确', capped[0]?.text === 'cap-60')
setV4PromptOverride('gm-rules', 'other', capStorage)
check('单 prompt 上限不挤掉其它 prompt', listV4PromptVersions('gm-rules', capStorage).length === 1)

console.log('\n── 损坏隔离与存储注入 ──')
const corrupt = makeStorage()
corrupt.setItem(V4_PROMPT_OVERRIDES_KEY, '{not-json')
check('整段损坏 JSON 回退空覆盖', Object.keys(loadV4PromptOverrides(corrupt)).length === 0)
check('整段损坏时 get 回退默认', getV4PromptText(PROMPT_ID, corrupt) === DEF.defaultText)
const mixed = makeStorage()
mixed.setItem(V4_PROMPT_OVERRIDES_KEY, JSON.stringify({
  [PROMPT_ID]: { id: PROMPT_ID, text: '  good  ', version: 2, updatedAt: '2026-01-01T00:00:00.000Z' },
  bad1: { id: 'bad1', text: '', version: 1, updatedAt: '2026-01-01T00:00:00.000Z' },
  bad2: { id: 'bad2', text: 'x', version: 0, updatedAt: '2026-01-01T00:00:00.000Z' },
}))
const mixedLoaded = loadV4PromptOverrides(mixed)
check('单条损坏记录被跳过，合法记录保留', Object.keys(mixedLoaded).length === 1 && mixedLoaded[PROMPT_ID]?.text === 'good')
const noVersions = makeStorage()
const savedNoVersions = setV4PromptOverride(PROMPT_ID, 'no-history', noVersions)
noVersions.setItem(V4_PROMPT_VERSIONS_KEY, 'broken')
check('版本历史损坏时回退到当前覆盖', listV4PromptVersions(PROMPT_ID, noVersions)[0]?.text === savedNoVersions.text)
const isolatedA = makeStorage()
const isolatedB = makeStorage()
setV4PromptOverride(PROMPT_ID, 'isolated', isolatedA)
check('注入 storage 之间互相隔离', loadV4PromptOverrides(isolatedB)[PROMPT_ID] === undefined)
const globalRef = globalThis as { localStorage?: V4PromptStorage }
const originalGlobal = globalRef.localStorage
const globalStorage = makeStorage()
try {
  globalRef.localStorage = globalStorage
  check('控制器默认读取默认提示词', controllerPromptText('action-protocol') === getPrompt('action-protocol')!.defaultText)
  setV4PromptOverride('action-protocol', 'CONTROLLER OVERRIDE', globalStorage)
  check('控制器读取 localStorage 覆盖', controllerPromptText('action-protocol') === 'CONTROLLER OVERRIDE')
  resetV4PromptOverride('action-protocol', globalStorage)
  check('控制器 reset 后回到默认', controllerPromptText('action-protocol') === getPrompt('action-protocol')!.defaultText)
  check('注入 storage 参数不读取全局覆盖', getV4PromptText('action-protocol', isolatedA) === getPrompt('action-protocol')!.defaultText)
} finally {
  if (originalGlobal === undefined) delete globalRef.localStorage
  else globalRef.localStorage = originalGlobal
}

console.log('\n── 命名版本 / 启用切换 ──')
const presetStorage = makeStorage()
const presetA = createV4PromptPreset(PROMPT_ID, '文风A', 'PRESET-A', presetStorage)
check('新建版本自动启用', getV4PromptText(PROMPT_ID, presetStorage) === 'PRESET-A')
const presetB = createV4PromptPreset(PROMPT_ID, '文风B', 'PRESET-B', presetStorage)
check('第二个版本自动启用', getV4PromptText(PROMPT_ID, presetStorage) === 'PRESET-B')
activateV4PromptPreset(PROMPT_ID, presetA.id, presetStorage)
check('切换启用版本生效', getV4PromptText(PROMPT_ID, presetStorage) === 'PRESET-A')
const updatedPreset = updateV4PromptPreset(PROMPT_ID, presetA.id, { name: '文风A2', text: 'PRESET-A2' }, presetStorage)
check('更新版本正文/名称', updatedPreset.name === '文风A2' && getV4PromptText(PROMPT_ID, presetStorage) === 'PRESET-A2')
check('版本状态保留两个条目', loadV4PromptPresetState(PROMPT_ID, presetStorage).presets.length === 2)
deleteV4PromptPreset(PROMPT_ID, presetB.id, presetStorage)
check('删除非启用版本不影响当前', getV4PromptText(PROMPT_ID, presetStorage) === 'PRESET-A2')
deleteV4PromptPreset(PROMPT_ID, presetA.id, presetStorage)
check('删除启用版本后回退默认', getV4PromptText(PROMPT_ID, presetStorage) === DEF.defaultText)
check('预设落盘 key 存在', (presetStorage.getItem(V4_PROMPT_PRESETS_KEY) ?? '').length > 0)

console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
if (fail > 0) process.exit(1)
