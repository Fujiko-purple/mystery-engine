import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, sleep, waitFor } from './cdp'
const db = readFileSync(join(process.cwd(), 'tmp', 'v4-fixture-db.json'), 'utf8')
const outDir = join(process.cwd(), 'screenshots', 'v4-fixture-' + new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(outDir, { recursive: true })
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate(`localStorage.removeItem('mystery-llm-profiles'); localStorage.setItem('mystery-v4-cases-v1', ${JSON.stringify(db)}); true`)
  await browser.goto('http://127.0.0.1:5199/')
  try {
    await waitFor(async () => browser.evaluate<boolean>(`!!document.querySelector('input[placeholder*="自由行动"]')`), 20_000, '等待 fixture 进入游戏')
  } catch (error) {
    console.log('PAGE_TEXT', (await browser.evaluate<string>('document.body.innerText')).slice(0, 2000).replace(/\s+/g, ' '))
    throw error
  }
  await sleep(500)
  await browser.shoot(join(outDir, '01-game.png'))
  async function clickText(text: string): Promise<boolean> {
    return browser.evaluate<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((x) => ((x.textContent || '').replace(/\\s+/g, ' ').trim()).includes(${JSON.stringify(text)})); if (!b) return false; b.click(); return true })()`)
  }
  if (await clickText('复盘')) {
    await sleep(500)
    await browser.shoot(join(outDir, '05-runlog.png'))
    await browser.evaluate(`document.querySelector('.modal-bg')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); true`)
    await sleep(400)
  }
  if (await clickText('分支')) {
    await sleep(500)
    await browser.shoot(join(outDir, '02-timeline.png'))
    await browser.evaluate(`document.querySelector('.modal-bg')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); true`)
    await sleep(400)
  }
  if (await clickText('推理')) {
    await sleep(500)
    await browser.shoot(join(outDir, '03-reasoning.png'))
    await browser.evaluate(`document.querySelector('.modal-bg')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); true`)
    await sleep(400)
  }
  if (await clickText('揭晓谜底')) {
    await sleep(500)
    await browser.shoot(join(outDir, '04-verdict.png'))
    await browser.evaluate(`document.querySelector('.modal-bg')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); true`)
    await sleep(300)
  }
  const body = await browser.evaluate<string>('document.body.innerText')
  console.log('SHOTS', outDir)
  console.log('HAS_AP', body.includes('AP'))
  console.log('HAS_RISK', body.includes('警戒'))
  console.log('TEXT', body.slice(0, 500).replace(/\s+/g, ' '))
} finally {
  await browser.close()
}
