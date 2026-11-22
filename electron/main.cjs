/**
 * Electron 主进程：本地服务 + 游戏窗口。
 *
 * 为什么仍然起一个本地 HTTP 服务而不是直接 file://：
 * 前端所有请求都是相对路径（/api/saves、/api/content、/api/chat/completions），
 * 流式又是 SSE；用 http://127.0.0.1:<port> 打开页面，行为与 npm run dev 一致，前端一行都不用改。
 *
 * 为什么是 .cjs：主进程用 CommonJS 才能拿到 electron 内置模块的具名导出
 * （ESM 里 import { app } from 'electron' 会解析到 node_modules/electron 的路径 getter，是字符串）。
 * 与 electron 无关的模块（server/api.mjs、electron/data-dir.mjs）保持 ESM，用动态 import 加载。
 */

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron')
const { createServer } = require('node:http')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
// data-dir.mjs 是纯 Node 的 ESM；Node ≥22.12 支持 require(esm)，这里同步拿到，
// 因为数据目录必须在 app ready 之前定好（Chromium 的缓存/localStorage 也放它下面）。
const { prepareDataRoot, resolvePaths } = require('./data-dir.mjs')

const appRoot = join(__dirname, '..')
const distDir = join(appRoot, 'dist')
// 安装包里 content 在 resources/content（extraResources），不会进 asar —— asar 是只读的。
const seedContentDir = app.isPackaged ? join(process.resourcesPath, 'content') : join(appRoot, 'content')

app.setName('Mystery Engine')
app.setAppUserModelId('com.mystery.engine')

const paths = resolvePaths({
  isPackaged: app.isPackaged,
  appDataPath: app.getPath('appData'),
  portableDir: process.env.PORTABLE_EXECUTABLE_DIR || '',
  repoRoot: appRoot,
  envDataDir: process.env.MYSTERY_ENGINE_DATA_DIR || '',
})
const dataRoot = paths.dataRoot
// 必须在 ready 之前：Chromium 的缓存/localStorage 一并放进数据目录，portable 换机器时配置跟着走。
if (paths.userDataDir) app.setPath('userData', paths.userDataDir)

let win = null
let server = null
let localBase = ''
let rendererBusy = false
let forceQuit = false

/** dev 时沿用 .env 里的兜底 Key（客户端跑起来没有 vite 的 loadEnv）。 */
function readDotEnv() {
  const file = join(appRoot, '.env')
  if (!existsSync(file)) return {}
  const result = {}
  for (const line of readFileSync(file, 'utf-8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/)
    if (!match) continue
    result[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
  return result
}

/* ---------------------------- 关闭确认 / 页面兜底 ---------------------------- */

function onWindowClose(event) {
  if (!rendererBusy || forceQuit) return
  event.preventDefault()
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    title: '正在生成',
    message: 'AI 还在生成内容，现在退出会中断这次请求。',
    detail: '已经写进存档的部分不会丢；下次进来会看到「已停止」的记录。',
    buttons: ['继续生成', '仍然退出'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  })
  if (choice === 1) {
    forceQuit = true
    win.close()
  }
}

function showLoadFailure(detail) {
  if (!win || win.isDestroyed()) return
  const choice = dialog.showMessageBoxSync(win, {
    type: 'error',
    title: '界面没能加载',
    message: '本地界面加载失败，可能是端口被占用或资源损坏。',
    detail,
    buttons: ['重试', '打开数据目录', '退出'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  })
  if (choice === 0) win.webContents.reload()
  else if (choice === 1) void shell.openPath(dataRoot)
  else app.quit()
}

/* ---------------------------------- 窗口 ---------------------------------- */

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    show: false,
    title: '推理游戏引擎',
    icon: existsSync(join(distDir, 'brand.png')) ? join(distDir, 'brand.png') : undefined,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })

  win.once('ready-to-show', () => win?.show())
  win.on('close', onWindowClose)
  win.on('closed', () => {
    win = null
  })

  // 外链一律交给系统浏览器，不在游戏窗口里打开新窗口。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(localBase)) return
    event.preventDefault()
    if (/^https?:/i.test(url)) void shell.openExternal(url)
  })
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = String(input.key || '').toLowerCase()
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      win?.webContents.toggleDevTools()
      event.preventDefault()
      return
    }
    if (key === 'f5' || (input.control && key === 'r')) {
      win?.webContents.reload()
      event.preventDefault()
    }
  })
  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    if (code === -3) return // 主动中止，不算失败
    if (url && !url.startsWith(localBase)) return
    showLoadFailure(description + '（错误码 ' + code + '）')
  })

  void win.loadURL(localBase + '/')
}

/* -------------------------------- 本地服务 -------------------------------- */

function tryListen(port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening)
      reject(error)
    }
    const onListening = () => {
      server.removeListener('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, '127.0.0.1')
  })
}

/**
 * 页面的 origin（http://127.0.0.1:<端口>）决定了 localStorage / IndexedDB 存在哪：
 * 模型配置、API Key、开局草稿都在里面。端口一变，看起来就像「配置全没了」。
 */
