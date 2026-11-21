/**
 * 提示词漂移守卫。
 *
 * 背景：2026-11-21「玩家台词必须用「」落地」这条规则写进了内置默认（src/game/prompts），
 * 但运行时真正发给模型的是 content/prompts/<id>/<active>.md 这份可编辑副本，
 * 副本没跟上 → 模型一直没收到这条规则，正文里只剩「你直接问他们……」这种概述。
 *
 * 这里锁两件事：
 * 1) prompts.generated.ts 与 src/game/prompts/*.md 一致；
 * 2) 所有 content/prompts/<id>/default.md 与内置默认一致（自建版本如「怪谈轻喜泛化捆绑包」不受影响）。
 */

import { PROMPT_IDS } from '../src/game/prompts/ids'
import {
  buildGeneratedSource,
  inspectContentDefaults,
  normalizePromptText,
  readGeneratedSource,
} from './game-prompts-sync'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

console.log('\n=== 1. 内置镜像 prompts.generated.ts ===')
check('与 src/game/prompts/*.md 一致', readGeneratedSource() === buildGeneratedSource(), '跑 npx tsx scripts/game-prompts-sync.ts')

console.log('\n=== 2. content/prompts 的 default.md ===')
const defaults = inspectContentDefaults()
check('至少读到一份 content 副本', defaults.length > 0, String(defaults.length))
const drifted = defaults.filter((item) => normalizePromptText(item.current ?? '') !== normalizePromptText(item.expected))
check('全部与内置默认一致', drifted.length === 0, drifted.map((item) => item.id).join(', ') + '（跑 npx tsx scripts/game-prompts-sync.ts 同步）')
check('覆盖到关键的两份（GM 法则 / 行动回合协议）', ['engine-skeleton', 'action-protocol'].every((id) => defaults.some((item) => item.id === id)))
check('PROMPT_IDS 数量与副本对得上', PROMPT_IDS.length >= defaults.length)

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) { console.error('失败: ' + fail); process.exit(1) }
