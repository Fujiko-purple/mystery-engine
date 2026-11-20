import { lazy, memo, Suspense, useCallback, useEffect, useState } from 'react'
import { Background } from './Background'
import { useShellStore } from './shell-store'
import { useGameStore } from '../store'
import { initializeJournalStore } from '../runtime/journal-store'
import { initializeCaseStore } from '../runtime/case-store-idb'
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

const ArchiveModal = lazy(() => loadArchiveModal().then((module) => ({ default: module.ArchiveModal })))
const ProcessPanel = lazy(() => loadProcessPanel().then((module) => ({ default: module.ProcessPanel })))
const VerdictModal = lazy(() => loadModals().then((module) => ({ default: module.VerdictModal })))
const ReasoningModal = lazy(() => loadModals().then((module) => ({ default: module.ReasoningModal })))
const TimelineModal = lazy(() => loadModals().then((module) => ({ default: module.TimelineModal })))
const EndingModal = lazy(() => loadModals().then((module) => ({ default: module.EndingModal })))
const RunLogModal = lazy(() => loadModals().then((module) => ({ default: module.RunLogModal })))
const StoryReviewModal = lazy(() => loadStoryReview().then((module) => ({ default: module.StoryReviewModal })))

// 弹层开关只改 App 的局部状态；Memo 掉游戏主体，避免长 transcript 跟着整页重渲染。
const MemoGame = memo(Game)

export function App() {
  const phase = useGameStore((s) => s.session.state.phase)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const loadWallpapers = useShellStore((s) => s.loadWallpapers)
  const shellView = useShellStore((s) => s.view)
  const setShellView = useShellStore((s) => s.setView)
  const reviewRequest = useShellStore((s) => s.reviewRequest)
  const consumeReview = useShellStore((s) => s.consumeReview)
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const [verdictOpen, setVerdictOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  // 从档案进入时间线时，提供一个回到档案的出口；从行动栏进入则没有。
  const [timelineFromArchive, setTimelineFromArchive] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [endingOpen, setEndingOpen] = useState(false)
  const [processOpen, setProcessOpen] = useState(false)
  const [review, setReview] = useState<{ caseId: string; branchId: string; from: 'archive' | 'ending' } | null>(null)
  const [ready, setReady] = useState(false)

  const openProcess = useCallback(() => setProcessOpen(true), [])
  const closeProcess = useCallback(() => setProcessOpen(false), [])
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
      // 先 hydrate IndexedDB journal，再 restoreLatest；controller 的 loadGameJournal 是同步 cache。
      await initializeJournalStore()
      await initializeCaseStore()
      await loadPromptContentFiles()
      if (cancelled) return
      restoreLatest()
      void loadWallpapers()
      setReady(true)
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
  useEffect(() => {
    if (!justEnded || phase !== 'ended') return
    if (justEnded.branchId && currentBranchId && justEnded.branchId !== currentBranchId) return
    setEndingOpen(true)
    consumeJustEnded()
  }, [justEnded, phase, currentBranchId, consumeJustEnded])

  const inGame = phase === 'playing' || phase === 'ended'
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
          {phase === 'scene-select' && <SceneSelect onProcess={openProcess} />}
          {phase === 'difficulty-select' && <DifficultySelect onProcess={openProcess} />}
          {inGame && <MemoGame onReasoning={openReasoning} onVerdict={openVerdict} onTimeline={openTimeline} onEnding={openEnding} onLog={openLog} />}
        </div>
      </AppShell>
      <ErrorBanner />
      {/* 常驻挂载、只在 open=true 时渲染内容；避免第一次点击才走 lazy 挂载造成 300ms 级首帧延迟。 */}
      <Suspense fallback={null}><ReasoningModal open={reasoningOpen} onClose={closeReasoning} /></Suspense>
      <Suspense fallback={null}><VerdictModal open={verdictOpen} onClose={closeVerdict} /></Suspense>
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
