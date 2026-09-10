/**
 * 全流程截图测试(边玩边截图)
 * 这些脚本是开发期工具(由 npx tsx 手动运行),不参与生产构建。
 *
 * 做什么:拉起 dev server 与无头 Chrome → 打开真实页面 → 真实点击走完
 *         大厅→场景→难度→开局→若干回合→终局 的完整玩家路径 →
 *         每个节点截图 + 采集引擎真实状态(AP/线索/工具/阶段)写成报告。
 *
 * 与其它测试脚本的区别:那些脚本直接调引擎函数(node 侧),
 * 这个脚本走 UI(浏览器侧),所以能同时验证「引擎逻辑」与「渲染结果」。
 * API Key 无需配置:dev server 代理在浏览器未提供 key 时回退 .env 的 DEEPSEEK_API_KEY。
 *
 * 用法:
 *   npx tsx scripts/screenshot.ts                     # 完整一局,截图到 screenshots/<时间戳>/
 *   npx tsx scripts/screenshot.ts --turns=3           # 只玩 3 个回合
 *   npx tsx scripts/screenshot.ts --out=screenshots/demo    # 指定输出目录
 *   npx tsx scripts/screenshot.ts --url=http://127.0.0.1:5173/   # 复用已开的 dev server
 *
 * 产物:screenshots/<时间戳>/NN-名称.png 与 report.md(报告内嵌图片,编辑器里直接看)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, type ChildProcess } from 'node:child_process'
import { deflateSync } from 'node:zlib'
import { launch, sleep, waitFor, type BrowserSession } from './cdp'

/** 项目根目录(本文件在 scripts/ 下) */
const ROOT = join(import.meta.dirname, '..')
/** 本局难度(难度按钮文案 = 档名 + 描述,必须按档名精确匹配,否则会选中列表第一项) */
const DIFFICULTY = '标准'
/**
 * 玩到第几回合就强制转入终局判定。
 * 背景:AP 是有限资源(5 点),用尽后引擎会开放指认;而「自由行动」不扣 AP,
 * 脚本若一直挑自由行动就能无限刷下去、永远到不了结局(实测白刷 10 个回合)。
 * 所以到点后主动提交指认,保证一次运行必定覆盖「结局卡」这一屏。
 */
const FORCE_VERDICT_ROUND = 8
/** 游玩日志:dev server 的 /api/log 每回合追加一行,是报告里引擎状态的唯一来源 */
const LOG_FILE = join(ROOT, 'logs', 'latest-game.jsonl')
const log = (s: string): void => console.log(s)
const ts = (): string => new Date().toTimeString().slice(0, 8)

/** 命令行参数:--key=value 形式 */
function arg(name: string, dflt: string): string {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}

/** 一个回合的日志行 */
interface TurnLog {
  ts: string
  phase: string
  turn: number
  scene: string
  difficulty: string
  action: string
  tools: string[]
  ap: number
  clues: number
  suspicions: number
  text: string
}

/** 读取本局游玩日志 */
function readTurns(): TurnLog[] {
  if (!existsSync(LOG_FILE)) return []
  return readFileSync(LOG_FILE, 'utf-8')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l) as TurnLog
      } catch {
        return null
      }
    })
    .filter((x): x is TurnLog => !!x)
}

/** 本局开始前清空游玩日志(否则报告会混入上一局的行) */
function clearGameLog(): void {
  mkdirSync(join(ROOT, 'logs'), { recursive: true })
  writeFileSync(LOG_FILE, '', 'utf-8')
}

/* ------------------------------- 页面状态探测 ------------------------------- */

/**
 * 「AI 正在生成」。
 * 判据只用生成期间才存在的东西,并且要限制在「可见」范围内:
 * - 思考指示器那个按钮(可见文本恰为「正在推演…」,由 ThinkingIndicator 在 busy 时渲染)
 * - 按钮文案切换态(等待 AI/正在生成/生成中/评估中/判定中)
 * - 自由输入框被禁用
 * 两个已踩的坑,都是「拿宽泛文本当判据」导致的假忙(waitIdle 直接超时):
 * ① 用 .text-violet-200 选中过推理复盘区的常驻标题;② 用 document.body.innerText
 * 全文搜「正在推演」,于是正文里恰好写到这几个字、或隐藏区域里留着旧内容时也会命中。
 * 所以这里改成「取元素可见文本比对」,并且终局这类收尾步骤改用 waitIdleSoft 容忍超时。
 */
