import { useMemo, useState } from 'react'
import { useGameStore } from '../store'
import { useShellStore } from './shell-store'
import { riskBandText } from '../domain/blueprint'
import { Icon } from '../../ui/Icon'
import { BrandMark } from './shell/BrandMark'
import { branchRows, caseTypeLabel } from './case-meta'
import { listFinishedCases } from '../runtime/history'
import { cx } from '../../ui/cx'
import { renderAiText } from '../../ui/renderText'
import { GenerationProgress, type GenerationStep } from './GenerationProgress'
import { PrepFailureCard } from './PrepFailureCard'
import { ProcessLink } from './ProcessLink'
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
  const casesRevision = useGameStore((s) => s.casesRevision)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const loadCase = useGameStore((s) => s.loadCase)
  const setView = useShellStore((s) => s.setView)
  const openSettings = useShellStore((s) => s.openSettings)

  const data = useMemo(() => {
    void casesRevision
    try {
      const cases = session.store.listCases()
      const instances = cases
        .map((item) => session.store.getCase(item.caseInstanceId))
        .filter((item): item is NonNullable<typeof item> => !!item)
      const finished = listFinishedCases(instances)
      const rows = cases.map((item) => {
        const branches = branchRows(session.store, item.caseInstanceId)
        const lastTurn = branches.reduce((max, branch) => Math.max(max, branch.turn), 0)
        const ended = branches.filter((branch) => branch.status !== 'active').length
        return { item, branches, lastTurn, ended }
      })
      return {
        cases,
        rows,
        totalCases: cases.length,
        totalBranches: rows.reduce((sum, row) => sum + row.branches.length, 0),
        finished: finished.length,
        playing: cases.length - finished.length,
        latest: rows[0] ?? null,
      }
    } catch {
      return { cases: [], rows: [], totalCases: 0, totalBranches: 0, finished: 0, playing: 0, latest: null }
    }
  }, [session, casesRevision])

  return (
    <div className="mx-auto w-full max-w-[780px] px-2 py-8">
      <div className="flex items-start gap-3.5">
        <BrandMark size={48} rounded={12} ring />
        <div className="min-w-0">
          <p className="text-[10px] tracking-[0.24em] text-[var(--text-3)]">MYSTERY ENGINE</p>
          <h1 className="mt-1 text-[24px] font-semibold leading-snug text-[var(--text)]">推理游戏引擎</h1>
        </div>
      </div>
      <p className="mt-3 max-w-[62ch] text-[13px] leading-7 text-[var(--text-2)]">
        每份卷宗都有自己的真相、人物与证词。你只负责观察、追问、指认——AI 负责叙事，程序负责事实。
      </p>

      <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: '案件', value: data.totalCases },
          { label: '分支', value: data.totalBranches },
          { label: '进行中', value: data.playing },
          { label: '已破案', value: data.finished },
        ].map((stat) => (
          <div key={stat.label} className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_60%,transparent)] px-3 py-2.5">
            <div className="text-[18px] font-semibold leading-none tabular-nums text-[var(--text)]">{stat.value}</div>
            <div className="mt-1.5 text-[10.5px] tracking-[0.08em] text-[var(--text-3)]">{stat.label}</div>
          </div>
        ))}
      </div>

      {data.latest && (
        <button
          type="button"
          onClick={() => { restoreLatest(); setView('game') }}
          className="group mt-4 flex w-full items-center gap-3 rounded-xl border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--bg-hover)_75%,transparent)] px-4 py-3.5 text-left transition hover:border-[var(--accent)]/60"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)]/12 text-[var(--accent)]"><Icon name="book" size={16} /></span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate text-[14.5px] font-semibold text-[var(--text)]">{data.latest.item.caseName}</span>
              <span className="shrink-0 rounded-full border border-[var(--line)] px-1.5 py-[1px] text-[9.5px] text-[var(--text-3)]">{caseTypeLabel(data.latest.item.caseType)}</span>
            </span>
            <span className="mt-1 block truncate text-[11.5px] text-[var(--text-3)]">
              上次停在第 {Math.max(1, data.latest.lastTurn)} 回合 · {data.latest.branches.length} 条分支 · {data.latest.ended > 0 ? '已有结局' : '进行中'}
            </span>
          </span>
          <span className="shrink-0 rounded-md bg-[var(--accent)] px-3 py-1.5 text-[11.5px] font-semibold text-white transition group-hover:brightness-110">继续 →</span>
        </button>
      )}

      {data.rows.length > 1 && (
        <>
          <h2 className="mt-7 text-[10.5px] tracking-[0.1em] text-[var(--text-3)]">全部案件</h2>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {data.rows.slice(0, 4).map((row) => (
              <button
                key={row.item.caseInstanceId}
                type="button"
                onClick={() => { loadCase(row.item.caseInstanceId); setView('game') }}
                className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_55%,transparent)] px-3.5 py-3 text-left transition hover:border-[var(--line-strong)] hover:bg-[var(--bg-hover)]"
              >
                <span className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-medium text-[var(--text)]">{row.item.caseName}</span>
                  <span className="shrink-0 rounded-full border border-[var(--line)] px-1.5 py-[1px] text-[9.5px] text-[var(--text-3)]">{caseTypeLabel(row.item.caseType)}</span>
                </span>
                <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-3)]">
                  <span>{row.branches.length} 条分支</span>
                  <span className="text-[var(--text-3)]/50">·</span>
                  <span>第 {row.lastTurn} 回合</span>
                  <span className="text-[var(--text-3)]/50">·</span>
                  <span className={row.ended > 0 ? 'text-amber-200/70' : ''}>{row.ended > 0 ? row.ended + ' 个结局' : '进行中'}</span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      <h2 className="mt-7 text-[10.5px] tracking-[0.1em] text-[var(--text-3)]">从这里开始</h2>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        {[
          { icon: 'sparkles' as const, title: '随机抽三份卷宗', desc: '按约束包采样，三选一', onClick: () => setView('newcase') },
          { icon: 'pencil' as const, title: '写一段场景', desc: '自己设定开头，直接开庭', onClick: () => setView('newcase') },
          { icon: 'scan' as const, title: '操作手册', desc: '玩法、界面、常见问题', onClick: () => openSettings('guide') },
        ].map((tile) => (
          <button
            key={tile.title}
            type="button"
            onClick={tile.onClick}
            className="rounded-xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_55%,transparent)] px-3.5 py-3 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--bg-hover)]"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--bg-active)] text-[var(--text-2)]"><Icon name={tile.icon} size={14} /></span>
            <span className="mt-2 block text-[12.5px] font-medium text-[var(--text)]">{tile.title}</span>
            <span className="mt-0.5 block text-[11px] text-[var(--text-3)]">{tile.desc}</span>
          </button>
        ))}
      </div>

      <p className="mt-6 text-[11px] leading-5 text-[var(--text-3)]">也可以直接点左侧的案件文件夹，从某条分支继续。</p>
    </div>
  )
}

