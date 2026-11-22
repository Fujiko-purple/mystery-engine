/**
 * 界面交互纯逻辑回归（第 6 批 · E 块）：不依赖浏览器和真实模型。
 *
 * 覆盖：输入法组字判断、遮罩关闭规则、弹窗层判断、故事流滚动规则、回合号、时间线分支入口、
 * 案件回顾的卷宗来源、内容文件名清洗、草稿填入合并、未保存修改登记、懒加载失败不缓存。
 */
import type { JournalEvent } from '../src/game/governance/journal'
import { hasOpenModalLayer, isComposingKey, shouldCloseFromBackdrop, topModalLayerId } from '../src/ui/interaction'
import { setUnsavedChange, unsavedChangeLabels, unsavedLeaveMessage } from '../src/ui/unsaved-changes'
import { isValidContentId, toContentId, uniqueContentId } from '../src/game/ui/content-id'
import {
  canBranchFromStep,
  pickSceneSelectEvent,
  playerRoundOf,
  storyScrollAction,
  timelineBranchTitle,
} from '../src/game/ui/story-helpers'
import { mergeFill, useComposerStore } from '../src/game/ui/composer-store'
import { cachedImport } from '../src/game/ui/lazy-ui'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

/** 服务端 server/api.mjs 的 validContentId 原样复制一份，确认前端清洗出来的名字服务端一定收。 */
function serverValidContentId(id: string): boolean {
  return /^[\p{L}\p{N}_\- ]{1,80}$/u.test(id) && !/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i.test(String(id).trim())
}

console.log('\n=== 1. 输入法组字时 Enter / 数字键不算提交（E9 / A 附录） ===')
check('React 事件 nativeEvent.isComposing', isComposingKey({ keyCode: 13, nativeEvent: { isComposing: true } }))
check('keyCode 229（Safari / 部分输入法）', isComposingKey({ keyCode: 229, nativeEvent: { isComposing: false } }))
check('原生事件 isComposing', isComposingKey({ isComposing: true, keyCode: 13 }))
check('普通回车不算组字', !isComposingKey({ keyCode: 13, nativeEvent: { isComposing: false, keyCode: 13 } }))

console.log('\n=== 2. 遮罩关闭：按下与松开都在遮罩上才关（E5） ===')
const backdrop = { id: 'backdrop' }
const card = { id: 'card' }
check('在遮罩上按下并松开 → 关', shouldCloseFromBackdrop(backdrop, backdrop, backdrop))
check('在卡片里按下、拖到遮罩上松开（拖选文字）→ 不关', !shouldCloseFromBackdrop(null, backdrop, backdrop))
check('按下时目标是卡片 → 不关', !shouldCloseFromBackdrop(card, backdrop, backdrop))
check('点在卡片上 → 不关', !shouldCloseFromBackdrop(backdrop, card, backdrop))

console.log('\n=== 3. 弹窗层：有没有弹窗开着 / 谁在最上层（E14 / E19） ===')
const globalRef = globalThis as unknown as { document?: unknown }
const hadDocument = 'document' in globalRef
const savedDocument = globalRef.document
const layers: Array<{ getAttribute(name: string): string | null }> = []
globalRef.document = { querySelectorAll: () => layers }
check('没有弹窗：hasOpenModalLayer = false', !hasOpenModalLayer())
check('没有弹窗：topModalLayerId = null', topModalLayerId() === null)
layers.push({ getAttribute: () => 'start-briefing' })
check('只有核验面板：它在最上层', topModalLayerId() === 'start-briefing')
layers.push({ getAttribute: () => '' })
check('核验面板上又开了设置：最上层不再是核验面板', topModalLayerId() === '' && hasOpenModalLayer())
if (hadDocument) globalRef.document = savedDocument
else delete globalRef.document

console.log('\n=== 4. 故事流滚动（E1） ===')
check('第一回合流式输出中（history 仍只有开场）且停在底部 → 跟着滚到底',
  storyScrollAction({ historyLength: 1, previousHistoryLength: 1, generating: true, stickToBottom: true }) === 'bottom')
