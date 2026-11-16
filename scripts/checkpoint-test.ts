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
check('持久化时 checkpoint 不再重复保存 state', savedAfter.state === undefined && Array.isArray(savedCase.stateJournal) && savedCase.stateJournal.length > 0)
check('相同状态只存一份', savedCase.stateJournal.length === 1)
const reloaded = new CheckpointStore()
const rcp = reloaded.findCheckpoint(ja1.checkpointId)
check('重新加载后 messages 从 journal 还原', rcp?.messages.length === 4 && rcp?.messages[3]?.content === '里面有一张纸条。')
check('重新加载后 state 从 stateJournal 还原', rcp?.state.ap === ja1.state.ap)
const journalFork = reloaded.forkBranch({ caseInstanceId:jc.caseInstanceId, checkpointId:ja1.checkpointId, title:'分支' })
const forkCp = journalFork.runs[0].checkpoints[0]
check('分支起点引用 journal,不再复制正文', forkCp.journalSeq === 2)
const reloaded2 = new CheckpointStore()
const forkCp2 = reloaded2.findCheckpoint(forkCp.checkpointId)
check('重新加载后分支仍能还原完整正文', forkCp2?.messages.length === 4)


// 分支隔离:父分支在 fork 后的回合不能混入子分支
const childBranch = journalFork
const childCp = createCheckpoint({ caseInstanceId:jc.caseInstanceId, branchId:childBranch.branchId, runId:childBranch.runs[0].runId, kind:'turn_after', turnNumber:2, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'assistant',content:'钟停在十点。'},{role:'user',content:'【行动】玩家:打开钟罩'},{role:'assistant',content:'里面有一张纸条。'},{role:'user',content:'【行动】玩家:读纸条'},{role:'assistant',content:'子分支:纸条上写着十点。'}] })
reloaded.appendCheckpoint(jc.caseInstanceId, childBranch.branchId, childBranch.runs[0].runId, childCp)
const parentLater = createCheckpoint({ caseInstanceId:jc.caseInstanceId, branchId:jb.branchId, runId:'run-j', kind:'turn_after', turnNumber:2, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'assistant',content:'钟停在十点。'},{role:'user',content:'【行动】玩家:打开钟罩'},{role:'assistant',content:'里面有一张纸条。'},{role:'user',content:'【行动】玩家:父分支后续'},{role:'assistant',content:'父分支后续正文'}] })
reloaded.appendCheckpoint(jc.caseInstanceId, jb.branchId, 'run-j', parentLater)
const reloadedBranch = new CheckpointStore()
const childReloaded = reloadedBranch.findCheckpoint(childCp.checkpointId)
check('子分支不混入父分支 fork 后的回合', (childReloaded?.messages.length ?? 0) === 6 && !childReloaded?.messages.some((m) => String(m.content).includes('父分支后续')))

