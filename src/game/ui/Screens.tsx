import { useState } from 'react'
import { useV4Store } from '../store'
import { riskBandText } from '../domain/blueprint'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { ElapsedTime } from './ElapsedTime'

export function Lobby() {
  const busy = useV4Store((s) => s.busy)
  const stageLabel = useV4Store((s) => s.stageLabel)
  const process = useV4Store((s) => s.process)
  const session = useV4Store((s) => s.session)
  const requestScenes = useV4Store((s) => s.requestScenes)
  const restoreLatest = useV4Store((s) => s.restoreLatest)
  const hasSaved = session.store.listCases().length > 0
  const runningStartedAt = [...process].reverse().find((entry) => entry.status === 'running')?.startedAt

  return (
    <div className="relative flex min-h-[60vh] flex-col items-center justify-center px-4">
      <div className="relative w-full max-w-lg">
        <div
          className="relative rounded-2xl border border-amber-200/25 bg-slate-900/50 shadow-xl backdrop-blur-md"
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
            {busy ? (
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
                  onClick={() => void requestScenes()}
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
    </div>
  )
}

export function SceneSelect() {
  const state = useV4Store((s) => s.session.state)
  const busy = useV4Store((s) => s.busy)
  const chooseScene = useV4Store((s) => s.chooseScene)
  const rerollScenes = useV4Store((s) => s.rerollScenes)
  const init = useV4Store((s) => s.init)
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] tracking-[0.3em] text-amber-300/70">CASE FILES</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-100">选择一份卷宗</h1>
          {state.lastText && <div className="mt-2 max-w-2xl text-sm leading-7 text-slate-400">{renderAiText(state.lastText)}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" disabled={busy} onClick={() => { void rerollScenes() }} className="rounded-lg border border-violet-300/60 bg-violet-500/20 px-3 py-1.5 text-xs font-medium text-violet-100 shadow-lg backdrop-blur-md transition hover:bg-violet-500/30 disabled:cursor-not-allowed disabled:opacity-40">换一批</button>
          <button type="button" onClick={init} className="rounded-lg border border-slate-400/50 bg-slate-900/85 px-3 py-1.5 text-xs font-medium text-slate-100 shadow-lg backdrop-blur-md transition hover:border-slate-200/70 hover:bg-slate-800">返回大厅</button>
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
            <span className="mt-5 inline-flex items-center gap-1 text-xs text-violet-300 transition group-hover:text-amber-200">翻开卷宗 <Icon name="arrow-right" size={12} /></span>
          </button>
        ))}
      </div>
    </div>
  )
}

export function DifficultySelect() {
  const session = useV4Store((s) => s.session)
  const busy = useV4Store((s) => s.busy)
  const stageLabel = useV4Store((s) => s.stageLabel)
  const chooseDifficulty = useV4Store((s) => s.chooseDifficulty)
  const [picked, setPicked] = useState<string | null>(null)
  const difficulty = [
    { id: '简单', desc: '线索更明显，风险带 ' + riskBandText('简单') + '；长案会取更高容错。' },
    { id: '标准', desc: '误导有深度，风险带 ' + riskBandText('标准') + '；需要认真核对证词与物证。' },
    { id: '困难', desc: '误导更难识破，风险带 ' + riskBandText('困难') + '；具体上限由案件长度决定。' },
  ]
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
        {busy ? (stageLabel || '正在生成案件真相…') : '进入案件'}
      </button>
    </div>
  )
}