export function SceneSelect() {
  const state = useGameStore((s) => s.session.state)
  // 开局任务还在跑（换一批 / 建案）也算忙：不能露出可点的旧候选，否则选完会被旧任务的结果覆盖
  const busy = useGameStore((s) => s.busy || (s.lobbyBusy && s.session.caseInstanceId === null))
  const chooseScene = useGameStore((s) => s.chooseScene)
  const rerollScenes = useGameStore((s) => s.rerollScenes)
  const init = useGameStore((s) => s.init)
  const setView = useShellStore((s) => s.setView)
  const clearPrepDraft = useGameStore((s) => s.clearPrepDraft)
  if (busy) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center px-4">
        <GenerationProgress
          title="正在重新抽取三份卷宗"
          subtitle="上一批候选已收起；新候选会整体替换，不保留半成品。"
          steps={SCENE_STEPS}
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
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => { void rerollScenes() }} className="h-7 rounded-md border border-[var(--line-strong)] px-3 text-[11.5px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:opacity-40">换一批</button>
        <button type="button" onClick={() => { clearPrepDraft(); init(); setView('newcase') }} className="h-7 rounded-md border border-[var(--line)] px-3 text-[11.5px] text-[var(--text-3)] transition hover:text-[var(--text)]">返回（放弃这次候选）</button>
        <span className="text-[11px] text-[var(--text-3)]">选中的那份才会进入真相构建，另外两份丢弃</span>
        <ProcessLink tone="strong" className="ml-auto self-center" title="看看这三份卷宗是怎么来的：本轮约束包、发送给模型的输入、模型回复" />
      </div>
      <PrepFailureCard />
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