const BUSY_EXPR = `(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
  }
  const btns = [...document.querySelectorAll('button')].filter(visible)
  if (btns.some((b) => (b.textContent || '').trim() === '正在推演…')) return true
  if (btns.some((b) => /等待 AI|正在生成|生成中|评估中|判定中/.test(b.textContent || ''))) return true
  const input = document.getElementById('free-input')
  return !!input && visible(input) && input.disabled
})()`

/** 「已进入主战场」 */
const PLAYING_EXPR = `!!document.getElementById('free-input') || !!document.querySelector('button.rise-in')
  || /行动点|已发现线索/.test(document.body.innerText)`

/** 底部状态条 + 选项(决策与报告都要用) */
const HUD_EXPR = `(() => {
  const t = document.body.innerText
  const ap = (t.match(/(\\d+)\\/(\\d+)/) || [])
  const opts = [...document.querySelectorAll('button.rise-in')].map((b) => {
    const txt = (b.textContent || '').replace(/\\s+/g, ' ').trim()
    const m = txt.match(/(\\d+) AP/)
    return { text: txt, cost: m ? Number(m[1]) : 0, disabled: b.disabled }
  })
  const clues = (t.match(/已发现线索\\s*\\((\\d+)\\)/) || [])
  return {
    ap: ap[1] ? Number(ap[1]) : -1,
    maxAp: ap[2] ? Number(ap[2]) : -1,
    clues: clues[1] ? Number(clues[1]) : -1,
    options: opts,
    canFree: !!document.getElementById('free-input'),
    ended: /查看结局|本局已完结/.test(t),
  }
})()`

interface Hud {
  ap: number
  maxAp: number
  clues: number
  options: Array<{ text: string; cost: number; disabled: boolean }>
  canFree: boolean
  ended: boolean
}

/** 等 AI 生成结束:先确认忙起来(避免抢跑),再等忙结束 */
async function waitIdle(sess: BrowserSession, timeoutMs = 300_000): Promise<void> {
  await waitFor(async () => sess.evaluate<boolean>(BUSY_EXPR), 20_000, '等待 AI 开始生成').catch(() => undefined)
  await waitFor(async () => !(await sess.evaluate<boolean>(BUSY_EXPR)), timeoutMs, '等待 AI 生成结束')
}

/**
 * 宽松版等待:忙判据误触发或 AI 迟迟不收尾时不抛错,只记一行日志继续跑。
 * 用在「已经拿到关键状态、只差一张截图」的位置——不该为了等一个判据把整轮跑废。
 */
async function waitIdleSoft(sess: BrowserSession, timeoutMs = 120_000, what = 'AI 收尾'): Promise<void> {
  await waitFor(async () => !(await sess.evaluate<boolean>(BUSY_EXPR)), timeoutMs, `等待${what}`).catch(() =>
    log(`${ts()} 提示:${what}等待超时,按当前状态继续`),
  )
}

/**
 * 把推理复盘区滚入视口。
 * 不能用 #reasoning-input 定位:那个 id 只在「推理模式」渲染,AP 耗尽切到「指控模式」后
 * 元素就没了,滚动会静默失效(踩过)。改成按「推理复盘区」这几个字找容器。
 */
async function scrollToPanel(sess: BrowserSession): Promise<void> {
  await sess.evaluate(`(() => {
    const el = [...document.querySelectorAll('div, section')].find(
      (d) => (d.textContent || '').includes('推理复盘区') && d.querySelector('textarea, button'),
    )
    el?.scrollIntoView({ block: 'center', behavior: 'auto' })
    return true
  })()`)
  await sleep(600)
}

/**
 * 点第一个「可见且可用」的按钮,返回实际点到的文案(NaN 命中则返回 null)。
 * 统一入口:文本匹配用正则,找得到就点,找不到就等——所有交互都走这里,便于排查。
 */
