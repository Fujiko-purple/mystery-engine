import { createInitialState } from '../src/engine/state'
import { CheckpointStore, createCheckpoint } from '../src/domain/checkpoints'
import type { CaseTruth } from '../src/engine/types'
let pass=0,fail=0
const check=(n:string,ok:boolean)=>{if(ok){pass++;console.log('  ✅ '+n)}else{fail++;console.log('  ❌ '+n)}}
const truth: CaseTruth={caseType:'daily',caseName:'旧书店',premise:'一本旧书消失',truth:'店员把书放回仓库',keyEvidence:[{id:'ev-1',evidence:'仓库登记',pointsTo:'店员'}],npcs:[]}
const store=new CheckpointStore()
const c=store.createCase({caseName:'旧书店',caseTruth:truth,runId:'run-1'})
const branch=c.branches[0]
const before=createCheckpoint({caseInstanceId:c.caseInstanceId,branchId:branch.branchId,runId:'run-1',kind:'turn_before',turnNumber:1,state:{...createInitialState(),phase:'playing',caseName:'旧书店'}})
const after=createCheckpoint({caseInstanceId:c.caseInstanceId,branchId:branch.branchId,runId:'run-1',kind:'turn_after',turnNumber:1,state:{...createInitialState(),phase:'playing',caseName:'旧书店',ap:4}})
store.appendCheckpoint(c.caseInstanceId,branch.branchId,'run-1',before)
store.appendCheckpoint(c.caseInstanceId,branch.branchId,'run-1',after)
check('案件有原始分支',c.branches.length===1)
check('Run 有 2 个检查点',branch.runs[0].checkpoints.length===2)
check('行动前快照 AP=5',before.state.ap===5)
check('响应后快照 AP=4',after.state.ap===4)
const fork=store.forkBranch({caseInstanceId:c.caseInstanceId,checkpointId:before.checkpointId,title:'换一个选择'})
check('新分支挂在同一案件',store.getCase(c.caseInstanceId)?.branches.length===2)
check('新分支记录父分支',fork.parentBranchId===branch.branchId)
check('新分支记录 fork 点',fork.forkCheckpointId===before.checkpointId)
check('原分支检查点未变',branch.runs[0].checkpoints.length===2)
const cp=store.findCheckpoint(before.checkpointId)
if(cp) cp.state.ap=99
check('checkpoint 内部状态可独立修改',store.findCheckpoint(before.checkpointId)?.state.ap===99)
store.attachRunManifest(c.caseInstanceId,fork.branchId,fork.runs[0].runId,{runId:fork.runs[0].runId,createdAt:Date.now(),model:'test'})
check('manifest 挂到新 Run',fork.runs[0].manifest?.model==='test')
console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
