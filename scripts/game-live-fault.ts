import { createServer, type Server } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-fault-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })

const mode = process.env.V4_FAULT_MODE ?? 'offline'
let upstream: Server | null = null
let baseUrl = 'http://127.0.0.1:9/v1'
if (mode === '500') {
  upstream = createServer((_req, res) => {
    res.statusCode = 500
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ error: { message: 'simulated upstream 500' } }))
  })
  await new Promise<void>((resolve) => upstream!.listen(7999, '127.0.0.1', resolve))
  baseUrl = 'http://127.0.0.1:7999/v1'
}

const profile = {
  id: 'fault-profile',
  name: 'fault',
  baseUrl,
  apiKey: 'not-a-real-key',
  models: [{ id: 'fault-model', label: 'fault-model' }],
  protocol: 'openai',
  model: 'fault-model',
}

const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(fixture)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')
  await browser.shoot(join(outDir, '01-before.png'))

  const before = await browser.evaluate<string>(`localStorage.getItem('mystery-cases-v1') || ''`)
  await browser.fill('input[placeholder*="自由行动"]', '我俯身检查柜台下的借书登记，逐行核对。')
  const clicked = await browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\\s+/g, ' ').trim()).includes('执行')); if (!b) return false; b.click(); return true })()`)
  if (!clicked) throw new Error('找不到执行按钮')

  // 等待失败态：busy 消失，并出现错误横幅/重试/关闭之类文本。
  await waitFor(async () => {
    const state = await browser.evaluate<{ busy: boolean; text: string }>(`({ busy: !!document.querySelector('[data-game-busy]'), text: document.body.innerText })`)
    return !state.busy && (state.text.includes('失败') || state.text.includes('错误') || state.text.includes('重试') || state.text.includes('关闭'))
  }, 90_000, '等待故障失败态')
  await sleep(800)
  await browser.shoot(join(outDir, '02-after-failure.png'))

  const after = await browser.evaluate<string>(`localStorage.getItem('mystery-cases-v1') || ''`)
  const text = await browser.evaluate<string>('document.body.innerText')
  const rolledBack = before === after
  const hasError = /失败|错误|重试|请求|LLM/.test(text)

  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待刷新恢复')
  const refreshedText = await browser.evaluate<string>('document.body.innerText')
  // fixture 的落盘点是 opening（turn 0）；失败行动不应把它推进到 turn 1，未提交消息应保留。
  const refreshed = refreshedText.includes('老周') && refreshedText.includes('检查柜台下的借书登记') && !refreshedText.includes('第 1 回合')
  await browser.shoot(join(outDir, '03-after-refresh.png'))

  const report = {
    ok: rolledBack && hasError && refreshed,
    rolledBack,
    hasError,
    refreshed,
    beforeBytes: before.length,
    afterBytes: after.length,
    shots: outDir,
  }
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
} finally {
  await browser.close()
  if (upstream) await new Promise<void>((resolve) => upstream!.close(() => resolve()))
}