async function clickButton(sess: BrowserSession, match: RegExp | null, timeoutMs = 120_000): Promise<string | null> {
  const findExpr = `(() => {
    const els = [...document.querySelectorAll('button')]
    const i = els.findIndex((b) => !b.disabled && b.getBoundingClientRect().height > 0
      && ${match ? `${match}.test((b.textContent || '').replace(/\\s+/g, ' '))` : 'true'})
    return i
  })()`
  try {
    const idx = await waitFor(async () => {
      const i = await sess.evaluate<number>(findExpr)
      return i >= 0 ? i : null
    }, timeoutMs, `等待按钮可点: ${match ? match.source : '任意'}`)
    const text = await sess.evaluate<string>(
      `([...document.querySelectorAll('button')][${idx}].textContent || '').replace(/\\s+/g, ' ').trim()`,
    )
    await sess.click('button', idx)
    return text
  } catch {
    return null
  }
}

/** 重试版点击:引擎偶发把某步按钮文案写得不同,一次没中就再等一会儿试一次 */
async function clickRetry(sess: BrowserSession, match: RegExp, timeoutMs = 15_000): Promise<string | null> {
  return (await clickButton(sess, match, timeoutMs)) ?? (await clickButton(sess, match, timeoutMs))
}

/** 页面上是否存在匹配文本的可点按钮(只查不点,用于「等某界面渲染出来」) */
async function hasButton(sess: BrowserSession, match: RegExp, timeoutMs = 30_000): Promise<boolean> {
  return waitFor(
    async () =>
      sess.evaluate<boolean>(`[...document.querySelectorAll('button')].some((b) => !b.disabled
        && (b.textContent || '').replace(/\\s+/g, ' ').trim().match(${match}) !== null)`),
    timeoutMs,
    `等待按钮出现: ${match.source}`,
  )
    .then(() => true)
    .catch(() => false)
}

/* --------------------------------- 截图与报告 -------------------------------- */

let seq = 0
const shots: Array<{ n: number; name: string; file: string; note: string }> = []

interface Ctx {
  sess: BrowserSession
  outDir: string
}

/** 截图并登记(文件名带序号,便于报告与人工浏览对齐) */
async function snap(ctx: Ctx, name: string, note: string): Promise<void> {
  seq += 1
  const file = `${String(seq).padStart(2, '0')}-${name}.png`
  await ctx.sess.shoot(join(ctx.outDir, file))
  shots.push({ n: seq, name, file, note })
  log(`  ${ts()} 截图 ${file} —— ${note}`)
}

/** PNG 块校验用 CRC32 */
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * PNG 瘦身:只把 IDAT 用最高压缩比重压一遍,像素与尺寸完全不变。
 * 截图约 1–2MB,报告要内嵌图片(base64 再涨 33%),不压一下报告会大到打不开。
 */
function shrinkPng(buf: Buffer): Buffer {
  const out: Buffer[] = [buf.subarray(0, 8)]
  let pos = 8
  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    if (type === 'IDAT') {
      const data = buf.subarray(pos + 8, pos + 8 + len)
      // zlib 头 2 字节 + 尾部 4 字节 adler32,中间才是裸 deflate 流
      const raw = Buffer.concat([Buffer.from([0x78, 0xda]), data.subarray(2, data.length - 4)])
      const packed = deflateSync(raw, { level: 9 })
      const head = Buffer.alloc(8)
      head.writeUInt32BE(packed.length, 0)
      head.write('IDAT', 4, 'latin1')
      const crc = Buffer.alloc(4)
      crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from('IDAT', 'latin1'), packed])), 0)
      out.push(head, packed, crc)
    } else {
      out.push(buf.subarray(pos, pos + 12 + len))
    }
    pos += 12 + len
  }
  return Buffer.concat(out)
}

/** 内嵌用 dataURL(超过 400KB 才压缩) */
function dataUrl(outDir: string, file: string): string {
  const raw = readFileSync(join(outDir, file))
  const buf = raw.length > 400 * 1024 ? shrinkPng(raw) : raw
  return `data:image/png;base64,${buf.toString('base64')}`
}

/** 表格单元格净化:日志里首行可能塞着整段提示词(引擎把「历史案件摘要」一并记录了),不清理会把表格撑坏 */
function cell(s: string, max = 70): string {
  const one = String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim()
  return one.length > max ? `${one.slice(0, max)}…` : one || '-'
}

