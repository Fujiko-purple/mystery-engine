import { join } from 'node:path'
import { launch, sleep } from './cdp'
const list = await (await fetch('http://127.0.0.1:5199/api/wallpapers')).json() as Array<{ id: string }>
const id = list[0]?.id
if (!id) throw new Error('no wallpaper')
const { session: browser } = await launch({ width: 1440, height: 960 })
try {
  await browser.goto('http://127.0.0.1:5199/')
  await browser.evaluate("localStorage.setItem('mystery-wallpaper-active', '" + id + "'); localStorage.removeItem('mystery-v4-cases-v1'); true")
  await browser.goto('http://127.0.0.1:5199/')
  await sleep(1800)
  await browser.shoot(join(process.cwd(), 'screenshots', 'v4-wallpaper-check.png'))
  console.log('WALLPAPER', id)
  console.log('BODY', (await browser.evaluate<string>('document.body.innerText')).slice(0,120).replace(/\s+/g,' '))
} finally { await browser.close() }
