import { memo, Suspense, useCallback, useEffect, useState } from 'react'
import { Background } from './Background'
import { useShellStore } from './shell-store'
import { useGameStore } from '../store'
import { initializeJournalStore } from '../runtime/journal-store'
import { initializeCaseStore, repairLegacyBranchAncestry } from '../runtime/case-store-idb'
import { loadPromptContentFiles } from '../runtime/prompt-content'
import { Lobby, SceneSelect, DifficultySelect } from './Screens'
import { Game } from './Game'
import { ErrorBanner } from './ErrorBanner'
import { AppShell } from './shell/AppShell'
import { Sidebar } from './shell/Sidebar'
import { NewCaseView } from './views/NewCaseView'
import { StatusLine } from './shell/StatusLine'
import { cx } from '../../ui/cx'
import { loadArchiveModal, loadModals, loadProcessPanel, loadStoryReview } from './lazy-ui'
import { lazyWithRetry } from './lazy-boundary'

// 分包加载失败时只坏这一个弹层（右下角给「重试 / 刷新页面」），不再整页白屏；见 lazy-boundary.tsx
const ArchiveModal = lazyWithRetry(() => loadArchiveModal().then((module) => ({ default: module.ArchiveModal })), '档案')
const ProcessPanel = lazyWithRetry(() => loadProcessPanel().then((module) => ({ default: module.ProcessPanel })), '过程')
const VerdictModal = lazyWithRetry(() => loadModals().then((module) => ({ default: module.VerdictModal })), '终局主张')
const ReasoningModal = lazyWithRetry(() => loadModals().then((module) => ({ default: module.ReasoningModal })), '推理')
const TimelineModal = lazyWithRetry(() => loadModals().then((module) => ({ default: module.TimelineModal })), '时间线')
const EndingModal = lazyWithRetry(() => loadModals().then((module) => ({ default: module.EndingModal })), '结局')
const RunLogModal = lazyWithRetry(() => loadModals().then((module) => ({ default: module.RunLogModal })), '复盘')
const StoryReviewModal = lazyWithRetry(() => loadStoryReview().then((module) => ({ default: module.StoryReviewModal })), '案件回顾')

// 弹层开关只改 App 的局部状态；Memo 掉游戏主体，避免长 transcript 跟着整页重渲染。
const MemoGame = memo(Game)

