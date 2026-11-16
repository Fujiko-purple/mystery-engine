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

// Journal: 唯一文本真源 + 持久化重建(用内存 localStorage 模拟浏览器)
const mem = new Map<string,string>()
;(globalThis as any).localStorage = {
  getItem: (k:string) => mem.get(k) ?? null,
  setItem: (k:string, v:string) => mem.set(k, v),
  removeItem: (k:string) => mem.delete(k),
  clear: () => mem.clear(),
  key: (i:number) => [...mem.keys()][i] ?? null,
  get length() { return mem.size },
}
const journalStore = new CheckpointStore()
const jc = journalStore.createCase({ caseName:'钟楼', caseTruth:truth, runId:'run-j' })
const jb = jc.branches[0]
const jb1 = createCheckpoint({ caseInstanceId:jc.caseInstanceId, branchId:jb.branchId, runId:'run-j', kind:'turn_before', turnNumber:1, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'assistant',content:'钟停在十点。'}] })
const ja1 = createCheckpoint({ caseInstanceId:jc.caseInstanceId, branchId:jb.branchId, runId:'run-j', kind:'turn_after', turnNumber:1, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'assistant',content:'钟停在十点。'},{role:'user',content:'【行动】玩家:打开钟罩'},{role:'assistant',content:'里面有一张纸条。'}] })
journalStore.appendCheckpoint(jc.caseInstanceId, jb.branchId, 'run-j', jb1)
journalStore.appendCheckpoint(jc.caseInstanceId, jb.branchId, 'run-j', ja1)
check('journal 只存玩家输入+正文,不重复工具消息', journalStore.getJournal(jc.caseInstanceId).length === 2)
check('journal 保留两回合正文', journalStore.getJournal(jc.caseInstanceId).map((e)=>e.body).join('|') === '钟停在十点。|里面有一张纸条。')
const saved = JSON.parse(mem.get('mystery-checkpoint-cases-v1') ?? '[]')
const savedCase = saved.find((x:any)=>x.caseInstanceId===jc.caseInstanceId)
const savedAfter = savedCase.branches[0].runs[0].checkpoints[1]
check('持久化时 checkpoint 不再重复保存 messages', Array.isArray(savedAfter.messages) && savedAfter.messages.length === 0)
const reloaded = new CheckpointStore()
const rcp = reloaded.findCheckpoint(ja1.checkpointId)
check('重新加载后 messages 从 journal 还原', rcp?.messages.length === 4 && rcp?.messages[3]?.content === '里面有一张纸条。')
const journalFork = reloaded.forkBranch({ caseInstanceId:jc.caseInstanceId, checkpointId:ja1.checkpointId, title:'分支' })
const forkCp = journalFork.runs[0].checkpoints[0]
check('分支起点引用 journal,不再复制正文', forkCp.journalSeq === 2)
const reloaded2 = new CheckpointStore()
const forkCp2 = reloaded2.findCheckpoint(forkCp.checkpointId)
check('重新加载后分支仍能还原完整正文', forkCp2?.messages.length === 4)

console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
