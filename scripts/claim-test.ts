import { newSession } from '../src/engine/game'
import { parseClaim, judgeClaim } from '../src/engine/claim'
import { __setChatTransportForTest } from '../src/engine/llm'
import type { CaseTruth } from '../src/engine/types'
let pass=0,fail=0
const check=(n:string,ok:boolean)=>{if(ok){pass++;console.log('  ✅ '+n)}else{fail++;console.log('  ❌ '+n)}}
const truth: CaseTruth={caseType:'murder',caseName:'测试',premise:'书房密室',truth:'管家用备用钥匙进入书房',keyEvidence:[{id:'ev-1',evidence:'备用钥匙磨损',pointsTo:'管家使用过'}],npcs:[{name:'管家',identity:'老仆',secret:'他藏了钥匙'}],murderer:{identity:'管家',motive:'遗产'},method:{trick:'备用钥匙'},minEvidenceFloor:1}
function session(withEvidence:boolean){const s=newSession();s.state={...s.state,phase:'playing',caseTruth:truth,clues:withEvidence?[{id:'c1',category:'物证',text:'备用钥匙',isNew:false,isKey:false,evidenceId:'ev-1'}]:[],evidenceDiscovered:withEvidence?['ev-1']:[]};return s}
async function main(){
  __setChatTransportForTest(((_m:any,_t:any,opts:any)=>{ if(opts.stage==='claim_parse') return Promise.resolve({content:null,reasoning:null,toolCalls:[{id:'1',name:'submit_claim_draft',args:{targetText:'管家',conclusionText:'用备用钥匙进入书房',citedEvidenceIds:['ev-1','bogus'],unmappedQuotes:[]},raw:{} as any}]}); if(opts.stage==='judge_claim') return Promise.resolve({content:null,reasoning:null,toolCalls:[{id:'2',name:'submit_verdict',args:{verdict:'win',targetMatched:true,conclusionMatched:true,evidenceMatched:true,reason:'目标与结论匹配'},raw:{} as any}]}); return Promise.resolve({content:null,reasoning:null,toolCalls:[]})}) as any)
  const s=session(true); const d=await parseClaim(s,'我认为是管家用备用钥匙进入书房'); check('解析出指认对象',d.targetText==='管家'); check('过滤不存在的证据 ID',d.citedEvidenceIds.length===1&&d.citedEvidenceIds[0]==='ev-1'); const v=await judgeClaim(s,d); check('判定 AI 返回 win',v.success); check('判定记录 decidedBy=ai-judge',v.decidedBy==='ai-judge'); const none=session(false); const nv=await judgeClaim(none,{...d,citedEvidenceIds:[]}); check('无已发现证据时强制 lose',!nv.success&&!nv.evidenceMatched)
  __setChatTransportForTest(null); console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
}
main().catch(e=>{__setChatTransportForTest(null);console.error(e);process.exit(1)})