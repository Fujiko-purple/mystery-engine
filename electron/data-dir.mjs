/**
 * 运行目录解析与首次启动准备（纯 Node，不 import electron，方便脚本/测试直接跑）。
 *
 * 三种形态：
 *   dev        -> 数据就在仓库根目录（与 npm run dev 完全一致，方便继续用现有存档）
 *   portable   -> <exe 所在目录>\data（electron-builder 注入 PORTABLE_EXECUTABLE_DIR）
 *   安装版      -> %APPDATA%\mystery-engine
 *
 * Chromium 自己的缓存/localStorage 也放进数据目录下的 app/，这样 portable 换机器
 * 也能把模型配置一起带走；dev 不动它（避免把 Chromium 缓存写进仓库）。
 */

import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @param {{ isPackaged: boolean, appDataPath: string, portableDir?: string, repoRoot: string, envDataDir?: string }} options
 * @returns {{ mode: 'override'|'portable'|'dev'|'installed', dataRoot: string, userDataDir: string|null }}
 */
export function resolvePaths(options) {
  const { isPackaged, appDataPath, repoRoot } = options
  const portableDir = String(options.portableDir || '').trim()
  const envDataDir = String(options.envDataDir || '').trim()
  if (envDataDir) {
    return { mode: 'override', dataRoot: envDataDir, userDataDir: join(envDataDir, 'app') }
  }
  if (portableDir) {
    const root = join(portableDir, 'data')
    return { mode: 'portable', dataRoot: root, userDataDir: join(root, 'app') }
  }
  if (!isPackaged) {
    return { mode: 'dev', dataRoot: repoRoot, userDataDir: null }
  }
  const root = join(appDataPath, 'mystery-engine')
  return { mode: 'installed', dataRoot: root, userDataDir: join(root, 'app') }
}

/** 只复制缺失的文件：目标已存在就跳过（用户改过的提示词/存档绝不被覆盖）。 */
function copyMissing(src, dest) {
  cpSync(src, dest, { recursive: true, force: false, errorOnExist: false })
}

/**
 * 保证数据目录结构存在，首次运行铺内容，可选地导入旧数据。
 * 幂等：重复调用不会覆盖任何已存在的文件。
 *
 * @param {string} root
 * @param {{ seedContentDir?: string, importDir?: string }} options
 * @returns {{ root: string, seeded: string[], imported: { from: string, copied: string[] } | null }}
 */
export function prepareDataRoot(root, options = {}) {
  for (const dir of ['saves', join('saves', 'cases'), join('saves', 'wallpapers'), 'logs', join('logs', 'prompts'), 'content']) {
    mkdirSync(join(root, dir), { recursive: true })
  }

  const seeded = []
  const seedContentDir = String(options.seedContentDir || '')
  if (seedContentDir && existsSync(seedContentDir)) {
    for (const name of readdirSync(seedContentDir)) {
      const dest = join(root, 'content', name)
      if (existsSync(dest)) continue
      copyMissing(join(seedContentDir, name), dest)
      seeded.push(name)
    }
  }

  let imported = null
  const importDir = String(options.importDir || '').trim()
  const marker = join(root, '.imported-from-dev.json')
  if (importDir && existsSync(importDir) && !existsSync(marker)) {
    const copied = []
    for (const sub of ['saves', 'content']) {
      const src = join(importDir, sub)
      if (!existsSync(src)) continue
      copyMissing(src, join(root, sub))
      copied.push(sub)
    }
    writeFileSync(marker, JSON.stringify({ from: importDir, at: new Date().toISOString(), copied }, null, 2), 'utf-8')
    imported = { from: importDir, copied }
  }

  return { root, seeded, imported }
}