check('第一回合流式输出中、玩家翻上去看开场 → 不动（以前每段流式都拉回顶部）',
  storyScrollAction({ historyLength: 1, previousHistoryLength: 1, generating: true, stickToBottom: false }) === 'none')
check('开场刚落地（0 → 1 条，没在生成）→ 回到开头',
  storyScrollAction({ historyLength: 1, previousHistoryLength: 0, generating: false, stickToBottom: true }) === 'top')
check('只有开场、没在生成、条数没变 → 不动',
  storyScrollAction({ historyLength: 1, previousHistoryLength: 1, generating: false, stickToBottom: true }) === 'none')
check('多回合、停在底部 → 滚到底',
  storyScrollAction({ historyLength: 4, previousHistoryLength: 3, generating: false, stickToBottom: true }) === 'bottom')
check('多回合、翻上去了 → 不动',
  storyScrollAction({ historyLength: 4, previousHistoryLength: 4, generating: true, stickToBottom: false }) === 'none')

console.log('\n=== 5. 回合号与时间线分支入口（E17 / E4） ===')
check('开场 turnSeq=1 → 第 1 回合（不出现第 0 回合）', playerRoundOf(1) === 1)
check('第一条行动 turnSeq=2 → 第 1 回合（跳转条以前显示第 2 回合）', playerRoundOf(2) === 1)
check('turnSeq=5 → 第 4 回合', playerRoundOf(5) === 4)
check('后日谈那一步不提供分支', !canBranchFromStep('epilogue'))
check('行动 / 开场 / 推理 / 指认回弹可以分支', ['action', 'opening', 'reasoning', 'failed_accusation'].every(canBranchFromStep))
check('时间线行动快照的分支名与故事流一致', timelineBranchTitle('action', 3) === '第 3 轮分支')
check('时间线开场快照的分支名', timelineBranchTitle('opening', 0) === '开场分支')

console.log('\n=== 6. 案件回顾「你选中的卷宗」只取被回顾案件自己的记录（E16） ===')
const ev = (sceneName: string, sceneDesc: string): JournalEvent => ({ ts: '2026-11-22T00:00:00.000Z', kind: 'scene_select', detail: { sceneName, sceneDesc } })
const reviewed = [ev('二十四小时自助洗衣房', '洗衣房卷宗'), { ts: '2026-11-22T00:00:01.000Z', kind: 'branch', label: '第 1 轮分支' } as JournalEvent]
check('按场景名对上', pickSceneSelectEvent(reviewed, '二十四小时自助洗衣房')?.detail?.sceneDesc === '洗衣房卷宗')
const rerolled = [ev('旧场景', '第一次选的'), ev('新场景', '最后选的')]
check('场景名对不上时取这份记录里最后一次选择（不是第一条）', pickSceneSelectEvent(rerolled, '蓝图改过名的场景')?.detail?.sceneDesc === '最后选的')
check('这个案件的记录里没有选卷宗事件 → null（调用方退回蓝图描述，不再借用别的案件）', pickSceneSelectEvent([], '高速车厢里的空盒') === null)