export function DifficultySelect() {
  const session = useGameStore((s) => s.session)
  // 建案还在跑也算忙：不能露出可点的「进入案件」，否则会再生成一份真相、再建一个案件
  const busy = useGameStore((s) => s.busy || (s.lobbyBusy && s.session.caseInstanceId === null))
  const chooseDifficulty = useGameStore((s) => s.chooseDifficulty)
  const backToScenes = useGameStore((s) => s.backToScenes)
  const backToNewCase = useGameStore((s) => s.backToNewCase)
  const writeOpening = useGameStore((s) => s.writeOpening)
  const lastOperation = useGameStore((s) => s.lastOperation)
  const setView = useShellStore((s) => s.setView)
  const [picked, setPicked] = useState<string | null>(null)
  // 只重跑开场的两种入口：重写开场（新分支）/ 补写开场（真相已锁定、开场缺失）
  const openingRunLabel = lastOperation?.label === '重写开场' || lastOperation?.label === '补写开场' ? lastOperation.label : null
  const difficulty = [
    { id: '简单', desc: '线索更明显，风险带 ' + riskBandText('简单') + '；长案会取更高容错。' },
    { id: '标准', desc: '误导有深度，风险带 ' + riskBandText('标准') + '；需要认真核对证词与物证。' },
    { id: '困难', desc: '误导更难识破，风险带 ' + riskBandText('困难') + '；具体上限由案件长度决定。' },
  ]
  if (busy) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center px-4">
        <GenerationProgress
          title={openingRunLabel ? '正在' + openingRunLabel : '正在构建《' + (session.selectedCaseName ?? '未命名案件') + '》'}
          subtitle={openingRunLabel === '重写开场' ? '从开场前快照新建分支，原分支完整保留。' : openingRunLabel ? '真相已锁定，只重跑第一幕，不会重新生成案件。' : '真相生成、独立审查、必要时修正，最后才写开场。'}
          steps={openingRunLabel ? OPENING_STEPS : CASE_STEPS}
          footer={openingRunLabel ? '过程会作为新一轮追加在过程面板末尾；失败重试也只重跑开场，不再新建分支。' : '阶段按实际调用顺序实时出现；审查未通过会先记录失败/意见，再进入修正，不会直接跳到写开场。'}
        />
      </div>
    )
  }
  // 建案后中断（真相已锁定、开场没写成功）再读回来：只补写开场，不重新生成真相
  const lockedWithoutOpening = !!session.caseInstanceId && !!session.blueprint && session.transcript.length === 0
  if (lockedWithoutOpening) {
    const lockedName = session.blueprint?.caseName ?? session.selectedCaseName ?? '这份卷宗'
    return (
      <div className="mx-auto w-full max-w-[700px] px-2 py-7">
        <p className="text-[10.5px] tracking-[0.2em] text-[var(--text-3)]">继续这局</p>
        <h1 className="mt-2 text-[23px] font-semibold leading-snug text-[var(--text)]">《{lockedName}》的真相已经锁定，只差开场</h1>
        <p className="mt-2 max-w-[58ch] text-[12.5px] leading-6 text-[var(--text-3)]">
          上次写开场时中断了。这里只补写第一幕：不会重新生成真相，也不会新建案件或分支；补写完直接进行动回合。
        </p>
        <PrepFailureCard />
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => { void writeOpening() }}
            className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition disabled:opacity-40"
          >
            补写开场
          </button>
          <span className="text-[11px] text-[var(--text-3)]">约 20–40 秒</span>
          <ProcessLink tone="strong" className="ml-auto self-center" title="查看这次补写开场的调用" />
        </div>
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
      <PrepFailureCard />
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {session.state.sceneOptions.length > 0 ? (
          <button
            type="button"
            disabled={busy}
            onClick={backToScenes}
            title="回到刚才那三份卷宗重新挑一份——不会重新调用模型，候选和导语都还在"
            className="h-8 rounded-md border border-[var(--line)] px-3 text-[12px] text-[var(--text-3)] transition hover:text-[var(--text)] disabled:opacity-40"
          >
            ← 返回三份卷宗
          </button>
        ) : session.customPremise ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => { backToNewCase(); setView('newcase') }}
            title="带着刚才那段场景回到新案件页，改完再开庭（原文已经填回输入框）"
            className="h-8 rounded-md border border-[var(--line)] px-3 text-[12px] text-[var(--text-3)] transition hover:text-[var(--text)] disabled:opacity-40"
          >
            ← 重写场景
          </button>
        ) : null}
        <button type="button" disabled={busy || !picked} onClick={() => picked && void chooseDifficulty(picked)}
          className="h-8 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition disabled:opacity-40">
          进入案件
        </button>
        <span className="text-[11px] text-[var(--text-3)]">进入后先写开场，约 20–40 秒</span>
        <ProcessLink tone="strong" className="ml-auto self-center" title="查看场景候选那次调用的输入与回复" />
      </div>
    </div>
  )
}