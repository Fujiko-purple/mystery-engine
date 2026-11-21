import { useEffect, useMemo, useState } from 'react'
import { useGameStore } from '../../store'
import { useShellStore } from '../shell-store'
import { StartBriefingModal } from '../StartBriefingModal'
import { Icon, type IconName } from '../../../ui/Icon'
import { describeLlmStageRoute } from '../../../config'
import { PROMPT_IDS } from '../../prompts/ids'
import { loadActiveConstraintPackId } from '../../runtime/constraint-pack-settings'
import { SpinRing } from '../LoadingSpinner'
import { loadHistoryLimit } from '../../runtime/history-settings'
import { listFinishedCases } from '../../runtime/history'
import { ElapsedTime } from '../ElapsedTime'

/** 开局会调用模型的阶段（与核验面板一致）；只用来统计「有没有漏配模型」。 */
const STAGE_IDS = [
  'scene_generate', 'truth_generate', 'truth_review', 'truth_revise', 'opening',
  'turn', 'state_sync', 'reasoning', 'accuse', 'accusation_rebound', 'epilogue',
]

type StepState = 'pending' | 'running' | 'done' | 'failed'

/** 生成顺序的五个实际阶段（「必要时修正」按需出现）。 */
const STEP_STAGES = ['scene_generate', 'truth_generate', 'truth_review', 'truth_revise', 'opening'] as const

const STEPS: Array<{ icon: IconName; title: string; desc: string }> = [
  { icon: 'scan', title: '场景候选', desc: '按约束包采样三份互不重复的卷宗' },
  { icon: 'blueprint', title: '真相生成', desc: '模型提交完整蓝图（真相 / 人物 / 证据 / 判定）' },
  { icon: 'checklist', title: '独立审查', desc: '另一路按八条契约审一遍，零剧透、身份、可达性' },
  { icon: 'shield', title: '必要时修正', desc: '审查不过就带着意见重写，最多两次' },
  { icon: 'play', title: '写开场', desc: '蓝图锁定后生成第一幕，进入行动回合' },
]

/**
 * 新案件：两条路——随机抽三份卷宗 / 用自己写的一段场景开庭。
 * 自定义场景跳过 scene_generate，案件名、人物、手法由真相阶段设计（见设计稿 §7）。
 */
