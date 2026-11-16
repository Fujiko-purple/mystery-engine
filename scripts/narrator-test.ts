import { formatNarratorView } from '../src/engine/narrator-view'
import { CASE_DESIGN_CONTRACT } from '../src/governance/case-design-contract'
import { PROMPT_DEFS } from '../src/governance/prompt-defs'
import { validateTruth } from '../src/engine/tools/shared'
import { TRUTH_PROTOCOL, REVIEW_TRUTH_PROMPT } from '../src/engine/game'
import type { CaseTruth } from '../src/engine/types'
const truth: CaseTruth = { caseType: 'murder', caseName: '测试', premise: '密室中备用钥匙消失', truth: '管家用备用钥匙进入书房', keyEvidence: [{ id: 'ev-1', evidence: '备用钥匙有磨损', pointsTo: '管家使用过' }], npcs: [{ name: '管家', identity: '老仆', secret: '他藏了钥匙' }], murderer: { identity: '管家', motive: '遗产' }, method: { trick: '备用钥匙' } }
const view = formatNarratorView(truth, [{ id: 'ev-1', label: '备用钥匙', category: '物证', description: '管家使用过', source: { type: 'clue' }, disclosure: 'discoverable', discovered: false, pointsTo: ['管家'], contradicts: [], aliases: [] }])
let pass=0, fail=0
const check=(n:string,ok:boolean)=>{if(ok){pass++;console.log('  ✅ '+n)}else{fail++;console.log('  ❌ '+n)}}
check('NarratorView 含完整真相', view.includes('管家用备用钥匙进入'))
check('NarratorView 含 NPC 秘密', view.includes('他藏了钥匙'))
check('NarratorView 含未发现证据内容', view.includes('备用钥匙') && view.includes('管家使用过'))
check('NarratorView 带稳定证据 ID', view.includes('[ev-1]'))
check('NarratorView 不含 verdictCriteria 字段', !view.includes('verdictCriteria:'))
check('生成协议含共享契约', TRUTH_PROTOCOL.includes(CASE_DESIGN_CONTRACT))
check('审查协议含共享契约', REVIEW_TRUTH_PROMPT.includes(CASE_DESIGN_CONTRACT))
check('允许无 NPC 的案件', validateTruth({ ...truth, npcs: [] }) === null)
check('提示词按数据流排序', PROMPT_DEFS.map((p) => p.id).join(',') === 'engine-skeleton,gm-rules,scene-protocol,truth-protocol,truth-review,truth-revise,start-game-prompt,action-protocol,reasoning-prompt,judge-claim,accuse-prompt,clue-graph')
console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
