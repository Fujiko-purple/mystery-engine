import { applyTool, createInitialState } from '../src/engine/state'
import type { CaseTruth } from '../src/engine/types'
let pass=0,fail=0
const check=(n:string,ok:boolean)=>{if(ok){pass++;console.log('  ✅ '+n)}else{fail++;console.log('  ❌ '+n)}}
const truth: CaseTruth={caseType:'daily',caseName:'测试',premise:'书消失',truth:'店员放回仓库',keyEvidence:[{id:'ev-1',evidence:'仓库登记',pointsTo:'店员'}],npcs:[]}
const state={...createInitialState(),phase:'playing' as const,turnId:'t1',caseTruth:truth}
const r=applyTool(state,{name:'submit_turn',args:{body:'你找到了仓库登记。',options:[{text:'继续调查',cost:1}],unlockedEvidenceIds:['ev-1'],notes:[{category:'推理',text:'仓库门有点新'}]}})
check('submit_turn 成功',r.result.ok)
check('核心证据已登记',r.state.clues.some((c)=>c.evidenceId==='ev-1'&&c.isKey))
check('风味笔记没有核心证据 ID',r.state.clues.some((c)=>c.text==='仓库门有点新'&&!c.evidenceId))
check('证据发现快照包含 ev-1',(r.state.evidenceDiscovered??[]).includes('ev-1'))
const bad=applyTool(state,{name:'submit_turn',args:{body:'x',options:[{text:'继续'}],unlockedEvidenceIds:['nope']}})
check('未知核心证据被拒绝',!bad.result.ok)
console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
