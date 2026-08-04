/** 临时验证:彩蛋人物在真相里的角色定位(是否背景路人)——跑完即删 */
import { readdirSync, readFileSync } from 'node:fs'
import { newSession, enterDifficultySelect, generateTruth } from './src/engine/game'
import { buildEasterEggs, buildHistoryTopics, type ArchiveEntry } from './src/archive'

const list: ArchiveEntry[] = readdirSync('saves/cases')
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(readFileSync(`saves/cases/${f}`, 'utf-8')))

const session = newSession()
enterDifficultySelect(session)
const injection = buildHistoryTopics(list) + buildEasterEggs(list)

const truth = await generateTruth(session, '标准', injection, {})
console.log('案件:', truth.caseName, '|', truth.caseType)

const pool = list.flatMap((a) => (a.truth?.npcs ?? []).map((n) => n?.name).filter(Boolean))
const json = JSON.stringify(truth)
const appeared = pool.filter((n) => n && json.includes(n))
console.log('真相里出现的旧案人物:', appeared.length ? appeared.join(', ') : '(无)')

// 关键:彩蛋人物的角色定位——是否被写成凶手/关键证人/决定性证据
for (const name of appeared) {
  const idx = json.indexOf(name)
  console.log(`\n--- 「${name}」上下文:`)
  console.log(json.slice(Math.max(0, idx - 150), idx + 250))
}
// 若彩蛋人物在 npcs 里,看 identity 是否背景定位
console.log('\n=== 全部角色(npcs) ===')
for (const n of truth.npcs) console.log(`- ${n.name}(${n.identity ?? '?'})`)
// 判定:彩蛋人物是否为凶手/手法关键
const murderer = truth.murderer?.identity
console.log('\n凶手:', murderer ?? '(无凶手)')
console.log('彩蛋人物是否凶手:', appeared.some((n) => n === murderer) ? '❌是!' : '✅否')
