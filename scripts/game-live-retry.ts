import { createServer } from 'node:http'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const outDir = join(process.cwd(), 'screenshots', 'v4-live-retry-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

const scenes = (count: number) => Array.from({ length: count }, (_, index) => ({
  caseName: '候选' + (index + 1),
  sceneName: '场景' + (index + 1),
  sceneDesc: '周日下午的旧活动室里，桌上多出一件不该出现的东西。',
  genreHint: '日常轻推理',
  playerHook: '你是来活动室补做登记的志愿者。',
}))

let calls = 0
const upstream = createServer((req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 404
    res.end()
    return
  }
  calls++
  const count = calls === 1 ? 2 : 3
  const args = JSON.stringify({ intro: '三份卷宗在雨声里等你翻开。', options: scenes(count) })
  const write = () => {
    res.statusCode = 200
    res.setHeader('Content-Type', 'text/event-stream')
    res.write('data: ' + JSON.stringify({
      id: 'fake-1',
      object: 'chat.completion.chunk',
      choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'set_scene_options', arguments: args } }] } }],
    }) + '\n\n')
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { reasoning_content: '分析场景约束 A/B/C。', content: '候选已生成。' } }] }) + '\n\n')
    res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n')
    res.write('data: [DONE]\n\n')
    res.end()
  }
  // 第一次故意慢一点，给「生成过程中打开过程面板」留窗口；
  // 换一批也慢一点，验证它同样在内容区显示进度卡而不是顶部横幅。
  if (calls === 1) setTimeout(write, 5000)
  else if (calls === 3) setTimeout(write, 1500)
  else write()
})
await new Promise<void>((resolve) => upstream.listen(7998, '127.0.0.1', resolve))

const profile = {
  id: 'retry-profile', name: 'retry', baseUrl: 'http://127.0.0.1:7998/v1', apiKey: 'fake',
  models: [{ id: 'retry-model', label: 'retry-model' }], protocol: 'openai', model: 'retry-model',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('button')`), 20_000, '等待大厅')

  const clicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\\s+/g, '').trim()).includes('开始游戏')); if (!b) return false; b.click(); return true })()`)
  if (!clicked) throw new Error('找不到开始游戏')

  // 生成过程中先确认大厅卡片内出现计时/转圈状态，而不是顶部横幅。
  await sleep(800)
  await browser.shoot(join(outDir, '00-lobby-generating.png'))
  const lobbyText = await browser.evaluate<string>('document.body.innerText')
  const lobbySpinner = lobbyText.includes('生成中') && !lobbyText.includes('查看推理')

  // 生成过程中打开过程面板，确认请求内容已经可以展开查看。
  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("生成场景候选")'), 10_000, '等待过程面板')
  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('summary')].find((x) => (x.textContent || '').includes('发送给模型')); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("场景候选生成协议")'), 10_000, '等待运行中请求展开')
  await browser.shoot(join(outDir, '00-running-request.png'))
  const runningText = await browser.evaluate<string>('document.body.innerText')
  const runningRequestVisible = runningText.includes('场景候选生成协议') && !runningText.includes('GM 核心法则') && runningText.includes('本次程序采样的场景约束')
  await browser.evaluate<boolean>(`(() => { const list = [...document.querySelectorAll('button')].filter((x) => ((x.textContent || '').trim() === '关闭')); const b = list[list.length - 1]; if (!b) return false; b.click(); return true })()`)

  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("场景生成必须恰好返回 3 个有效候选")'), 30_000, '等待候选数量错误')
  await sleep(500)
  await browser.shoot(join(outDir, '01-error.png'))
  const hasRetry = await browser.evaluate<boolean>(`[...document.querySelectorAll('button')].some((x) => ((x.textContent || '').trim() === '重试'))`)
  if (!hasRetry) throw new Error('错误横幅没有重试按钮')

  await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').trim() === '重试')); if (!b) return false; b.click(); return true })()`)
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("选择一份卷宗")'), 30_000, '等待重试后场景选择')
  await sleep(500)
  await browser.shoot(join(outDir, '02-after-retry.png'))
  const ok = await browser.evaluate<boolean>('document.body.innerText.includes("选择一份卷宗")')
  const sceneHookVisible = await browser.evaluate<boolean>('document.body.innerText.includes("你将扮演")')

  // 换一批：同样在内容区显示进度卡，不再出现顶部横条。
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "换一批"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("正在重新抽取三份卷宗")'), 10_000, '等待换一批进度卡')
  const rerollText = await browser.evaluate<string>('document.body.innerText')
  const rerollCard = rerollText.includes('正在重新抽取三份卷宗') && !rerollText.includes('查看推理')
  await browser.shoot(join(outDir, '02b-reroll-progress.png'))
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("选择一份卷宗")'), 20_000, '等待换一批完成')

  // 完成后重新打开过程面板，确认输入/工具 Schema/思考/工具调用/回复是独立条目。
  await browser.click('button[title*="推理过程"]')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("生成场景候选")'), 10_000, '等待完成后的过程面板')
  // 完成阶段默认折叠：先展开，才能看到内部的独立条目。
  const collapsed = await browser.evaluate<boolean>('(() => { const cards = [...document.querySelectorAll("aside li")].filter((li) => (li.textContent || "").includes("生成场景候选")); if (cards.length === 0) return false; for (const card of cards) { const button = card.querySelector("button[aria-expanded=false]"); if (button) button.click(); } return true })()')
  await sleep(300)
  const detailText = await browser.evaluate<string>('document.body.innerText')
  const separateItems = ['发送给模型', '工具 Schema', '模型思考', '工具调用', '模型回复'].every((label) => detailText.includes(label))
  // 再点左侧节点收起整轮，确认节点本身就是折叠开关。
  const collapsedAgain = await browser.evaluate<boolean>('(() => { const cards = [...document.querySelectorAll("aside li")].filter((li) => (li.textContent || "").includes("生成场景候选")); let clicked = 0; for (const card of cards) { const buttons = [...card.querySelectorAll("button[aria-expanded=true]")]; for (const button of buttons) { button.click(); clicked++ } } return clicked > 0 })()')
  await sleep(200)
  const collapsedText = await browser.evaluate<string>('document.body.innerText')
  const nodeCollapses = collapsedAgain && !collapsedText.includes('调用信息（不发给模型）')
  await browser.evaluate<boolean>('(() => { const cards = [...document.querySelectorAll("aside li")].filter((li) => (li.textContent || "").includes("生成场景候选")); for (const card of cards) { const button = card.querySelector("button[aria-expanded=false]"); if (button) button.click(); } return true })()')
  await sleep(200)
  await browser.shoot(join(outDir, '03-separated-items.png'))

  console.log(JSON.stringify({ ok, sceneHookVisible, calls, hasRetry, runningRequestVisible, lobbySpinner, rerollCard, separateItems, collapsed, nodeCollapses, shots: outDir }, null, 2))
  if (!ok || !sceneHookVisible || !runningRequestVisible || !lobbySpinner || !rerollCard || !separateItems || !collapsed || !nodeCollapses) process.exit(1)
} finally {
  await browser.close()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
}
