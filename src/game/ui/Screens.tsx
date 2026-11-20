import { useState } from 'react'
import { useGameStore } from '../store'
import { riskBandText } from '../domain/blueprint'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { ElapsedTime } from './ElapsedTime'
import { GenerationProgress, type GenerationStep } from './GenerationProgress'
import { StartBriefingModal } from './StartBriefingModal'
import { stageName } from '../domain/stage-meta'

const SCENE_STEPS: GenerationStep[] = [
  { stage: 'scene_generate', label: stageName('scene_generate'), hint: '按本轮约束包采样三份互不重复的卷宗。' },
]

const CASE_STEPS: GenerationStep[] = [
  { stage: 'truth_generate', label: stageName('truth_generate'), hint: '模型提交完整蓝图，程序先做结构校验。' },
  { stage: 'truth_review', label: stageName('truth_review'), hint: '独立审查八条契约（含玩家身份）；不通过就带着意见重写。' },
  { stage: 'truth_revise', label: stageName('truth_revise'), optional: true, hint: '只有审查未通过时才出现。' },
  { stage: 'opening', label: stageName('opening'), hint: '蓝图锁定后生成第一幕。' },
]

const OPENING_STEPS: GenerationStep[] = [
  { stage: 'opening', label: '写开场', hint: '从开场前快照重新生成第一幕；原分支保留。' },
]

