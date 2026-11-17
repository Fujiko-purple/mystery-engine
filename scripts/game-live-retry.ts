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
  res.statusCode = 200
  res.setHeader('Content-Type', 'text/event-stream')
  res.write('data: ' + JSON.stringify({
    id: 'fake-1',
    object: 'chat.completion.chunk',
    choices: [{ delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: 'set_scene_options', arguments: args } }] } }],
  }) + '\n\n')
  res.write('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\n')
  res.write('data: [DONE]\n\n')
  res.end()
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
  console.log(JSON.stringify({ ok, calls, hasRetry, shots: outDir }, null, 2))
  if (!ok) process.exit(1)
} finally {
  await browser.close()
  await new Promise<void>((resolve) => upstream.close(() => resolve()))
}