export function App() {
  const phase = useGameStore((s) => s.session.state.phase)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const loadWallpapers = useShellStore((s) => s.loadWallpapers)
  const shellView = useShellStore((s) => s.view)
  const setShellView = useShellStore((s) => s.setView)
  const reviewRequest = useShellStore((s) => s.reviewRequest)
  const processOpen = useShellStore((s) => s.processOpen)
  const closeProcess = useShellStore((s) => s.closeProcess)
  const consumeReview = useShellStore((s) => s.consumeReview)
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const [verdictOpen, setVerdictOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  // 从档案进入时间线时，提供一个回到档案的出口；从行动栏进入则没有。
  const [timelineFromArchive, setTimelineFromArchive] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [endingOpen, setEndingOpen] = useState(false)

  const [review, setReview] = useState<{ caseId: string; branchId: string; from: 'archive' | 'ending' } | null>(null)
  const [ready, setReady] = useState(false)
  const [initError, setInitError] = useState<string | null>(null)

  const openArchive = useCallback(() => setArchiveOpen(true), [])
  const closeArchive = useCallback(() => setArchiveOpen(false), [])
  const openReasoning = useCallback(() => setReasoningOpen(true), [])
  const closeReasoning = useCallback(() => setReasoningOpen(false), [])
  const openVerdict = useCallback(() => setVerdictOpen(true), [])
  const closeVerdict = useCallback(() => setVerdictOpen(false), [])
  const openTimeline = useCallback(() => { setTimelineFromArchive(false); setTimelineOpen(true) }, [])
  const openTimelineFromArchive = useCallback(() => { setTimelineFromArchive(true); setTimelineOpen(true) }, [])
  const closeTimeline = useCallback(() => setTimelineOpen(false), [])
  const openLog = useCallback(() => setLogOpen(true), [])
  const closeLog = useCallback(() => setLogOpen(false), [])
  const openEnding = useCallback(() => setEndingOpen(true), [])
  const openReview = useCallback((caseId: string, branchId: string, from: 'archive' | 'ending' = 'archive') => setReview({ caseId, branchId, from }), [])
  const closeReview = useCallback(() => setReview(null), [])
  const closeEnding = useCallback(() => setEndingOpen(false), [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        // 先 hydrate IndexedDB journal，再 restoreLatest；controller 的 loadGameJournal 是同步 cache。
        await initializeJournalStore()
        await initializeCaseStore()
        // 旧数据修复：早期分支只存了分叉点一个快照，补齐后时间线与「重新生成」才正常。
        repairLegacyBranchAncestry()
        await loadPromptContentFiles()
        if (cancelled) return
        restoreLatest()
        void loadWallpapers()
        setReady(true)
      } catch (error) {
        // 以前这里没有 catch：任何一步抛错都会永远停在「正在打开档案…」
        console.error('[app] 启动失败：', error)
        if (!cancelled) setInitError(error instanceof Error ? error.message : String(error))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [restoreLatest, loadWallpapers])

  useEffect(() => {
    if (phase === 'playing' || phase === 'ended') setShellView('game')
  }, [phase, setShellView])

  // 设置 → 总档案里点「查看回顾」：关掉设置，打开阅读器。
  useEffect(() => {
    if (!reviewRequest) return
    setReview({ caseId: reviewRequest.caseId, branchId: reviewRequest.branchId, from: 'archive' })
    consumeReview()
  }, [reviewRequest, consumeReview])

  useEffect(() => {
    // 结局出现时关掉终局裁决卡：结束后不能再发起或重复确认裁决。
    if (phase === 'ended') {
      setVerdictOpen(false)
      setReasoningOpen(false)
    }
    if (phase === 'lobby' || phase === 'scene-select' || phase === 'difficulty-select') setEndingOpen(false)
  }, [phase])

  // 只有「这一局刚打到结局」才自动弹结算；从档案/侧栏打开已结束的案件不弹。
  const justEnded = useGameStore((s) => s.justEnded)
  const consumeJustEnded = useGameStore((s) => s.consumeJustEnded)
  const currentBranchId = useGameStore((s) => s.session.branchId)
  // 推理 / 终局主张弹层常驻挂载，草稿在组件 state 里：按「案件:分支」换 key，写了一半的主张、勾选的证据不会带到别处
  const draftScope = useGameStore((s) => (s.session.caseInstanceId ?? '') + ':' + (s.session.branchId ?? ''))
  useEffect(() => {
    if (!justEnded || phase !== 'ended') return
    if (justEnded.branchId && currentBranchId && justEnded.branchId !== currentBranchId) return
    setEndingOpen(true)
    consumeJustEnded()
  }, [justEnded, phase, currentBranchId, consumeJustEnded])

  const inGame = phase === 'playing' || phase === 'ended'
  if (initError) {
    return (
      <Background shell>
        <div className="flex h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center text-sm text-[var(--text-2)]">
          <p className="text-[var(--text)]">档案没能打开。</p>
          <p className="max-w-[520px] break-words text-[12px] text-[var(--text-3)]">{initError}</p>
          <p className="max-w-[520px] text-[12px] text-[var(--text-3)]">存档文件没有被改动。可以先刷新重试；如果一直这样，请把这段原因和 saves/cases 目录一起保留下来排查。</p>
          <button type="button" onClick={() => window.location.reload()} className="rounded-lg border border-[var(--line-strong)] px-3 py-1.5 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]">刷新重试</button>
        </div>
      </Background>
    )
  }
  if (!ready) {
    return (
      <Background shell>
        <div className="flex h-[100dvh] items-center justify-center text-sm text-[var(--text-3)]">正在打开档案…</div>
      </Background>
    )
  }
  return (
    <Background shell>
      <AppShell sidebar={<Sidebar />} floatingExpand={!inGame}>
        {inGame && <StatusLine onArchive={openArchive} />}
        <div className={cx('min-h-0 flex-1', inGame ? 'flex flex-col px-3 pb-3 pt-3' : 'overflow-y-auto px-6 py-8')}>
          {phase === 'lobby' && shellView === 'newcase' && <NewCaseView />}
          {phase === 'lobby' && shellView !== 'newcase' && <Lobby />}
          {phase === 'scene-select' && <SceneSelect />}
          {phase === 'difficulty-select' && <DifficultySelect />}
          {inGame && <MemoGame onReasoning={openReasoning} onVerdict={openVerdict} onTimeline={openTimeline} onEnding={openEnding} onLog={openLog} />}
        </div>
      </AppShell>
      <ErrorBanner />
      {/* 常驻挂载、只在 open=true 时渲染内容；避免第一次点击才走 lazy 挂载造成 300ms 级首帧延迟。 */}
      <Suspense fallback={null}><ReasoningModal key={'reasoning:' + draftScope} open={reasoningOpen} onClose={closeReasoning} /></Suspense>
      <Suspense fallback={null}><VerdictModal key={'verdict:' + draftScope} open={verdictOpen} onClose={closeVerdict} /></Suspense>
      <Suspense fallback={null}><TimelineModal
        open={timelineOpen}
        onClose={closeTimeline}
        backLabel={timelineFromArchive ? '返回档案' : undefined}
        onBack={timelineFromArchive ? () => { setTimelineOpen(false); setArchiveOpen(true) } : undefined}
      /></Suspense>
      <Suspense fallback={null}><ArchiveModal open={archiveOpen} onClose={closeArchive} onTimeline={openTimelineFromArchive} onReview={(caseId, branchId) => openReview(caseId, branchId, 'archive')} /></Suspense>
      <Suspense fallback={null}><RunLogModal open={logOpen} onClose={closeLog} /></Suspense>
      <Suspense fallback={null}><ProcessPanel open={processOpen} onClose={closeProcess} /></Suspense>
      <Suspense fallback={null}><EndingModal open={endingOpen} onClose={closeEnding} onTimeline={openTimeline} onReview={() => { const s = useGameStore.getState().session; if (s.caseInstanceId && s.branchId) openReview(s.caseInstanceId, s.branchId, 'ending') }} /></Suspense>
      <Suspense fallback={null}><StoryReviewModal
        open={!!review}
        onClose={closeReview}
        caseId={review?.caseId ?? null}
        branchId={review?.branchId ?? null}
        backLabel={review?.from === 'archive' ? '返回档案' : '返回结局'}
        onBack={review ? () => {
          const from = review.from
          setReview(null)
          if (from === 'archive') setArchiveOpen(true)
          else setEndingOpen(true)
        } : undefined}
      /></Suspense>
    </Background>
  )
}