/** 写报告:每张图下附引擎真实状态,方便对照「界面显示」与「引擎状态」是否一致 */
function writeReport(outDir: string, meta: { url: string; scene: string; difficulty: string; turns: TurnLog[] }): void {
  const lines: string[] = []
  lines.push('# 全流程截图报告')
  lines.push('')
  lines.push(`- 生成时间:${new Date().toLocaleString('zh-CN')}`)
  lines.push(`- 页面地址:${meta.url}`)
  lines.push(`- 案件:${meta.scene ? `《${meta.scene}》` : '(未取到)'} / 难度:${meta.difficulty || '(未取到)'}`)
  lines.push(`- 截图张数:${shots.length}`)
  lines.push('')
  // 表格只取「开局」与玩家行动两类有意义的行:turn 0 的第一行是引擎请求场景选项的提示词,不是本局剧情
  const rows = meta.turns.filter((t) => !/^游戏开始,请提供三个场景选项/.test(t.action ?? ''))
  lines.push('## 引擎状态(来自 logs/latest-game.jsonl)')
  lines.push('')
  lines.push('| 回合 | 行动 | 工具 | AP | 线索 | 疑点 | 阶段 |')
  lines.push('|---:|---|---|---:|---:|---:|---|')
  for (const t of rows) {
    lines.push(
      `| ${t.turn} | ${cell(t.action, 50)} | ${cell((t.tools ?? []).join(','), 60)} | ${t.ap} | ${t.clues} | ${t.suspicions} | ${t.phase} |`,
    )
  }
  lines.push('')
  lines.push('## 截图')
  lines.push('')
  for (const s of shots) {
    lines.push(`### ${s.n}. ${s.name}`)
    lines.push('')
    lines.push(s.note)
    lines.push('')
    lines.push(`![${s.name}](${dataUrl(outDir, s.file)})`)
    lines.push('')
  }
  writeFileSync(join(outDir, 'report.md'), lines.join('\n'), 'utf-8')
}

/* ---------------------------------- 环境准备 --------------------------------- */

/**
 * dev server 探测与启动。
 * 坑:Vite 默认只监听 IPv6 的 ::1,用 127.0.0.1 探测会「连接被拒」——
 * 所以一律用 localhost(解析到 ::1),不要写死 127.0.0.1。
 * 5173 被占用时 Vite 会自动跳到 5174+,所以逐个端口探测而不是死等某一个。
 */
const PORT_CANDIDATES = [5173, 5174, 5175, 5176, 5177, 5178]

/** 找一个已经在跑的 dev server(顺带解决「用户已开着 5173」的情况) */
async function findServer(): Promise<string | null> {
  for (const p of PORT_CANDIDATES) {
    const url = `http://localhost:${p}/`
    const r = await fetch(url, { signal: AbortSignal.timeout(2000) }).catch(() => null)
    if (r?.ok) return url
  }
  return null
}

/** 复用已开的;没有就拉起 vite(结束时由调用方杀回,不留后台进程) */
async function ensureServer(explicit?: string): Promise<{ url: string; child: ChildProcess | null }> {
  if (explicit) return { url: explicit, child: null }
  const alive = await findServer()
  if (alive) {
    log(`${ts()} 复用已运行的 dev server: ${alive}`)
    return { url: alive, child: null }
  }
  log(`${ts()} 启动 dev server(npm run dev)…`)
  const child = spawn('npm', ['run', 'dev'], { cwd: ROOT, stdio: 'ignore', shell: true })
  const url = await waitFor(async () => findServer(), 90_000, '等待 dev server 就绪')
  log(`${ts()} dev server 就绪: ${url}`)
  return { url, child }
}

/* ----------------------------------- 主流程 ---------------------------------- */

