/**
 * 浏览器驱动(CDP 最小封装)
 * 这些脚本是开发期工具(由 npx tsx 手动运行),不参与生产构建。
 *
 * 为什么自己写而不用 Playwright:
 * - Playwright/Puppeteer 都是几百 MB 的 devDependency,只为偶尔截图不值得;
 * - Node 22 已内置 WebSocket 与 fetch,Chrome 自带 DevTools Protocol,
 *   而本机已有 Playwright 缓存的 Chromium 可执行文件可直接复用。
 *
 * 交互走 CDP Input 域(真实鼠标事件),不走 element.click()——
 * 这样触发的是用户真实操作路径(含命中测试、hover/focus),截图才算「我玩过」。
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** 浏览器可执行文件候选位置(优先 Playwright 缓存,免额外下载) */
function findChrome(): string {
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  const fallbacks = [
    join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ]
  try {
    // chromium-1234 / chromium-1208 …取版本号最大的那个
    const dirs = readdirSync(cache)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
    for (const d of dirs) {
      const exe = join(cache, d, 'chrome-win64', 'chrome.exe')
      if (existsSync(exe)) fallbacks.unshift(exe)
    }
  } catch {
    /* 没有 Playwright 缓存:只用系统 Chrome */
  }
  const found = fallbacks.find((p) => existsSync(p))
  if (!found) throw new Error('找不到 Chrome/Chromium 可执行文件(检查 Playwright 缓存或系统安装)')
  return found
}

interface CdpMessage {
  id?: number
  method?: string
  params?: Record<string, unknown>
  result?: Record<string, unknown>
  error?: { message: string }
}

export interface BrowserSession {
  /** 打开页面并等待加载完成 */
  goto(url: string): Promise<void>
  /** 在页面里求值并取回结果(异常会被包装成可读信息抛出) */
  evaluate<T>(expression: string): Promise<T>
  /** 真实鼠标点击:按选择器取元素中心坐标下发 Input 事件 */
  click(selector: string, index?: number): Promise<void>
  /** 真实鼠标移动到元素中心，用于验证 CSS :hover 反馈 */
  hover(selector: string, index?: number): Promise<void>
  /** 填 React 受控输入框(原生 setter + input 事件,否则 React 读不到值) */
  fill(selector: string, value: string): Promise<void>
  /** 截图落盘,返回绝对路径 */
  shoot(file: string, opts?: { fullPage?: boolean }): Promise<string>
  /** 清空指定 origin 的 IndexedDB / localStorage（测试导入导出、空库重建用）。 */
  clearStorage(origin: string, types?: string): Promise<void>
  /** 关闭浏览器并清理进程 */
  close(): Promise<void>
}

