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

  // 卡片透明度必须真实作用于 cinema-panel，不能只改 .surface。
  const setPanelAlpha = async (value: string): Promise<string> => browser.evaluate<string>(`(() => { const root = document.querySelector('[style*="--card-alpha"]'); if (!root) return 'no-root'; root.style.setProperty('--card-alpha-strong', '${value}'); const panel = document.querySelector('.cinema-panel'); return panel ? getComputedStyle(panel).backgroundImage : 'no-panel'; })()`)
  const alphaLow = await setPanelAlpha('0.25')
  const alphaHigh = await setPanelAlpha('1')
  const alphaWorks = alphaLow !== alphaHigh && alphaLow.includes('0.25')
  console.log('CARD_ALPHA', { alphaWorks, alphaLow, alphaHigh })
  await setPanelAlpha('0.9')

  // 设置-外观页整体配色（含滑杆）。
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "设置"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("外观")'), 5_000, '等待设置面板')
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "外观"); if (!b) return false; b.click(); return true })()')
  await sleep(300)
  await browser.shoot(join(outDir, '02-light-settings.png'))
  const blurCount = await browser.evaluate<number>('[...document.querySelectorAll("*")].filter((el) => { const f = getComputedStyle(el).backdropFilter; return f && f !== "none" }).length')
  console.log('BACKDROP_BLUR_COUNT', blurCount)
  const hoverProbe = await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "概览"); if (!b) return false; b.id = "hover-probe"; return true })()')
  const hoverBefore = hoverProbe ? await browser.evaluate<string>('getComputedStyle(document.getElementById("hover-probe")).backgroundColor') : ''
  if (hoverProbe) await browser.hover('#hover-probe')
  await sleep(250)
  const hoverAfter = hoverProbe ? await browser.evaluate<string>('getComputedStyle(document.getElementById("hover-probe")).backgroundColor') : ''
  const hoverWorks = hoverProbe && hoverBefore !== hoverAfter
  console.log('HOVER', { hoverWorks, hoverBefore, hoverAfter })
  await browser.evaluate<boolean>('(() => { const list = [...document.querySelectorAll("button")].filter((x) => (x.textContent || "").trim() === "关闭"); const b = list[list.length - 1]; if (!b) return false; b.click(); return true })()')
  await sleep(300)

  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "时间线"); if (!b) return false; b.click(); return true })()')
  await waitFor(async () => browser.evaluate<boolean>('document.body.innerText.includes("当前案件时间线")'), 5_000, '等待时间线')
  await browser.shoot(join(outDir, '03-light-timeline.png'))
  await browser.evaluate<boolean>('(() => { const b = [...document.querySelectorAll("button")].find((x) => (x.textContent || "").trim() === "关闭"); if (!b) return false; b.click(); return true })()')
  await sleep(300)

  await browser.evaluate("localStorage.setItem('mystery-theme', 'dark'); true")
  await browser.goto('http://127.0.0.1:5199/')
  await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待夜间主题')
  await sleep(500)
  await browser.shoot(join(outDir, '04-dark-game.png'))
  const dark = await browser.evaluate<{ theme: string; background: string; body: string }>(`({ theme: document.documentElement.dataset.theme || '', background: getComputedStyle(document.documentElement).backgroundColor, body: getComputedStyle(document.body).backgroundColor })`)
  console.log('DARK', dark)
  console.log('SHOTS', outDir)
  if (light.theme !== 'light' || dark.theme !== 'dark' || !alphaWorks || !hoverWorks || blurCount !== 0) process.exit(1)
} finally {
  await browser.close()
}