async function main(): Promise<void> {
  const maxTurns = Number(arg('turns', String(FORCE_VERDICT_ROUND)))
  const outDir = arg('out', join('screenshots', new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)))
  const absOut = join(ROOT, outDir)
  mkdirSync(absOut, { recursive: true })
  log(`${ts()} 输出目录: ${absOut}`)

  const { url, child: server } = await ensureServer(arg('url', ''))
  let browser: Awaited<ReturnType<typeof launch>> | null = null
  try {
    log(`${ts()} 启动无头 Chrome…`)
    browser = await launch({ width: 1600, height: 1000 })
    const sess = browser.session
    const ctx: Ctx = { sess, outDir: absOut }
    log(`${ts()} 打开页面 ${url}`)
    await sess.goto(url)
    clearGameLog()

    // ① 大厅
    await hasButton(sess, /开 始 游 戏/) // 只等大厅渲染出来,不点击
    await sleep(1200) // 等入场动画(lobby-rise 0.6s)播完再截,避免拍到半透明中间态
    await snap(ctx, '大厅', '启动页:卷宗卡片与「开始游戏」。停留在此不触发任何 AI 调用。')

    // ② 场景选择(AI 生成三个场景)
    await clickButton(sess, /开 始 游 戏/)
    log(`${ts()} 已点开始游戏,等待生成场景…`)
    await waitFor(
      async () => sess.evaluate<boolean>(`/进入此世界/.test(document.body.innerText)`),
      240_000,
      '等待场景卡出现',
    )
    // 卡片出现 ≠ 生成结束:AI 收尾期间顶部还挂着「正在推演…」、底部按钮还是「正在生成新场景…」,
    // 那时截图会把中间态拍进去。等这一轮彻底结束再截。
    await waitIdle(sess, 240_000)
    await sleep(800)
    const firstCard = await sess.evaluate<string>(
      `([...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\\s+/g, ' ').trim())
        .find((t) => /进入此世界/.test(t)) || '').slice(0, 80)`,
    )
    await snap(ctx, '场景选择', `AI 生成的三个场景卡(类别配色)。首个:${firstCard}`)

    // ③ 难度选择
    await clickButton(sess, /进入此世界/)
    await waitFor(async () => sess.evaluate<boolean>(`/已选案件/.test(document.body.innerText)`), 30_000, '等待难度页')
    await sleep(600)
    await snap(ctx, '难度选择', `三档难度(文案由引擎固定,AI 不参与)。本局选「${DIFFICULTY}」。`)

    // ④ 开局(生成真相 + 开局铺陈,最慢的一步)
    // 难度按钮文案是「标准线索需探寻联系,NPC 有所保留…」——档名与描述直接相连、中间没有空格。
    // 两个坑都踩过:用 /^(简单|标准|困难)/ 会永远命中列表第一项「简单」;
    // 要求档名后跟空白又匹配不上。用档名前缀匹配(三档名互不为前缀,不会误配)。
    const diffBtn = await clickButton(sess, new RegExp(`^${DIFFICULTY}`), 30_000)
    if (!diffBtn) throw new Error(`难度页找不到「${DIFFICULTY}」按钮`)
    log(`${ts()} 已选难度「${diffBtn.slice(0, 14)}」,等待真相生成与开局(约 1–3 分钟)…`)
    await waitFor(async () => sess.evaluate<boolean>(PLAYING_EXPR), 300_000, '等待进入主战场')
    await waitIdle(sess, 300_000)
    // 选项由 set_options 工具下发,首回合可能比正文晚一拍渲染出来;等它到手再截,
    // 否则会拍到「选项 0 个」的空局(踩过一次)
    await waitFor(
      async () => (await sess.evaluate<number>(`document.querySelectorAll('button.rise-in').length`)) > 0 || null,
      60_000,
      '等待开局选项渲染',
    ).catch(() => log(`${ts()} 提示:开局选项迟迟未出现,仍按当前状态截图`))
    await sleep(900)
    let hud = await sess.evaluate<Hud>(HUD_EXPR)
    // 用 DOM 里的难度徽标复核实际生效的档位(引擎写的日志可能要等首回合才有)
    const hudDiff = await sess.evaluate<string>(
      `(document.querySelector('header')?.innerText || document.body.innerText).slice(0, 200)`,
    )
    log(`${ts()} 主战场已就绪,顶部信息: ${hudDiff.replace(/\s+/g, ' ').slice(0, 60)}`)
    await snap(ctx, '开局', `回合 0。AP ${hud.ap}/${hud.maxAp},线索 ${hud.clues} 条,选项 ${hud.options.length} 个。`)

    /** 推理复盘区当前文字:提交假说后引擎会把它预填进指认框,这里读出来用于终局 */
const reasoningText = (sess: BrowserSession): Promise<string> =>
  sess.evaluate<string>(
    `([...document.querySelectorAll('textarea')].map((t) => t.value).find((v) => v.trim().length > 0) || '').trim()`,
  )

/**
 * 填推理复盘区的输入框。
 * 必须取「最后一个」textarea:两个分支各自渲染一个 textarea(推理模式 #reasoning-input /
 * 指控模式无 id 的框),同一时刻页面上只有一个可见,但正文里也可能出现 textarea——
 * 取第一个会把内容填进无关元素,指控按钮因此一直禁用(踩过)。
 */
async function fillPanel(sess: BrowserSession, value: string): Promise<boolean> {
  const n = await sess.evaluate<number>(`document.querySelectorAll('textarea').length`)
  if (n === 0) return false
  await sess.fill('textarea', value)
  return true
}

    // ⑤ 回合循环:选一个负担得起的行动 → 发送 → 等生成 → 截图
    //    第 2 回合展开线索关系图,第 4 回合提交一次推理(覆盖两个内嵌面板)
    for (let round = 1; round <= maxTurns; round++) {
      hud = await sess.evaluate<Hud>(HUD_EXPR)
      if (hud.ended) {
        log(`${ts()} 已进入终局,结束回合循环`)
        break
      }

      // AP 耗尽后引擎会开放指认(推理复盘区切成指控模式)。此时继续「自由行动」虽然不扣 AP,
      // 但永远走不到结局(实测刷了 10 个空回合)——必须在这里转入终局判定。
      if (hud.ap <= 0 || round > FORCE_VERDICT_ROUND) {
        const byAp = hud.ap <= 0 ? '行动点耗尽' : `已玩满 ${FORCE_VERDICT_ROUND} 回合`
        log(`${ts()} ${byAp},转入终局判定`)
        // 推理复盘区在主栏底部、视口外——先滚过去,截图与后续点击都需要它在画面里
        await scrollToPanel(sess)
        const myCase = await reasoningText(sess)
        await snap(ctx, '终局入口', `${byAp}后的推理复盘区(引擎在此开放终局判定)。`)

        // 终局按钮判据:看它「在不在」而不能看它「可不可点」——指控框为空时按钮是禁用态,
      // 用可点判据会误判成「没有终局入口」(踩过)。所以这里只查存在,再填框解锁。
      const verdictRe = /指认凶手|揭示真相/
      let hasVerdict = await waitFor(
        async () =>
          (await sess.evaluate<boolean>(
            `[...document.querySelectorAll('button')].some((b) => ${verdictRe}.test((b.textContent || '').replace(/\\s+/g, ' ')))`,
          )) || null,
        15_000,
        '等待终局按钮出现',
      ).catch(() => false)

      if (!hasVerdict) {
        // 指控入口没出现时页面只有「提交推理」:先递一份完整推理,让引擎判是否逻辑完备
        log(`${ts()} 指控入口未出现,先提交一份推理`)
        if (await sess.evaluate<boolean>(`!!document.getElementById('reasoning-input')`)) {
          await fillPanel(sess, myCase || '我依据已掌握的线索给出结论:作案者与手法见正文推理')
          if (await clickRetry(sess, /提交推理/, 15_000)) {
            await waitIdleSoft(sess, 240_000, '推理反馈')
            await sleep(1200)
            await snap(ctx, '终局推理提交', '提交完整推理后的 AI 反馈(判定为逻辑完备会开放最终指认)。')
          }
        }
        hasVerdict = await waitFor(
          async () =>
            (await sess.evaluate<boolean>(
              `[...document.querySelectorAll('button')].some((b) => ${verdictRe}.test((b.textContent || '').replace(/\\s+/g, ' ')))`,
            )) || null,
          15_000,
          '再次等待终局按钮',
        ).catch(() => false)
      }

      if (hasVerdict) {
        // 指控输入框要有内容才可提交:把已有推理原样作为结论递上去,再点按钮
        const filled = await fillPanel(sess, myCase || '我依据已掌握的线索给出结论:作案者与手法见正文推理')
        if (!filled) log(`${ts()} 指控框没找到,尝试直接点按钮`)
        await sleep(500) // 等 React 因输入内容解除按钮禁用
        if (await clickButton(sess, verdictRe, 20_000)) {
          // 终局请求(生成结局+后日谈+归档)较慢,且结局卡弹出后页面仍有「推演」类文案,
          // 忙判据可能一直为真——所以这里用宽松等待:超时也继续去截图,别把整轮跑废
          await waitIdleSoft(sess, 240_000, '终局结算')
          await sleep(2000) // 等结局卡与归档
        } else {
          log(`${ts()} 终局按钮仍不可点`)
        }
      } else {
        const btns = await sess.evaluate<string>(
          `[...document.querySelectorAll('button')].map((b) => (b.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 18) + (b.disabled ? '(禁用)' : '')).join(' / ')`,
        )
          log(`${ts()} 页面上没有终局按钮。当前按钮: ${btns}`)
        }
        break
      }

      const affordable = hud.options.filter((o) => !o.disabled && o.cost > 0 && o.cost <= hud.ap)
      let chosen = ''
      let acted = false

      if (affordable.length > 0) {
        // 选项是两步操作:点选高亮 → 点「发送」提交
        chosen = affordable[0].text
        const idx = await sess.evaluate<number>(
          `([...document.querySelectorAll('button.rise-in')].findIndex((b) => !b.disabled
            && (b.textContent || '').replace(/\\s+/g, ' ').trim() === ${JSON.stringify(chosen)}))`,
        )
        if (idx >= 0) {
          await sess.click('button.rise-in', idx)
          acted = (await clickRetry(sess, /发\s*送/)) !== null
        }
      }
      if (!acted && hud.canFree) {
        chosen = chosen || '(自由行动)'
        await sess.fill('#free-input', '仔细观察四周,寻找与案件有关的线索')
        acted = (await clickRetry(sess, /发\s*送/)) !== null
      }
      if (!acted) {
        log(`${ts()} 第 ${round} 回合:没有可负担的行动(AP ${hud.ap}),可能已到终局`)
        break
      }

      await waitIdle(sess, 300_000)
      await sleep(800)
      const after = await sess.evaluate<Hud>(HUD_EXPR)
      const last = readTurns().at(-1)
      await snap(
        ctx,
        `回合${round}`,
        `行动「${chosen}」→ AP ${after.ap}/${after.maxAp},线索 ${after.clues} 条,` +
          `工具 [${(last?.tools ?? []).join(',') || '-'}],选项 ${after.options.length} 个。`,
      )

      if (round === 2) {
        // 线索关系图抽屉(右浮层)
        if (await clickRetry(sess, /关系图/)) {
          await sleep(900)
          await snap(ctx, '关系图', '线索关系图抽屉展开态(右浮层,不挤压正文宽度)。')
          await clickRetry(sess, /收起/)
          await sleep(400)
        }
      }
      if (round === 4) {
        // 提交一次核心假说(0 AP):验证推理复盘区的 AI 反馈渲染
        if (await sess.evaluate<boolean>(`!!document.getElementById('reasoning-input')`)) {
          await sess.fill('#reasoning-input', '我认为真相与便当上的字迹有关,关键在于深夜出现在厨房的那个人')
          if (await clickRetry(sess, /提交推理/)) {
            await waitIdle(sess, 300_000)
            await sleep(1200) // 等反馈区渲染出来再截,否则拍到的还是提交前的空面板
            await snap(ctx, '推理复盘', '提交一次核心假说后的 AI 反馈(0 AP,不推进回合)。')
          }
        }
      }
    }

    // ⑥ 终局
    const finalHud = await sess.evaluate<Hud>(HUD_EXPR)
    const allTurns = readTurns()
    const ended = finalHud.ended || allTurns.some((t) => t.phase === 'ended')
    if (ended) {
      await sleep(1000)
      await snap(ctx, '结局卡', '结局结算卡片(走到终局后自动弹出)。')
      await clickRetry(sess, /^关闭$/, 8000) // 精确匹配:结局卡的关闭按钮文案就是「关闭」,避免误点到别处
      await sleep(600)
      await snap(ctx, '终局正文', '关闭结局卡后的主战场:停留在最后一段正文,仅可开新局。')
    } else {
      await snap(ctx, '收尾', `未走到终局即停止(AP ${finalHud.ap},共 ${allTurns.length} 回合)。`)
    }

    writeReport(absOut, {
      url,
      scene: allTurns.find((t) => t.scene)?.scene ?? '',
      difficulty: allTurns.find((t) => t.difficulty)?.difficulty ?? DIFFICULTY,
      turns: allTurns,
    })
    log(`${ts()} 完成:${shots.length} 张截图 + report.md → ${absOut}`)
  } finally {
    await browser?.session.close().catch(() => undefined)
    if (server) {
      // 只杀自己拉起来的那个;复用用户已开的 dev server 时不动它
      spawn('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' })
      log(`${ts()} 已关闭本脚本启动的 dev server`)
    }
  }
}

main().catch((e) => {
  console.error(`截图测试失败: ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
