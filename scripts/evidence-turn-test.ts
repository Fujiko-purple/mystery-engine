import { applyTool, createInitialState } from '../src/engine/state'
import { formatDiscoverableEvidenceHints } from '../src/engine/evidence'
import type { CaseTruth } from '../src/engine/types'
let pass=0,fail=0
const check=(n:string,ok:boolean,detail='')=>{if(ok){pass++;console.log('  ✅ '+n)}else{fail++;console.log('  ❌ '+n+(detail?' — '+detail:''))}}
const truth: CaseTruth={caseType:'daily',caseName:'测试',premise:'书消失',truth:'店员放回仓库',keyEvidence:[{id:'ev-1',evidence:'仓库登记',pointsTo:'店员'}],npcs:[]}
const state={...createInitialState(),phase:'playing' as const,turnId:'t1',caseTruth:truth}
const r=applyTool(state,{name:'submit_turn',args:{body:'你找到了仓库登记。',options:[{text:'继续调查',cost:1}],unlockedEvidenceIds:['ev-1'],notes:[{category:'推理',text:'仓库门有点新'}]}})
check('submit_turn 成功',r.result.ok)
check('核心证据已登记',r.state.clues.some((c)=>c.evidenceId==='ev-1'&&c.isKey))
check('风味笔记没有核心证据 ID',r.state.clues.some((c)=>c.text==='仓库门有点新'&&!c.evidenceId))
check('证据发现快照包含 ev-1',(r.state.evidenceDiscovered??[]).includes('ev-1'))
const bad=applyTool(state,{name:'submit_turn',args:{body:'x',options:[{text:'继续'}],unlockedEvidenceIds:['nope']}})
check('未知核心证据被拒绝',!bad.result.ok)
const missingId=applyTool(state,{name:'submit_turn',args:{body:'你找到了仓库登记。',options:[{text:'继续'}]}})
check('正文点名证据但漏 ID 被要求补登',!missingId.result.ok && String(missingId.result.error??'').includes('unlockedEvidenceIds'))
const hintTruth: CaseTruth={caseType:'daily',caseName:'测试',premise:'纸箱',truth:'老周搬家',keyEvidence:[{id:'ev-home',evidence:'老周家门口捆着七八个纸箱,女儿在收拾',pointsTo:'老周要搬走',accessPaths:[{sourceType:'location',sourceId:'老周家',conditionText:'检查门口纸箱并询问女儿'}],unlock:{requiredScene:'老周家'}}],npcs:[]}
const hintAtHome={...createInitialState(),phase:'playing' as const,turnId:'t2',sceneName:'老周家',caseTruth:hintTruth}
const hintAway={...hintAtHome,sceneName:'面包房'}
const hints=formatDiscoverableEvidenceHints(hintAtHome)
check('可发现证据菜单含 ID',hints.includes('ev-home')&&hints.includes('unlockedEvidenceIds'),hints)
check('可发现证据菜单含 accessPaths',hints.includes('location:老周家')&&hints.includes('检查门口纸箱'),hints)
check('不在场景时不泄露可发现证据',formatDiscoverableEvidenceHints(hintAway)==='')
console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