const PREFERRED_PORT = 5173

/** 从 base 起顺延找空端口；全被占了就让系统随机给一个（只在玩家明确同意换端口时用）。 */
async function listenFrom(base) {
  for (let port = base; port < base + 20; port++) {
    try {
      await tryListen(port)
      return port
    } catch (error) {
      if (error && error.code !== 'EADDRINUSE') throw error
    }
  }
  await tryListen(0)
  return server.address().port
}

/**
 * 固定用 5173。以前被占用（例如同时开着 npm run dev）就悄悄换到 5174，
 * 玩家看到的是设置页空空如也、要重填 Key；关掉 dev 再开，刚填的又不见了。
 * 现在被占用时先问：重试 / 明确知情地换端口 / 退出。返回 null 表示玩家选择退出。
 */
async function listenPreferred() {
  for (;;) {
    try {
      await tryListen(PREFERRED_PORT)
      return PREFERRED_PORT
    } catch (error) {
      if (!error || error.code !== 'EADDRINUSE') throw error
    }
    const choice = dialog.showMessageBoxSync({
      type: 'warning',
      title: '端口被占用',
      message: '本地端口 ' + PREFERRED_PORT + ' 被别的程序占用了（常见原因：同时开着 npm run dev，或者另一个客户端）。',
      detail:
        '客户端的模型配置、API Key 和开局草稿都按「127.0.0.1:' + PREFERRED_PORT + '」保存。'
        + '换用别的端口打开时，设置页会像是空的——原来的配置并没有丢，关掉占用端口的程序后重新打开客户端就回来了。'
        + '存档文件（saves）不受影响。',
      buttons: ['重试', '换个端口打开（配置会显示为空）', '退出'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    if (choice === 0) continue
    if (choice === 1) return listenFrom(PREFERRED_PORT + 1)
    return null
  }
}

async function start() {
  const { createApiHandler, createStaticHandler } = await import('../server/api.mjs')

  const env = app.isPackaged ? {} : readDotEnv()
  const report = prepareDataRoot(dataRoot, {
    seedContentDir,
    importDir: process.env.MYSTERY_ENGINE_IMPORT_DIR || '',
  })
  console.log('[app] 运行形态: ' + paths.mode + '，数据目录: ' + dataRoot)
  if (report.seeded.length) console.log('[app] 首次铺入内容: ' + report.seeded.join(', '))
  if (report.imported) {
    console.log('[app] 已导入旧数据: ' + report.imported.from + ' -> ' + report.imported.copied.join(', '))
    if (report.imported.skipped && report.imported.skipped.length) {
      console.log('[app] 目标里已有同名案件目录，整目录跳过: ' + report.imported.skipped.join(', '))
    }
  }

  const api = createApiHandler({
    savesDir: join(dataRoot, 'saves'),
    contentDir: join(dataRoot, 'content'),
    logsDir: join(dataRoot, 'logs'),
    defaultLlmBase: env.LLM_BASE_URL || process.env.MYSTERY_ENGINE_LLM_BASE || '',
    defaultKey: env.LLM_API_KEY || env.DEEPSEEK_API_KEY || process.env.MYSTERY_ENGINE_LLM_KEY || '',
    reveal: (target) => {
      shell.showItemInFolder(target)
      return true
    },
  })
  const serveStatic = createStaticHandler({ root: distDir })

  server = createServer((req, res) => {
    const raw = req.url || '/'
    const fail = (error) => {
      console.error('[app] 请求失败 ' + raw + ': ' + (error instanceof Error ? error.message : String(error)))
      if (res.headersSent || res.writableEnded) return
      res.statusCode = 500
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end('内部错误')
    }
    if (raw.startsWith('/api/')) {
      api(req, res, raw.split('?')[0].slice('/api'.length)).catch(fail)
      return
    }
    serveStatic(req, res).catch(fail)
  })

  const port = await listenPreferred()
  if (port === null) {
    app.quit()
    return
  }
  localBase = 'http://127.0.0.1:' + port
  console.log('[app] 本地服务: ' + localBase)

  Menu.setApplicationMenu(null)
  createWindow()
}

/* --------------------------------- 生命周期 -------------------------------- */

ipcMain.on('desktop:busy', (_event, busy) => {
  rendererBusy = busy === true
})

if (!app.requestSingleInstanceLock()) {
  // 第二次点图标：不要再开一份（两个实例会抢同一批存档文件）。
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  app.on('window-all-closed', () => {
    app.quit()
  })

  app.on('before-quit', () => {
    forceQuit = true
    server?.close()
    server = null
  })

  app
    .whenReady()
    .then(start)
    .catch((error) => {
      console.error('[app] 启动失败: ' + (error instanceof Error ? error.stack || error.message : String(error)))
      dialog.showErrorBox('启动失败', error instanceof Error ? error.message : String(error))
      app.quit()
    })
}
