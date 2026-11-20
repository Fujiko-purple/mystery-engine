import { useState } from 'react'
import { useGameStore } from '../store'
import { useShellStore } from './shell-store'
import { riskBandText } from '../domain/blueprint'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { GenerationProgress, type GenerationStep } from './GenerationProgress'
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
  const session = useGameStore((s) => s.session)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const loadCase = useGameStore((s) => s.loadCase)
  const setView = useShellStore((s) => s.setView)
  const cases = session.store.listCases()
  const latest = cases[0] ?? null
  const latestBranch = latest ? session.store.listBranches(latest.caseInstanceId)[0] : null

  return (
    <div className="mx-auto w-full max-w-[700px] px-2 py-7">
      <p className="text-[10.5px] tracking-[0.2em] text-[var(--text-3)]">MYSTERY ENGINE</p>
      <h1 className="mt-2 text-[23px] font-semibold leading-snug text-[var(--text)]">推理游戏引擎</h1>
      <p className="mt-2 text-[13px] leading-7 text-[var(--text-2)]">
        AI 驱动的沉浸式文字推理。每个案件都有独立的真相、人物与证词；你只负责观察、追问、指认。
      </p>

      {latest && (
        <button
          type="button"
          onClick={() => { restoreLatest(); setView('game') }}
          className="mt-6 flex w-full items-center gap-3 rounded-lg border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_70%,transparent)] px-3.5 py-3 text-left transition hover:border-[var(--line-strong)]"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold text-[var(--text)]">{latest.caseName}</span>
            <span className="mt-1 block truncate text-[11.5px] text-[var(--text-3)]">
              上次停在 {latestBranch?.title || '未命名分支'} · {cases.length} 个案件
            </span>
          </span>
          <span className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[11.5px] font-semibold text-white">继续 →</span>
        </button>
      )}

      {cases.length > 0 && (
        <>
          <h2 className="mt-7 text-[10.5px] tracking-[0.1em] text-[var(--text-3)]">最近案件</h2>
          <div className="mt-1">
            {cases.slice(0, 4).map((item, index) => {
              const branches = session.store.listBranches(item.caseInstanceId)
              return (
                <button
                  key={item.caseInstanceId}
                  type="button"
                  onClick={() => { loadCase(item.caseInstanceId); setView('game') }}
                  className={cx(
                    'flex w-full items-center gap-3 py-2.5 text-left transition hover:bg-[var(--bg-hover)]',
                    index === 0 ? 'border-t border-[var(--line)]' : 'border-t border-[var(--line)]',
                    'border-b border-[var(--line)]',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-[var(--text)]">{item.caseName}</span>
                    <span className="mt-0.5 block truncate text-[11px] text-[var(--text-3)]">
                      {branches.length} 条分支 · {branches.some((b) => b.status !== 'active') ? '已有结局' : '进行中'}
                    </span>
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--text-3)]">→</span>
                </button>
              )
            })}
          </div>
        </>
      )}

      <h2 className="mt-7 text-[10.5px] tracking-[0.1em] text-[var(--text-3)]">从这里开始</h2>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          onClick={() => setView('newcase')}
          className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition hover:brightness-110"
        >
          新案件
        </button>
        <span className="text-[11px] text-[var(--text-3)]">或者直接在左侧选择一份卷宗</span>
      </div>
    </div>
  )
}

