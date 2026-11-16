import { useState } from 'react'
import { useV4Store } from '../store'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'

export function V4Lobby() {
  const busy = useV4Store((s) => s.busy)
  const session = useV4Store((s) => s.session)
  const requestScenes = useV4Store((s) => s.requestScenes)
  const restoreLatest = useV4Store((s) => s.restoreLatest)
  const hasSaved = session.store.listCases().length > 0

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-3xl flex-col items-center justify-center text-center">
      <div className="mb-8 inline-flex h-16 w-16 items-center justify-center rounded-2xl border border-amber-400/30 bg-amber-400/10 text-amber-300">
        <Icon name="search" size={30} />
      </div>
      <h1 className="text-3xl font-bold tracking-wide text-slate-100 sm:text-4xl">雾隐档案</h1>
      <p className="mt-3 max-w-xl text-sm leading-7 text-slate-400">
        没有行动点，也没有倒计时。你可以自由地追问、试探、走动和犯错；
        真正会留下代价的，是你在这个世界里的行为。
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <button type="button" disabled={busy} onClick={() => void requestScenes()}
          className="rounded-xl bg-violet-600 px-7 py-3 text-sm font-semibold text-white shadow-lg shadow-violet-950/30 transition hover:bg-violet-500 disabled:opacity-50">
          {busy ? '正在生成卷宗…' : '开始新的调查'}
        </button>
        {hasSaved && (
          <button type="button" disabled={busy} onClick={() => { restoreLatest() }}
            className="rounded-xl border border-slate-700 px-6 py-3 text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 disabled:opacity-50">
            继续上次
          </button>
        )}
      </div>
      <p className="mt-6 text-[11px] text-slate-600">进度保存在本机；可在「档案」里导出或导入。</p>
    </div>
  )
}

export function V4SceneSelect() {
  const state = useV4Store((s) => s.session.state)
  const busy = useV4Store((s) => s.busy)
  const chooseScene = useV4Store((s) => s.chooseScene)
  const init = useV4Store((s) => s.init)
  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] tracking-[0.3em] text-amber-300/70">CASE FILES</p>
          <h1 className="mt-2 text-2xl font-bold text-slate-100">选择一份卷宗</h1>
          {state.lastText && <div className="mt-2 max-w-2xl text-sm leading-7 text-slate-400">{renderAiText(state.lastText)}</div>}
        </div>
        <button type="button" onClick={init} className="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200">返回大厅</button>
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

export function V4DifficultySelect() {
  const session = useV4Store((s) => s.session)
  const busy = useV4Store((s) => s.busy)
  const stageLabel = useV4Store((s) => s.stageLabel)
  const chooseDifficulty = useV4Store((s) => s.chooseDifficulty)
  const [picked, setPicked] = useState<string | null>(null)
  const difficulty = [
    { id: '简单', desc: '线索更明显，警戒上限 4；适合第一次进入这个案件。' },
    { id: '标准', desc: '误导有深度，警戒上限 3；需要认真核对证词与物证。' },
    { id: '困难', desc: '误导更难识破，警戒上限 2；一个鲁莽举动就可能让关系崩盘。' },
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
