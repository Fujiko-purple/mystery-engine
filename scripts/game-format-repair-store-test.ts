/**
 * 格式修复失败卡的 store 级测试（不依赖浏览器）。
 * 覆盖：自动修复成功不弹卡；自动修复失败弹卡；玩家再修复成功后继续；过程面板修复条目。
 */

import { __setChatTransportForTest, type ChatResult } from '../src/game/runtime/llm-http'
import { useGameStore } from '../src/game/store'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

const scenes = [
  { caseName: '雨夜旧书店', sceneName: '旧书店', sceneDesc: '雨夜，一本旧书里夹着陌生人的车票。', genreHint: '悬疑', playerHook: '你以受托整理旧书的临时店员身份进店盘点。' },
  { caseName: '午后的猫', sceneName: '社团教室', sceneDesc: '放学后，教室里的猫粮少了一半。', genreHint: '日常', playerHook: '你是留下来补值日的学生，发现教室后门没锁。' },
  { caseName: '最后一班车', sceneName: '公交总站', sceneDesc: '末班车回站时，座位上多了一只湿透的箱子。', genreHint: '犯罪', playerHook: '你是负责清点失物的夜班站务员。' },
]
function tool(name: string, args: Record<string, unknown>): ChatResult {
  return {
    content: null, reasoning: null,
    toolCalls: [{ id: 'c', name, args, raw: { id: 'c', type: 'function', function: { name, arguments: '{}' } } }],
  }
}
const queue: ChatResult[] = []
__setChatTransportForTest(async (_messages, _tools, opts) => {
  if (opts.stage !== 'scene_generate') throw new Error('unexpected stage ' + opts.stage)
  if (queue.length === 0) throw new Error('no queued response')
  return queue.shift()!
})

console.log('\n=== 1. 自动修复成功：不弹失败卡 ===')
useGameStore.getState().init()
queue.push(
  tool('set_scene_options', { intro: '导语', options: [scenes[0]] }),
  tool('set_scene_options', { intro: '导语', options: scenes }),
)
await useGameStore.getState().requestScenes()
let state = useGameStore.getState()
check('自动修复后进入 scene-select', state.session.state.phase === 'scene-select')
check('自动修复成功不弹失败卡', state.pendingRepair === null)
check('过程面板有格式修复条目', state.process.some((entry) => entry.kind === 'repair' && entry.label.includes('格式修复')))
check('过程面板保留主调用', state.process.some((entry) => entry.stage === 'scene_generate' && entry.kind === 'call'))

console.log('\n=== 2. 自动修复失败：弹失败卡 ===')
useGameStore.getState().init()
queue.push(
  tool('set_scene_options', { intro: '导语', options: [scenes[0]] }),
  tool('set_scene_options', { intro: '导语', options: [scenes[1]] }),
)
await useGameStore.getState().requestScenes()
state = useGameStore.getState()
check('失败后停在同一阶段', state.session.state.phase === 'lobby')
check('失败卡存在', state.pendingRepair !== null)
check('失败卡标出阶段', state.pendingRepair?.stage === 'scene_generate')
check('失败卡带结构化错误', (state.pendingRepair?.issues.length ?? 0) > 0)
check('失败卡三个选项', (state.pendingRepair?.options.join(',') ?? '') === 'retry_repair,regenerate,cancel')
check('失败卡显示自动修复次数', state.pendingRepair?.attempts === 1)
check('失败卡可再修复', typeof state.pendingRepair?.retry === 'function')
check('失败卡可重新生成', typeof state.pendingRepair?.regenerate === 'function')
check('失败卡可取消', typeof state.pendingRepair?.cancel === 'function')

console.log('\n=== 3. 玩家再修复成功后继续 ===')
queue.push(tool('set_scene_options', { intro: '导语', options: scenes }))
await useGameStore.getState().retryFormatRepair()
state = useGameStore.getState()
check('再修复成功后进入 scene-select', state.session.state.phase === 'scene-select')
check('成功后失败卡消失', state.pendingRepair === null)
check('再修复过程被记录', state.process.filter((entry) => entry.kind === 'repair').length >= 2)

console.log('\n=== 4. 取消清空失败卡 ===')
useGameStore.getState().init()
queue.push(
  tool('set_scene_options', { intro: '导语', options: [scenes[0]] }),
  tool('set_scene_options', { intro: '导语', options: [scenes[1]] }),
)
await useGameStore.getState().requestScenes()
check('再次进入失败卡', useGameStore.getState().pendingRepair !== null)
useGameStore.getState().cancelFormatRepair()
state = useGameStore.getState()
check('取消后失败卡消失', state.pendingRepair === null)
check('取消不改变阶段', state.session.state.phase === 'lobby')

console.log('\n=== 5. 第 5 批：修复调用不改写正在显示的正文 / 同一操作共用模型快照 ===')
useGameStore.getState().init()
// 在闭包里赋值：用持有对象，避免 TS 把外层变量收窄成 null
const during: { stream: string | null } = { stream: null }
const seenSnapshots: unknown[] = []
__setChatTransportForTest(async (_messages, _tools, opts, callbacks) => {
  seenSnapshots.push(opts.llmSnapshot ?? null)
  if (opts.routeStage === 'format_repair') {
    // 修复模型边写边吐：以前会拼到故事区正文后面，再被工具参数里的 body 整体替换（跳变）
    callbacks.onText?.('修复模型的输出')
    callbacks.onToolArgs?.('{"body":"修复模型改写的正文"', 'set_scene_options')
    during.stream = useGameStore.getState().streamText
    return tool('set_scene_options', { intro: '导语', options: scenes })
  }
  callbacks.onText?.('主调用正文')
  return tool('set_scene_options', { intro: '导语', options: [scenes[0]] })
})
await useGameStore.getState().requestScenes()
state = useGameStore.getState()
check('B13 修复调用期间故事区仍是主调用的正文（不拼接、不跳变）', during.stream === '主调用正文', String(during.stream))
check('B13 修复成功照常进入 scene-select', state.session.state.phase === 'scene-select')
check('B18 同一次操作里的每次调用都带着开始时拍下的同一份模型快照', seenSnapshots.length === 2 && !!seenSnapshots[0] && seenSnapshots[0] === seenSnapshots[1])
__setChatTransportForTest(null)

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