// 真实重复对话必须保留,不能被文本去重吞掉
const dupCase = journalStore.createCase({ caseName:'重复', caseTruth:truth, runId:'run-dup' })
const dupBranch = dupCase.branches[0]
const dupOpening = createCheckpoint({ caseInstanceId:dupCase.caseInstanceId, branchId:dupBranch.branchId, runId:'run-dup', kind:'opening', turnNumber:0, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'}] })
const dupOne = createCheckpoint({ caseInstanceId:dupCase.caseInstanceId, branchId:dupBranch.branchId, runId:'run-dup', kind:'turn_after', turnNumber:1, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'}] })
const dupTwo = createCheckpoint({ caseInstanceId:dupCase.caseInstanceId, branchId:dupBranch.branchId, runId:'run-dup', kind:'turn_after', turnNumber:2, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'}] })
journalStore.appendCheckpoint(dupCase.caseInstanceId, dupBranch.branchId, 'run-dup', dupOpening)
journalStore.appendCheckpoint(dupCase.caseInstanceId, dupBranch.branchId, 'run-dup', dupOne)
journalStore.appendCheckpoint(dupCase.caseInstanceId, dupBranch.branchId, 'run-dup', dupTwo)
check('重复对话不会被文本去重吞掉', journalStore.getJournal(dupCase.caseInstanceId).length === 3)
const reloadedDup = new CheckpointStore()
check('重复对话重载后仍完整', reloadedDup.findCheckpoint(dupTwo.checkpointId)?.messages.length === 6)

// scene 提示词不能进 journal / 回灌上下文
const sceneCase = journalStore.createCase({ caseName:'场景', caseTruth:truth, runId:'run-scene' })
const sceneBranch = sceneCase.branches[0]
const sceneCp = createCheckpoint({ caseInstanceId:sceneCase.caseInstanceId, branchId:sceneBranch.branchId, runId:'run-scene', kind:'scene', turnNumber:0, state:createInitialState(), messages:[{role:'user',content:'【开局】游戏开始,请提供三个场景选项。'},{role:'assistant',content:''}] })
const sceneOpening = createCheckpoint({ caseInstanceId:sceneCase.caseInstanceId, branchId:sceneBranch.branchId, runId:'run-scene', kind:'opening', turnNumber:0, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'assistant',content:'钟停在十点。'}] })
journalStore.appendCheckpoint(sceneCase.caseInstanceId, sceneBranch.branchId, 'run-scene', sceneCp)
journalStore.appendCheckpoint(sceneCase.caseInstanceId, sceneBranch.branchId, 'run-scene', sceneOpening)
check('scene 提示词不进入 journal', journalStore.getJournal(sceneCase.caseInstanceId).length === 1)
const reloadedScene = new CheckpointStore()
const sceneOpeningReloaded = reloadedScene.findCheckpoint(sceneOpening.checkpointId)
check('scene 提示词不会回灌上下文', sceneOpeningReloaded?.messages.length === 2 && !String(sceneOpeningReloaded?.messages[0]?.content).includes('提供三个场景'))

// 损坏记录不能拖垮其它案件
const goodSnapshot = JSON.parse(JSON.stringify(journalStore.getCase(jc.caseInstanceId)))
mem.set('mystery-checkpoint-cases-v1', JSON.stringify([{ caseInstanceId:'broken', branches:[{ branchId:'b', runs:[{ runId:'r' }] }] }, goodSnapshot]))
const recovered = new CheckpointStore()
check('损坏案件被跳过,好案件仍加载', recovered.listCases().some((item) => item.caseInstanceId === jc.caseInstanceId))
recovered.createCase({ caseName:'新案件', caseTruth:truth, runId:'run-new' })
const afterWrite = new CheckpointStore()
check('跳过损坏记录后不会覆盖已有好档案', afterWrite.listCases().some((item) => item.caseInstanceId === jc.caseInstanceId))



// 旧 localStorage(无 journal)迁移:历史回合号不能被当前回合覆盖
const legacyCase = JSON.parse(JSON.stringify(journalStore.getCase(dupCase.caseInstanceId)))
legacyCase.journal = undefined
for (const branch of legacyCase.branches) for (const run of branch.runs) for (const cp of run.checkpoints) delete cp.journalSeq
mem.set('mystery-checkpoint-cases-v1', JSON.stringify([legacyCase]))
const legacyStore = new CheckpointStore()
const legacyBranch = legacyStore.getCase(dupCase.caseInstanceId)?.branches[0]
const legacyRun = legacyBranch?.runs[0]
if (legacyBranch && legacyRun) {
  const legacyNew = createCheckpoint({ caseInstanceId:dupCase.caseInstanceId, branchId:legacyBranch.branchId, runId:legacyRun.runId, kind:'turn_after', turnNumber:3, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'},{role:'user',content:'【行动】玩家:继续'},{role:'assistant',content:'（沉默）'}] })
  legacyStore.appendCheckpoint(dupCase.caseInstanceId, legacyBranch.branchId, legacyRun.runId, legacyNew)
  const turns = legacyStore.getJournal(dupCase.caseInstanceId).map((e) => e.turnNumber)
  check('旧数据迁移保留历史回合号', new Set(turns).size >= 3 && turns.includes(3))
  check('旧数据迁移后新回合不重复历史正文', legacyStore.getJournal(dupCase.caseInstanceId).length === 4)
}


// 空正文回合不能把下一回合正文错配过来
const emptyCase = journalStore.createCase({ caseName:'空正文', caseTruth:truth, runId:'run-empty' })
const emptyBranch = emptyCase.branches[0]
const emptyCp = createCheckpoint({ caseInstanceId:emptyCase.caseInstanceId, branchId:emptyBranch.branchId, runId:'run-empty', kind:'turn_after', turnNumber:2, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:看钟'},{role:'user',content:'【行动】玩家:开抽屉'},{role:'assistant',content:'抽屉有钥匙。'}] })
journalStore.appendCheckpoint(emptyCase.caseInstanceId, emptyBranch.branchId, 'run-empty', emptyCp)
check('空正文不跨 user 错配', journalStore.getJournal(emptyCase.caseInstanceId).length === 2 && journalStore.getJournal(emptyCase.caseInstanceId)[0].body === '')
const reloadedEmpty = new CheckpointStore()
check('空正文重载后不多出幻觉回合', reloadedEmpty.findCheckpoint(emptyCp.checkpointId)?.messages.length === 3)


// 切场景换 runId 必须能补 RunRecord,否则 appendCheckpoint 抛错
const switchStore = new CheckpointStore()
const switchCase = switchStore.createCase({ caseName:'切场景', caseTruth:truth, runId:'run-switch-a' })
const switchBranch = switchCase.branches[0]
switchStore.ensureRun(switchCase.caseInstanceId, switchBranch.branchId, 'run-switch-b')
const switchCp = createCheckpoint({ caseInstanceId:switchCase.caseInstanceId, branchId:switchBranch.branchId, runId:'run-switch-b', kind:'turn_after', turnNumber:1, state:createInitialState(), messages:[{role:'user',content:'【行动】玩家:换地点'},{role:'assistant',content:'到了新地点。'}] })
switchStore.appendCheckpoint(switchCase.caseInstanceId, switchBranch.branchId, 'run-switch-b', switchCp)
check('切场景后新 runId 有 RunRecord,可继续 append', switchStore.findCheckpoint(switchCp.checkpointId) !== null)



// 导出/导入唯一记录:完整上下文可跨实例继续
const exported = journalStore.exportCase(jc.caseInstanceId)
if (!exported) throw new Error('export failed')
const imported = journalStore.importCase(exported)
check('导出/导入保留 journal 条数', (imported.journal?.length ?? 0) === journalStore.getJournal(jc.caseInstanceId).length)
check('导出/导入保留 stateJournal/分支/快照', (imported.stateJournal?.length ?? 0) > 0 && imported.branches.length > 0 && imported.branches[0].runs[0].checkpoints.length > 0)
const importedCp = imported.branches[0].runs[0].checkpoints[1]
check('导出/导入后 checkpoint 可从 journal+state 恢复', importedCp.messages.length > 0 && importedCp.state.ap >= 0)


console.log('\n========== 结果: '+pass+' 通过 / '+fail+' 失败 =========='); if(fail)process.exit(1)
