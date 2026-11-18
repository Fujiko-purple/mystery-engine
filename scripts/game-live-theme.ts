/** 日间/夜间主题视觉回归：只读 fixture，不调用模型。 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'

const fixture = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-opening.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-live-theme-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })
const profile = {
  id: 'theme-profile', name: 'theme', baseUrl: 'http://127.0.0.1:7863/v1', apiKey: 'not-used',
  models: [{ id: 'cn:deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' }], protocol: 'openai', model: 'cn:deepseek-v4.1-flash',
}
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.setItem('mystery-llm-profiles', ${JSON.stringify(JSON.stringify({ profiles: [profile], selection: { profileId: profile.id, model: profile.models[0].id } }))}); localStorage.setItem('mystery-cases-v1', ${JSON.stringify(fixture)}); localStorage.setItem('mystery-theme', 'light'); true`)
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')
  await sleep(500)
  await browser.shoot(join(outDir, '01-light-game.png'))
  const light = await browser.evaluate<{ theme: string; background: string; body: string }>(`({ theme: document.documentElement.dataset.theme || '', background: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor })`)
  console.log('LIGHT', light)

  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "时间线"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("当前案件时间线")'), 5_000, '等待时间线')
  await browser.shoot(join(outDir, '02-light-timeline.png'))
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "关闭"); if (!b) return false; b.click(); return true })()')
  await sleep(300)

  await browser.evaluate("localStorage.setItem('mystery-theme', 'dark'); true")
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待夜间主题')
  await sleep(500)
  await browser.shoot(join(outDir, '03-dark-game.png'))
  const dark = await browser.evaluate<{ theme: string; background: string; body: string }>(`({ theme: document.documentElement.dataset.theme || '', background: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor })`)
  console.log('DARK', dark)
  console.log('SHOTS', outDir)
  if (light.theme !== 'light' || dark.theme !== 'dark') process.exit(1)
} finally {
  await browser.close()
}