export function SceneSelect({ onProcess }: { onProcess?: () => void }) {
  const state = useGameStore((s) => s.session.state)
  const busy = useGameStore((s) => s.busy)
  const chooseScene = useGameStore((s) => s.chooseScene)
  const rerollScenes = useGameStore((s) => s.rerollScenes)
  const init = useGameStore((s) => s.init)
  const setView = useShellStore((s) => s.setView)
  if (busy) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-4">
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
    <div className="mx-auto w-full max-w-[700px] px-2 py-7">
      <p className="text-[10.5px] tracking-[0.2em] text-[var(--text-3)]">三份卷宗</p>
      <h1 className="mt-2 text-[23px] font-semibold leading-snug text-[var(--text)]">选择一份卷宗</h1>
      {state.lastText && <div className="mt-2 text-[13px] leading-7 text-[var(--text-2)]">{renderAiText(state.lastText)}</div>}
      <div className="mt-3 flex items-center gap-2">
        <button type="button" disabled={busy} onClick={() => { void rerollScenes() }} className="h-7 rounded-md border border-[var(--line-strong)] px-3 text-[11.5px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:opacity-40">换一批</button>
        <button type="button" onClick={() => { init(); setView('newcase') }} className="h-7 rounded-md border border-[var(--line)] px-3 text-[11.5px] text-[var(--text-3)] transition hover:text-[var(--text)]">返回</button>
        <span className="text-[11px] text-[var(--text-3)]">选中的那份才会进入真相构建，另外两份丢弃</span>
      </div>
      <div className="mt-5">
        {state.sceneOptions.map((option, index) => (
          <button
            key={option.caseName + index}
            type="button"
            disabled={busy}
            onClick={() => chooseScene(index)}
            className="block w-full border-t border-[var(--line)] px-2 py-3.5 text-left transition last:border-b hover:bg-[var(--bg-hover)] disabled:opacity-50"
          >
            <span className="flex flex-wrap items-baseline gap-2">
              <span className="text-[13.5px] font-semibold text-[var(--text)]">{option.caseName}</span>
              <span className="text-[11px] text-[var(--text-3)]">{option.genreHint || '未标注题材'}</span>
              <span className="text-[11px] text-[var(--text-3)]">· {option.sceneName}</span>
            </span>
            <span className="mt-1.5 block text-[12px] leading-6 text-[var(--text-2)]">{option.sceneDesc}</span>
            {option.playerHook && <span className="mt-1.5 block text-[11px] leading-5 text-[var(--warm)]">你将扮演：{option.playerHook}</span>}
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
  const customTitle = session.customPremise ? '自定义场景 · ' + session.customPremise.slice(0, 20) + '…' : null
  const caseLine = customTitle ?? ('《' + (session.selectedCaseName || '未命名案件') + '》' + (session.state.sceneName ? ' · ' + session.state.sceneName : ''))
  return (
    <div className="mx-auto w-full max-w-[700px] px-2 py-7">
      <p className="text-[10.5px] tracking-[0.2em] text-[var(--text-3)]">难度</p>
      <h1 className="mt-2 text-[23px] font-semibold leading-snug text-[var(--text)]">难度决定世界的容错</h1>
      <p className="mt-2 text-[12.5px] text-[var(--text-3)]">{caseLine}</p>
      <div className="mt-5">
        {difficulty.map((item, index) => (
          <button key={item.id} type="button" disabled={busy} onClick={() => setPicked(item.id)}
            className={cx('flex w-full items-start gap-3 px-2 py-3 text-left transition', index === 0 ? 'border-t border-[var(--line)]' : 'border-t border-[var(--line)]', 'border-b border-[var(--line)]', picked === item.id && 'bg-[var(--bg-hover)]')}>
            <span className={cx('mt-1 h-3.5 w-3.5 shrink-0 rounded-full border', picked === item.id ? 'border-[var(--accent)] bg-[var(--accent)]' : 'border-[var(--line-strong)]')} />
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-[var(--text)]">{item.id}</span>
              <span className="mt-0.5 block text-[11.5px] leading-5 text-[var(--text-3)]">{item.desc}</span>
            </span>
            {picked === item.id && <span className="text-[12px] text-[var(--accent)]">✓</span>}
          </button>
        ))}
      </div>
      <div className="mt-6 flex items-center gap-3">
        <button type="button" disabled={busy || !picked} onClick={() => picked && void chooseDifficulty(picked)}
          className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition disabled:opacity-40">
          进入案件
        </button>
        <span className="text-[11px] text-[var(--text-3)]">进入后先写开场，约 20–40 秒</span>
      </div>
    </div>
  )
}