console.log('\n=== 7. 内容文件名清洗（E20） ===')
const samples = ['悬疑·都市', '测试（新）', 'turn-protocol (1)', '默认、备用', 'v1.2', '🎭', '  ', 'con', 'NUL', 'a'.repeat(120), '-前后-']
for (const name of samples) {
  const id = toContentId(name, 'pack', 60)
  check('「' + name.slice(0, 20) + '」→「' + id.slice(0, 24) + '」服务端可接受', serverValidContentId(id) && isValidContentId(id), id)
}
check('普通中文名不变', toContentId('我的约束包', 'pack') === '我的约束包')
check('中文标点换成 -', toContentId('悬疑·都市', 'pack') === '悬疑-都市')
check('只有 emoji / 空白 → 用兜底名', toContentId('🎭', 'pack') === 'pack' && toContentId('  ', '导入版本') === '导入版本')
check('保留名加后缀', toContentId('con', 'pack') === 'con-1')
check('按码点截断到上限', Array.from(toContentId('案'.repeat(100), 'pack', 60)).length === 60)
check('同名导入另存为 -2，不覆盖', uniqueContentId('default', ['default', 'v2']) === 'default-2')
check('-2 也被占用 → -3', uniqueContentId('default', ['default', 'default-2']) === 'default-3')
check('改名时自己的旧名不算撞名', uniqueContentId('pack', ['pack'], 'pack') === 'pack')
check('isValidContentId 拒绝标点', !isValidContentId('悬疑·都市') && !isValidContentId('turn-protocol (1)'))

console.log('\n=== 8. 数字键 / 引用 / 询问不再整段覆盖草稿（E14） ===')
check('空草稿：直接填入', mergeFill('', '', '调查书房') === '调查书房')
check('草稿就是上次填进来、没改过的选项：换成新选项', mergeFill('调查书房', '调查书房', '询问管家') === '询问管家')
check('玩家自己写了内容：追加，不覆盖', mergeFill('我先翻抽屉', '', '出示「日记」并追问：') === '我先翻抽屉；出示「日记」并追问：')
check('已经以标点结尾时不再补分隔符', mergeFill('我先翻抽屉。', '', '询问管家') === '我先翻抽屉。询问管家')
check('草稿里已有这句：不重复追加', mergeFill('询问管家：昨晚在哪', '', '询问管家') === '询问管家：昨晚在哪')
useComposerStore.getState().switchScope('ui-test:branch-1')
useComposerStore.getState().clear()
useComposerStore.getState().setDraft('我自己写的半句')
useComposerStore.getState().fill('选项二')
check('store：手写草稿 + 选项 → 追加', useComposerStore.getState().draft === '我自己写的半句；选项二', useComposerStore.getState().draft)
useComposerStore.getState().clear()
useComposerStore.getState().fill('选项一')
useComposerStore.getState().fill('选项二')
check('store：连按两个选项 → 换成第二个', useComposerStore.getState().draft === '选项二', useComposerStore.getState().draft)
const focusBefore = useComposerStore.getState().focusSignal
useComposerStore.getState().fill('选项三')
check('store：每次填入都请求回焦', useComposerStore.getState().focusSignal === focusBefore + 1)
useComposerStore.getState().clear()

console.log('\n=== 9. 未保存修改登记（E5） ===')
setUnsavedChange('a', '提示词「行动协议」')
setUnsavedChange('b', '约束包「默认」')
check('两处登记都在', unsavedChangeLabels().join('|') === '提示词「行动协议」|约束包「默认」')
setUnsavedChange('a', null)
check('撤销后只剩一处', unsavedChangeLabels().join('|') === '约束包「默认」')
check('确认框文案点名哪一处、要做什么', unsavedLeaveMessage(unsavedChangeLabels(), '关闭设置').includes('约束包「默认」') && unsavedLeaveMessage(unsavedChangeLabels(), '关闭设置').includes('关闭设置'))
setUnsavedChange('b', '')
check('空串等于撤销', unsavedChangeLabels().length === 0)

console.log('\n=== 10. 懒加载失败不永久缓存（E8） ===')
let calls = 0
let failNext = true
const load = cachedImport(async () => {
  calls++
  if (failNext) throw new Error('504 Outdated Optimize Dep')
  return { ok: true }
})
let firstFailed = false
try { await load() } catch { firstFailed = true }
check('第一次加载失败照样抛出', firstFailed)
failNext = false
const second = await load().catch(() => null)
check('失败后再调用会重新 import（以前复用失败的 Promise）', calls === 2 && second?.ok === true)
await load()
check('成功之后缓存，不再重复 import', calls === 2)

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