export function NewCaseView() {
  const requestScenes = useGameStore((s) => s.requestScenes)
  const startCustomCase = useGameStore((s) => s.startCustomCase)
  // 大厅阶段的任务状态（抽卷宗 / 建案）：切到别的案件再回来仍然可见
  const lobbyBusy = useGameStore((s) => s.lobbyBusy)
  const lobbyBusyStartedAt = useGameStore((s) => s.lobbyBusyStartedAt)
  const cancelCurrentRequest = useGameStore((s) => s.cancelCurrentRequest)
  const lobbyStage = useGameStore((s) => s.lobbyStage)
  const openProcess = useShellStore((s) => s.openProcess)
  const process = useGameStore((s) => s.process)
  const session = useGameStore((s) => s.session)
  const casesRevision = useGameStore((s) => s.casesRevision)
  const replayLastOperation = useGameStore((s) => s.replayLastOperation)
  const setView = useShellStore((s) => s.setView)
  const [premise, setPremise] = useState('')
  const [briefing, setBriefing] = useState<null | 'scene' | 'custom'>(null)
  // 哪一次生成是哪个按钮发起的：转圈画在对应按钮上，而不是拉一条横幅
  const [pendingMode, setPendingMode] = useState<null | 'scene' | 'custom'>(null)
  const trimmed = premise.trim()
  // 有内容就能开庭（太短也能用，只是模型会自己补；确认卡里会说明）
  const canCustom = trimmed.length > 0 && !lobbyBusy
  // 转圈画在「发起这次生成」的按钮上：抽卷宗 = 左按钮，自定义场景 = 右按钮
  const sceneRunning = lobbyBusy && (lobbyStage === 'scene_generate' || (lobbyStage === null && pendingMode === 'scene'))
  const customRunning = lobbyBusy && !sceneRunning
  /** 写了场景 = 走自定义路线：场景候选会被跳过。 */
  const customIntent = trimmed.length > 0

  useEffect(() => {
    if (!lobbyBusy) setPendingMode(null)
  }, [lobbyBusy])

  const checklist = useMemo(() => {
    let missingStages = 0
    try {
      for (const stage of STAGE_IDS) {
        if (describeLlmStageRoute(stage).source === 'none') missingStages += 1
      }
    } catch {
      missingStages = 0
    }
    return {
      packId: loadActiveConstraintPackId() || 'default',
      missingStages,
      stageCount: STAGE_IDS.length,
      promptCount: PROMPT_IDS.length,
    }
  }, [])

  /** 本局会带进提示词的历史案件数（历史避重只统计玩到结局的案件）。 */
  const history = useMemo(() => {
    void casesRevision
    try {
      const instances = session.store.listCases()
        .map((item) => session.store.getCase(item.caseInstanceId))
        .filter((item): item is NonNullable<typeof item> => !!item)
      return { finished: listFinishedCases(instances).length, limit: loadHistoryLimit() }
    } catch {
      return { finished: 0, limit: 0 }
    }
  }, [session, casesRevision])

  /** 每一步的实时状态：过程面板里同一阶段的最新条目说了算。 */
  function stepState(stage: string): StepState {
    const entries = process.filter((entry) => entry.stage === stage)
    const last = entries[entries.length - 1]
    if (!last) return 'pending'
    if (last.status === 'running') return 'running'
    if (last.status === 'failed') return 'failed'
    return 'done'
  }

  /** 失败步骤的错误信息，用于 hover 提示。 */
  function stepError(stage: string): string | undefined {
    const entries = process.filter((entry) => entry.stage === stage && entry.status === 'failed')
    return entries[entries.length - 1]?.error
  }

  const activeStep = STEPS.findIndex((_, index) => stepState(STEP_STAGES[index]) === 'running')


  return (
    <div className="mx-auto w-full max-w-[880px] px-2 py-8">
      <p className="text-[10px] tracking-[0.24em] text-[var(--text-3)]">新案件</p>
      <h1 className="mt-1 text-[24px] font-semibold leading-snug text-[var(--text)]">你想玩什么样的案子？</h1>
      <p className="mt-2 max-w-[64ch] text-[13px] leading-7 text-[var(--text-2)]">
        留空就让程序随机抽三份卷宗；写一段场景，就直接用这段开庭——跳过候选，案件名、人物、手法全部由真相阶段设计。
      </p>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
        {/* 左：写场景 / 直接开庭 */}
        <section className="self-start rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_55%,transparent)] p-4">
          <div className="flex items-center justify-between">
            <h2 className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)]"><Icon name="pencil" size={13} className="text-[var(--text-3)]" />写一段场景（可留空）</h2>
            <span className="text-[10.5px] tabular-nums text-[var(--text-3)]">{trimmed.length} 字{trimmed.length > 0 && trimmed.length < 10 ? ' · 至少 10 字' : ''}</span>
          </div>
          <textarea
            value={premise}
            onChange={(event) => setPremise(event.target.value)}
            disabled={lobbyBusy}
            placeholder="例如：深秋夜里的老式机关档案室，铁皮文件柜一路排到墙尾，台灯只照亮桌角一小圈；有人说昨夜听见柜子自己滑开，也有人说只是楼下的暖气声。"
            className="mt-2.5 min-h-[128px] w-full resize-y rounded-lg border border-[var(--line-strong)] bg-[color-mix(in_srgb,var(--bg-hover)_70%,transparent)] px-3 py-2.5 text-[13px] leading-7 text-[var(--text)] outline-none placeholder:text-[var(--text-3)] focus:border-[var(--accent)] disabled:opacity-60"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[
              { label: '深秋的机关档案室', text: '深秋夜里的老式机关档案室，铁皮文件柜一路排到墙尾，值班员说昨夜听见柜子自己滑开，也有人说只是楼下的暖气声。' },
              { label: '跨省夜班房车', text: '跨省夜班房车上，深夜的服务区只剩你和三名同事，有人发现储物柜里那只黑色袋子不见了，而车门一直没开过。' },
              { label: '老印刷铺的雨夜', text: '老印刷铺的雨夜，机器早停了，油墨味还很重；老板说账本最后一页被人撕掉了，可店门整晚只开过一次。' },
            ].map((item) => (
              <button key={item.label} type="button" disabled={lobbyBusy} onClick={() => setPremise(item.text)} className="rounded-full border border-[var(--line)] px-2.5 py-1 text-[11.5px] text-[var(--text-2)] transition hover:border-[var(--line-strong)] hover:text-[var(--text)] disabled:opacity-40">
                {item.label}
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={lobbyBusy}
              onClick={() => setBriefing('scene')}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 text-[12.5px] font-semibold text-white transition hover:brightness-110 disabled:opacity-70"
            >
              {sceneRunning
                ? <><SpinRing size={13} thickness={2} color="rgba(255,255,255,0.9)" />正在生成…</>
                : <><Icon name="sparkles" size={14} />随机抽三份</>}
            </button>
            <button
              type="button"
              disabled={!canCustom && !customRunning}
              onClick={() => setBriefing('custom')}
              title={canCustom ? '用这段场景直接进入真相阶段' : '先写一段场景（或点上面的示例）'}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--line-strong)] px-3.5 text-[12.5px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {customRunning
                ? <><SpinRing size={13} thickness={2} color="rgb(196 181 253)" />正在生成…</>
                : <><Icon name="play" size={13} />用这段场景开庭</>}
            </button>
            <button type="button" onClick={() => setView('lobby')} className="ml-auto text-[11.5px] text-[var(--text-3)] underline-offset-2 hover:text-[var(--text)] hover:underline">
              返回大厅
            </button>
          </div>
          <p className="mt-2.5 text-[11px] leading-5 text-[var(--text-3)]">
            两个入口都会先打开「开局核验」确认一次，再开始生成；用了自己写的场景，就会跳过「场景候选」直接进真相阶段。
          </p>
        </section>

        {/* 右：生成进度 + 核验入口 */}
        <aside className="space-y-3">
          <section className="rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_45%,transparent)] p-3.5">
            <div className="flex items-center gap-2">
              <h2 className="text-[11px] tracking-[0.08em] text-[var(--text-3)]">{lobbyBusy ? '生成进度' : '生成顺序'}</h2>
              {lobbyBusy && lobbyBusyStartedAt ? <ElapsedTime startedAt={lobbyBusyStartedAt} className="text-[10px] text-[var(--text-3)]" /> : null}
              <span className="flex-1" />
              {lobbyBusy ? (
                <>
                  <button type="button" onClick={openProcess} className="rounded border border-[var(--line-strong)] px-1.5 py-0.5 text-[10px] text-[var(--text-2)] transition hover:text-[var(--text)]">查看过程</button>
                  <button type="button" onClick={cancelCurrentRequest} className="rounded border border-amber-400/40 px-1.5 py-0.5 text-[10px] text-amber-200 transition hover:bg-amber-400/10">中断</button>
                </>
              ) : (
                <button type="button" onClick={openProcess} className="rounded border border-[var(--line)] px-1.5 py-0.5 text-[10px] text-[var(--text-3)] transition hover:text-[var(--text)]">过程</button>
              )}
            </div>
            <ol className="mt-2.5 space-y-2.5">
              {STEPS.map((step, index) => {
                const skipped = index === 0 && customIntent && stepState(STEP_STAGES[index]) === 'pending'
                const state = stepState(STEP_STAGES[index])
                const optional = STEP_STAGES[index] === 'truth_revise'
                const failed = state === 'failed'
                const dimmed = state === 'pending' && (optional || skipped || (activeStep >= 0 && index > activeStep)) && !lobbyBusy
                const row = (
                  <>
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                      {state === 'running'
                        ? <SpinRing size={14} thickness={2} color="rgb(167 139 250)" />
                        : state === 'done'
                          ? <Icon name="check" size={13} className="text-[var(--accent)]" />
                          : failed
                            ? <Icon name="alert" size={13} className="text-red-300" />
                            : skipped
                              ? <Icon name="x" size={12} className="text-[var(--text-3)]" />
                              : <span className={'flex h-5 w-5 items-center justify-center rounded-full border border-[var(--line-strong)] text-[9.5px] tabular-nums text-[var(--text-3)]' + (dimmed || optional ? ' opacity-60' : '')}>{index + 1}</span>}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text)]">
                        <Icon name={step.icon} size={12} className="text-[var(--text-3)]" />
                        {step.title}
                        {optional && <span className="rounded border border-[var(--line)] px-1 text-[9px] text-[var(--text-3)]">按需</span>}
                        {skipped && <span className="rounded border border-[var(--line)] px-1 text-[9px] text-[var(--text-3)]">自定义场景已跳过</span>}
                        {failed && <span className="rounded border border-red-400/40 px-1 text-[9px] text-red-300">点击重试</span>}
                      </span>
                      <span className="mt-0.5 block text-[10.5px] leading-4 text-[var(--text-3)]">{failed ? (stepError(STEP_STAGES[index]) ?? step.desc) : step.desc}</span>
                    </span>
                  </>
                )
                return (
                  <li key={step.title}>
                    {failed ? (
                      <button
                        type="button"
                        disabled={lobbyBusy}
                        title={'重新生成这一步：把同一份提示词再发一次给 AI'}
                        onClick={() => { void replayLastOperation('retry') }}
                        className="flex w-full gap-2.5 rounded-md px-1 py-1 text-left transition hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {row}
                      </button>
                    ) : (
                      <div className="flex gap-2.5 px-1 py-1">{row}</div>
                    )}
                  </li>
                )
              })}
            </ol>
          </section>

          <section className="rounded-2xl border border-[var(--line)] bg-[color-mix(in_srgb,var(--bg-hover)_45%,transparent)] p-3.5">
            <h2 className="text-[11px] tracking-[0.08em] text-[var(--text-3)]">开局核验</h2>
            <dl className="mt-2 space-y-1.5 text-[11.5px]">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">约束包</dt>
                <dd className="min-w-0 truncate text-[var(--text-2)]">{checklist.packId === 'default' ? '默认场景约束包' : checklist.packId}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">模型路由</dt>
                <dd className={checklist.missingStages > 0 ? 'text-amber-200/80' : 'text-[var(--text-2)]'}>
                  {checklist.missingStages > 0 ? checklist.missingStages + ' / ' + checklist.stageCount + ' 个阶段未配置' : checklist.stageCount + ' 个阶段就绪'}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-[var(--text-3)]">提示词</dt>
                <dd className="text-[var(--text-2)]">{checklist.promptCount} 份</dd>
              </div>
              <div
                className="flex items-baseline justify-between gap-2"
                title={history.limit > 0 ? '历史避重范围：最多读取最近 ' + history.limit + ' 个已破案件（设置里可改）' : '历史避重范围：全部已破案件（设置里可改）'}
              >
                <dt className="text-[var(--text-3)]">历史避重</dt>
                <dd className="min-w-0 truncate text-[var(--text-2)]">
                  {history.finished > 0
                    ? (history.limit > 0 && history.limit < history.finished ? Math.min(history.limit, history.finished) : history.finished) + ' 个已破案件进提示词'
                    : '暂无已破案件'}
                </dd>
              </div>
            </dl>
            <button
              type="button"
              disabled={lobbyBusy}
              onClick={() => setBriefing('scene')}
              className="mt-2.5 inline-flex w-full items-center justify-center gap-1 rounded-md border border-[var(--line-strong)] py-1.5 text-[11px] text-[var(--text-2)] transition hover:text-[var(--text)] disabled:opacity-40"
            >
              查看核验面板<Icon name="chevron" size={11} className="opacity-60" />
            </button>
          </section>
        </aside>
      </div>

      <StartBriefingModal
        open={briefing !== null}
        confirmLabel={briefing === 'custom' ? '确认，用这段场景开庭' : '确认，抽取三份卷宗'}
        note={briefing === 'custom'
          ? '只读核验，不发请求；确认后直接用这段场景进入真相阶段（跳过场景候选）。'
          : '只读核验，不发请求；确认后开始抽取三份卷宗。'}
        onClose={() => setBriefing(null)}
        onConfirm={() => {
          const mode = briefing
          setBriefing(null)
          if (mode === 'custom') {
            setPendingMode('custom')
            startCustomCase(premise)
          } else if (mode === 'scene') {
            setPendingMode('scene')
            void requestScenes()
          }
        }}
      />
    </div>
  )
}