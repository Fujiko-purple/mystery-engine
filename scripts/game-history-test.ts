import type { CaseInstance } from '../src/game/domain/checkpoint'
import { buildArchiveHistory } from '../src/game/runtime/history'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? ' — ' + detail : '')) }
}

function caseOf(id: string, caseName: string, caseType: string, sceneName: string, setting: string, mechanism: string, twist: string): CaseInstance {
  return {
    caseInstanceId: id,
    caseName,
    caseType,
    blueprint: {
      premise: { sceneName },
      tropeFingerprint: { settingTag: setting, mechanismTag: mechanism, twistTag: twist },
      worldTruth: { summary: 'SECRET-WORLD-TRUTH', coreMechanism: '手法摘要-X' },
      npcs: [{ secret: 'SECRET-NPC' }],
    },
  } as unknown as CaseInstance
}

console.log('========== V4 档案历史摘要测试 ==========')

const empty = buildArchiveHistory([])
check('空档案返回空摘要', empty.historyTopics === '' && empty.tropeHistory.length === 0)

const cases = [
  caseOf('c1', '旧书店', 'daily', '旧书店', '日常空间', '记录矛盾', '身份误会'),
  caseOf('c2', '雨夜公寓', 'mystery', '公寓', '封闭住宅', '时间缺口', '旧怨'),
  caseOf('c3', '社团教室', 'murder', '校园', '校园空间', '身份错位', '替身'),
]
const summary = buildArchiveHistory(cases)
check('场景摘要按案件换行', summary.historyTopics.split('\n').length === 3)
check('场景摘要含场景名', summary.historyTopics.includes('旧书店'))
check('场景摘要含类型/设定/场景', summary.historyTopics.includes('daily') && summary.historyTopics.includes('日常空间') && summary.historyTopics.includes('旧书店'))
check('场景摘要不带机制/反转', !summary.historyTopics.includes('记录矛盾') && !summary.historyTopics.includes('身份误会'))
check('真相摘要不含案名/场景名，以类型开头', summary.tropeHistory[0].startsWith('daily') && !summary.tropeHistory[0].includes('旧书店'))
check('真相摘要含案件类型和三项标签', summary.tropeHistory[0].includes('daily') && summary.tropeHistory[0].includes('日常空间') && summary.tropeHistory[0].includes('记录矛盾') && summary.tropeHistory[0].includes('身份误会'))
check('摘要不泄露 worldTruth 全文 / NPC secret', !JSON.stringify(summary).includes('SECRET-WORLD-TRUTH') && !JSON.stringify(summary).includes('SECRET-NPC'))
check('真相摘要带一句手法摘要', summary.tropeHistory[0].includes('手法：手法摘要-X') && !summary.historyTopics.includes('手法摘要-X'))
check('按配置只取最近 8 局', buildArchiveHistory([...cases, ...cases, ...cases], 8).tropeHistory.length === 8)
check('0 表示全部已归档案件', buildArchiveHistory([...cases, ...cases, ...cases], 0).tropeHistory.length === 9)
check('不填 limit 默认全部', buildArchiveHistory([...cases, ...cases, ...cases]).tropeHistory.length === 9)
check('传入顺序即最近优先', buildArchiveHistory(cases, 2).historyTopics.startsWith('daily'))

console.log('\n========== 结果: ' + pass + ' 通过 / ' + fail + ' 失败 ==========')
if (fail > 0) process.exit(1)