export function Lobby() {
  const busy = useGameStore((s) => s.busy)
  const busyBranchId = useGameStore((s) => s.busyBranchId)
  const stageLabel = useGameStore((s) => s.stageLabel)
  const process = useGameStore((s) => s.process)
  const session = useGameStore((s) => s.session)
  const requestScenes = useGameStore((s) => s.requestScenes)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const [briefingOpen, setBriefingOpen] = useState(false)
  const hasSaved = session.store.listCases().length > 0
  const runningStartedAt = [...process].reverse().find((entry) => entry.status === 'running')?.startedAt

  return (
    <div className="relative flex min-h-[60vh] flex-col items-center justify-center px-4">
      <div className="relative w-full max-w-lg">
        <div
          className="relative rounded-2xl border border-amber-200/25 bg-slate-900/50 shadow-xl"
          style={{ animation: 'lobby-rise 0.6s ease-out both' }}
        >
          <div className="flex items-baseline justify-between border-b border-amber-200/15 px-8 pb-3.5 pt-6">
            <span className="text-xs font-semibold tracking-widest text-amber-200/90">卷宗编号 · 未登记</span>
            <span className="text-[9px] uppercase tracking-[0.35em] text-slate-400/80">Mystery File</span>
          </div>

          <div className="px-8 pb-7 pt-10 text-center">
            <h1 className="text-4xl font-extrabold tracking-[0.12em] text-amber-50">推理游戏引擎</h1>
            <div className="mt-5 flex items-center justify-center gap-2">
              <span className="h-px w-12 bg-amber-100/25" />
              <span className="h-1.5 w-1.5 rotate-45 bg-red-700/80" />
              <span className="h-px w-12 bg-amber-100/25" />
            </div>
            <p className="mt-5 text-sm tracking-widest text-slate-300/80">
              AI 驱动的沉浸式文字推理 · 每个案件都是全新的
            </p>
          </div>

          <div className="border-t border-white/10 px-8 py-7 text-center">
            {busy && (!busyBranchId || busyBranchId === session.branchId) ? (
              <div className="flex flex-col items-center gap-3 py-2">
                <span className="relative flex h-11 w-11 items-center justify-center">
                  <span className="absolute inset-0 animate-spin rounded-full border-2 border-violet-400/20 border-t-violet-300" />
                  <Icon name="sparkles" size={17} className="text-violet-300" />
                </span>
                <div className="text-sm font-medium text-violet-100">{stageLabel || '正在生成案件候选…'}</div>
                <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                  {runningStartedAt ? <ElapsedTime startedAt={runningStartedAt} /> : null}
                  <span>生成中 · 可以先打开「过程」查看已发送内容</span>
                </div>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setBriefingOpen(true)}
                  className="btn-bounce rounded-full bg-gradient-to-r from-rose-300 to-pink-400 px-14 py-3.5 text-lg font-bold tracking-[0.2em] text-rose-950 shadow-lg transition-colors duration-200 hover:brightness-95"
                >
                  开 始 游 戏
                </button>
                {hasSaved && (
                  <button
                    type="button"
                    onClick={() => { restoreLatest() }}
                    className="mt-4 block w-full text-center text-[11px] text-slate-500 transition hover:text-amber-200"
                  >
                    继续上次调查
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <StartBriefingModal
        open={briefingOpen}
        onClose={() => setBriefingOpen(false)}
        onConfirm={() => {
          setBriefingOpen(false)
          void requestScenes()
        }}
      />
    </div>
  )
}

export function SceneSelect({ onProcess }: { onProcess?: () => void }) {
  const state = useGameStore((s) => s.session.state)
  const busy = useGameStore((s) => s.busy)
  const chooseScene = useGameStore((s) => s.chooseScene)
  const rerollScenes = useGameStore((s) => s.rerollScenes)
  const init = useGameStore((s) => s.init)
  if (busy) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <GenerationProgress
          title="正在重新抽取三份卷宗"
          subtitle="上一批候选已收起；新候选会整体替换，不保留半成品。"
          steps={SCENE_STEPS}
          onProcess={onProcess}
          footer="约束包与历史案件标签仍在同一条请求里；生成失败会保留失败记录，重试不会覆盖。"
        />
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] tracking-[0.3em] text-amber-300/70">CASE FILES</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-100">选择一份卷宗</h1>
          {state.lastText && <div className="mt-2 max-w-2xl text-sm leading-7 text-slate-400">{renderAiText(state.lastText)}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" disabled={busy} onClick={() => { void rerollScenes() }} className="rounded-lg border border-violet-300/60 bg-violet-500/20 px-3 py-1.5 text-xs font-medium text-violet-100 shadow-lg transition hover:bg-violet-500/30 disabled:cursor-not-allowed disabled:opacity-40">换一批</button>
          <button type="button" onClick={init} className="rounded-lg border border-slate-400/50 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 shadow-lg transition hover:border-slate-200/70 hover:bg-slate-800">返回大厅</button>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        {state.sceneOptions.map((option, index) => (
          <button key={option.caseName + index} type="button" disabled={busy} onClick={() => chooseScene(index)}
            className="group relative flex min-h-[300px] flex-col overflow-hidden rounded-2xl border border-slate-700/70 bg-slate-950/70 p-5 text-left transition hover:-translate-y-1 hover:border-amber-400/60 hover:bg-slate-900/80 disabled:opacity-50">
            <div className="mb-4 inline-flex w-fit items-center gap-1 rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-1 text-[10px] text-violet-200">
              <Icon name="book-open" size={11} />{option.genreHint || '未标注题材'}
            </div>
            <h2 className="text-lg font-semibold text-amber-100">{option.caseName}</h2>
            <p className="mt-1 text-xs text-slate-500">{option.sceneName}</p>
            <p className="mt-4 flex-1 text-sm leading-7 text-slate-400">{option.sceneDesc}</p>
            {option.playerHook && (
              <div className="mt-3 rounded-lg border border-amber-400/15 bg-amber-400/5 px-2.5 py-2">
                <div className="text-[9px] tracking-[0.18em] text-amber-300/70">你将扮演</div>
                <p className="mt-1 text-[11px] leading-5 text-amber-100/80">{option.playerHook}</p>
              </div>
            )}
            <span className="mt-5 inline-flex items-center gap-1 text-xs text-violet-300 transition group-hover:text-amber-200">翻开卷宗 <Icon name="arrow-right" size={12} /></span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function DifficultySelect({ onProcess }: { onProcess?: () => void }) {
  const session = useGameStore((s) => s.session)
  const busy = useGameStore((s) => s.busy)
  const chooseDifficulty = useGameStore((s) => s.chooseDifficulty)
  const lastOperation = useGameStore((s) => s.lastOperation)
  const [picked, setPicked] = useState<string | null>(null)
  const regeneratingOpening = lastOperation?.label === '重写开场'
  const difficulty = [
    { id: '简单', desc: '线索更明显，风险带 ' + riskBandText('简单') + '；长案会取更高容错。' },
    { id: '标准', desc: '误导有深度，风险带 ' + riskBandText('标准') + '；需要认真核对证词与物证。' },
    { id: '困难', desc: '误导更难识破，风险带 ' + riskBandText('困难') + '；具体上限由案件长度决定。' },
  ]
  if (busy) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <GenerationProgress
          title={regeneratingOpening ? '正在重写开场' : '正在构建《' + (session.selectedCaseName ?? '未命名案件') + '》'}
          subtitle={regeneratingOpening ? '从开场前快照新建分支，原分支完整保留。' : '真相生成、独立审查、必要时修正，最后才写开场。'}
          steps={regeneratingOpening ? OPENING_STEPS : CASE_STEPS}
          onProcess={onProcess}
          footer={regeneratingOpening ? '重写过程会作为新一轮追加在过程面板末尾；失败重试也只重跑开场，不再新建分支。' : '阶段按实际调用顺序实时出现；审查未通过会先记录失败/意见，再进入修正，不会直接跳到写开场。'}
        />
      </div>
    )
  }
  return (
    <div className="mx-auto max-w-3xl">
      <p className="text-[11px] tracking-[0.3em] text-amber-300/70">DIFFICULTY</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-100">难度决定世界的容错</h1>
      <p className="mt-3 text-sm leading-7 text-slate-400">《{session.selectedCaseName ?? '未命名案件'}》· {session.state.sceneName}</p>
      <div className="mt-6 space-y-3">
        {difficulty.map((item) => (
          <button key={item.id} type="button" disabled={busy} onClick={() => setPicked(item.id)}
            className={cx('flex w-full items-start gap-4 rounded-xl border px-4 py-4 text-left transition', picked === item.id ? 'border-violet-400 bg-violet-500/10' : 'border-slate-700/70 bg-slate-950/60 hover:border-slate-500')}>
            <span className={cx('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border', picked === item.id ? 'border-violet-300 bg-violet-500/30' : 'border-slate-600')}>
              {picked === item.id && <span className="h-2 w-2 rounded-full bg-violet-200" />}
            </span>
            <span>
              <span className="block text-sm font-semibold text-slate-100">{item.id}</span>
              <span className="mt-1 block text-xs leading-6 text-slate-400">{item.desc}</span>
            </span>
          </button>
        ))}
      </div>
      <button type="button" disabled={busy || !picked} onClick={() => picked && void chooseDifficulty(picked)}
        className="mt-6 w-full rounded-xl bg-violet-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-40">
        进入案件
      </button>
    </div>
  )
}