/** 启动无头 Chrome 并连上 CDP */
export async function launch(opts: { port?: number; width?: number; height?: number; profileDir?: string } = {}) {
  const port = opts.port ?? 9333
  const width = opts.width ?? 1440
  const height = opts.height ?? 900
  // 独立 user-data-dir:绝不碰用户日常浏览器的登录态与配置
  const profile = opts.profileDir ?? join(process.env.TEMP ?? '.', `mystery-cdp-${port}-${Date.now()}`)
  mkdirSync(profile, { recursive: true })

  const exe = findChrome()
  const child: ChildProcess = spawn(
    exe,
    [
      '--headless=new',
      '--no-sandbox', // 沙箱环境下 Chrome 自身沙箱会启动失败
      '--disable-crashpad', // 同上:崩溃上报管道不可用
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  const base = `http://127.0.0.1:${port}`
  await waitFor(async () => {
    const r = await fetch(`${base}/json/version`, { method: 'PUT' }).catch(() => null)
    return r?.ok ?? null
  }, 30_000, '等待 Chrome 调试端口就绪')

  // 直连「页面」端点,而不是浏览器端点的扁平会话模式。
  // 后者要给每条命令带 sessionId,Page 域命令会报 wasn't found;
  // 直连页面则所有命令天然作用于该标签页,简单且不会串。
  const page = await waitFor(async () => {
    const r = await fetch(`${base}/json/new?about:blank`, { method: 'PUT' }).catch(() => null)
    return r?.ok ? ((await r.json()) as { id: string; webSocketDebuggerUrl: string }) : null
  }, 20_000, '创建页面标签页')
  const targetId = page.id
  const cdp = await connect(page.webSocketDebuggerUrl)

  /** 页面内求值:统一走 JSON 序列化,表达式由调用方用 IIFE 包裹 */
  const evaluate = async <T,>(expression: string): Promise<T> => {
    const r = await cdp.send<{ result: { value?: T }; exceptionDetails?: { exception?: { description?: string } } }>(
      'Runtime.evaluate',
      { expression, returnByValue: true, awaitPromise: true },
    )
    if (r.exceptionDetails) throw new Error(`页面求值异常: ${r.exceptionDetails.exception?.description ?? '未知'}`)
    return r.result.value as T
  }

  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  // 自动驾驶专用:切场景会弹 confirm 阻塞页面,这里直接拒绝,避免脚本卡死
  await evaluate(`window.confirm = () => false; window.alert = () => {}; true`)

  const shoot = async (file: string, o: { fullPage?: boolean } = {}) => {
    mkdirSync(dirname(file), { recursive: true })
    const r = await cdp.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: !!o.fullPage,
    })
    writeFileSync(file, Buffer.from(r.data, 'base64'))
    return file
  }

  const session: BrowserSession = {
    async goto(u) {
      await cdp.send('Page.navigate', { url: u })
      await waitFor(async () => evaluate<boolean>(`document.readyState === 'complete'`), 30_000, `等待页面加载 ${u}`)
    },
    evaluate,
    async click(selector, index = 0) {
      // 先滚到视口中央:页面可能使用自定义惯性滚动,元素可能停在视口外,
      // 直接按坐标点会打到别处(或点空)。滚动后等一小会儿再取坐标,避开平滑滚动中间态。
      await evaluate(`(() => {
        const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
        el?.scrollIntoView({ block: 'center', behavior: 'auto' })
        return true
      })()`)
      await sleep(500)
      const box = await evaluate<{ x: number; y: number } | null>(`(() => {
        const els = document.querySelectorAll(${JSON.stringify(selector)})
        const el = els[${index}]
        if (!el) return null
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) return null
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      if (!box) throw new Error(`找不到可点击元素: ${selector}[${index}]`)
      for (const type of ['mousePressed', 'mouseReleased'] as const) {
        await cdp.send('Input.dispatchMouseEvent', {
          type,
          x: Math.round(box.x),
          y: Math.round(box.y),
          button: 'left',
          clickCount: 1,
        })
      }
    },
    async hover(selector, index = 0) {
      await evaluate(`(() => {
        const el = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
        el?.scrollIntoView({ block: 'center', behavior: 'auto' })
        return true
      })()`)
      await sleep(300)
      const box = await evaluate<{ x: number; y: number } | null>(`(() => {
        const els = document.querySelectorAll(${JSON.stringify(selector)})
        const el = els[${index}]
        if (!el) return null
        const r = el.getBoundingClientRect()
        if (r.width === 0 || r.height === 0) return null
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      })()`)
      if (!box) throw new Error(`找不到可悬浮元素: ${selector}[${index}]`)
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: Math.round(box.x),
        y: Math.round(box.y),
      })
    },
    async fill(selector, value) {
      const ok = await evaluate<boolean>(`(() => {
        // 取最后一个匹配元素:页面上可能同时存在多个同类输入框,最后渲染的才是当前操作目标
        const list = [...document.querySelectorAll(${JSON.stringify(selector)})]
        const el = list[list.length - 1]
        if (!el) return false
        const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)})
        el.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })()`)
      if (!ok) throw new Error(`找不到输入框: ${selector}`)
    },
    shoot,
    async clearStorage(origin, types = 'indexeddb,local_storage') {
      await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: types })
    },
    async close() {
      // 直连页面端点无法用 Browser.close,改用 REST 关标签页 + 杀进程兜底
      await fetch(`${base}/json/close/${targetId}`).catch(() => undefined)
      await new Promise((r) => setTimeout(r, 300))
      if (!child.killed) child.kill()
    },
  }
  return { session, exe, profile }
}

/** 连上 CDP WebSocket,提供带 id 匹配的 send */
async function connect(wsUrl: string) {
  const ws = new WebSocket(wsUrl)
  let nextId = 0
  const pending = new Map<number, (m: CdpMessage) => void>()
  ws.onmessage = (e: MessageEvent) => {
    const m = JSON.parse(String(e.data)) as CdpMessage
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)?.(m)
      pending.delete(m.id)
    }
  }
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve()
    ws.onerror = () => reject(new Error(`无法连接 CDP: ${wsUrl}`))
  })
  return {
    send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const id = ++nextId
        pending.set(id, (m) => (m.error ? reject(new Error(`${method} 失败: ${m.error.message}`)) : resolve(m.result as T)))
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
      })
    },
  }
}

/**
 * 轮询直到 fn 返回真值。
 * 用于等待「Chrome 端口就绪」「页面加载完成」这类外部事件——比固定 sleep 稳。
 */
export async function waitFor<T>(
  fn: () => Promise<T | null | false | undefined>,
  timeoutMs = 15_000,
  what = '等待条件成立',
  intervalMs = 250,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = await fn().catch(() => null)
    if (v) return v as T
    if (Date.now() > deadline) throw new Error(`超时(${timeoutMs}ms): ${what}`)
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
