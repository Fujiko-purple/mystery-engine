/**
 * 桌面客户端数据目录测试：路径解析 + 首次铺内容 + 导入旧数据（都必须是幂等、不覆盖）。
 * 这些逻辑写错不会当场报错，只会在「升级一次以后存档/提示词被覆盖」时才炸，所以单独测。
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareDataRoot, resolvePaths } from '../electron/data-dir.mjs'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) {
    pass++
    console.log('  ✅ ' + name)
  } else {
    fail++
    console.log('  ❌ ' + name + (detail ? '：' + detail : ''))
  }
}

const root = mkdtempSync(join(tmpdir(), 'mystery-data-'))
const repoRoot = join(root, 'repo')
const appDataPath = join(root, 'appdata')
mkdirSync(repoRoot, { recursive: true })
mkdirSync(appDataPath, { recursive: true })

console.log('\n=== 1. 运行形态与数据目录 ===')
const dev = resolvePaths({ isPackaged: false, appDataPath, repoRoot })
check('dev：数据就在仓库根目录', dev.mode === 'dev' && dev.dataRoot === repoRoot)
check('dev：不动 Chromium 的 userData', dev.userDataDir === null)

const installed = resolvePaths({ isPackaged: true, appDataPath, repoRoot })
check(
  '安装版：%APPDATA%\\mystery-engine',
  installed.mode === 'installed' && installed.dataRoot === join(appDataPath, 'mystery-engine'),
  installed.dataRoot,
)
check(
  '安装版：Chromium 状态放进 <数据目录>\\app',
  installed.userDataDir === join(installed.dataRoot, 'app'),
  String(installed.userDataDir),
)

const portable = resolvePaths({ isPackaged: true, appDataPath, portableDir: join(root, 'usb'), repoRoot })
check(
  'portable：exe 同目录 data',
  portable.mode === 'portable' && portable.dataRoot === join(root, 'usb', 'data'),
  portable.dataRoot,
)
check('portable 优先于安装版路径', portable.userDataDir?.startsWith(portable.dataRoot) === true)

const override = resolvePaths({
  isPackaged: true,
  appDataPath,
  portableDir: join(root, 'usb'),
  repoRoot,
  envDataDir: join(root, 'custom'),
})
check('环境变量覆盖优先级最高', override.mode === 'override' && override.dataRoot === join(root, 'custom'))

console.log('\n=== 2. 首次运行铺内容 ===')
const dataRoot = join(root, 'data')
const seedContentDir = join(root, 'seed', 'content')
mkdirSync(join(seedContentDir, 'prompts'), { recursive: true })
writeFileSync(join(seedContentDir, 'prompts', 'engine-skeleton.md'), '# 内置\n', 'utf-8')
const first = prepareDataRoot(dataRoot, { seedContentDir })
check('建出存档/日志/内容目录', ['saves', 'logs', 'content'].every((dir) => existsSync(join(dataRoot, dir))))
check('首次铺入内容', first.seeded.includes('prompts'), JSON.stringify(first.seeded))
check('铺入的文件内容正确', readFileSync(join(dataRoot, 'content', 'prompts', 'engine-skeleton.md'), 'utf-8') === '# 内置\n')

console.log('\n=== 3. 第二次启动不覆盖用户改动 ===')
writeFileSync(join(dataRoot, 'content', 'prompts', 'engine-skeleton.md'), '# 用户改过的\n', 'utf-8')
const second = prepareDataRoot(dataRoot, { seedContentDir })
check('已有文件不重复铺', second.seeded.length === 0, JSON.stringify(second.seeded))
check(
  '用户改动被保留',
  readFileSync(join(dataRoot, 'content', 'prompts', 'engine-skeleton.md'), 'utf-8') === '# 用户改过的\n',
)

console.log('\n=== 4. 导入旧数据（一次性、幂等） ===')
const legacy = join(root, 'legacy')
mkdirSync(join(legacy, 'saves', '一声入水-abc123'), { recursive: true })
writeFileSync(join(legacy, 'saves', '一声入水-abc123', 'case.json'), '{"id":"legacy"}', 'utf-8')
const imported = prepareDataRoot(dataRoot, { seedContentDir, importDir: legacy })
check('导入旧存档', imported.imported !== null && imported.imported.copied.includes('saves'), JSON.stringify(imported.imported))
check(
  '旧存档落地',
  existsSync(join(dataRoot, 'saves', '一声入水-abc123', 'case.json')),
)
check('写迁移标记', existsSync(join(dataRoot, '.imported-from-dev.json')))

writeFileSync(join(legacy, 'saves', '一声入水-abc123', 'case.json'), '{"id":"changed"}', 'utf-8')
const again = prepareDataRoot(dataRoot, { seedContentDir, importDir: legacy })
check('再次启动不再导入', again.imported === null)
check(
  '导入不覆盖已有文件',
  readFileSync(join(dataRoot, 'saves', '一声入水-abc123', 'case.json'), 'utf-8') === '{"id":"legacy"}',
)

console.log('\n=== 5. 导入旧存档以案件目录为单位（不拼出半新半旧的案件）===')
const legacy2 = join(root, 'legacy2')
mkdirSync(join(legacy2, 'saves', 'cases', '同名案-abc', 'branches'), { recursive: true })
writeFileSync(join(legacy2, 'saves', 'cases', '同名案-abc', 'case.json'), '{"src":"dev"}', 'utf-8')
writeFileSync(join(legacy2, 'saves', 'cases', '同名案-abc', 'branches', 'b-new.json'), '{"src":"dev-branch"}', 'utf-8')
mkdirSync(join(legacy2, 'saves', 'cases', '只在dev-xyz'), { recursive: true })
writeFileSync(join(legacy2, 'saves', 'cases', '只在dev-xyz', 'case.json'), '{"src":"dev-only"}', 'utf-8')
const dataRoot2 = join(root, 'data2')
mkdirSync(join(dataRoot2, 'saves', 'cases', '同名案-abc'), { recursive: true })
writeFileSync(join(dataRoot2, 'saves', 'cases', '同名案-abc', 'case.json'), '{"src":"installed"}', 'utf-8')
const imported2 = prepareDataRoot(dataRoot2, { importDir: legacy2 })
check(
  '目标已有的案件目录整个跳过（不把新分支文件拼进旧 case.json）',
  !existsSync(join(dataRoot2, 'saves', 'cases', '同名案-abc', 'branches', 'b-new.json'))
    && readFileSync(join(dataRoot2, 'saves', 'cases', '同名案-abc', 'case.json'), 'utf-8') === '{"src":"installed"}',
)
check('跳过的目录会报告出来', imported2.imported?.skipped.some((item) => item.includes('同名案-abc')) === true, JSON.stringify(imported2.imported))
check('目标没有的案件目录照常导入', existsSync(join(dataRoot2, 'saves', 'cases', '只在dev-xyz', 'case.json')))

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
