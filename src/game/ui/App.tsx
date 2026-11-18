import { lazy, Suspense, useEffect, useState } from 'react'
import { Background } from './Background'
import { useShellStore } from './shell-store'
import { useGameStore } from '../store'
import { initializeJournalStore } from '../runtime/journal-store'
import { initializeCaseStore } from '../runtime/case-store-idb'
import { loadPromptContentFiles } from '../runtime/prompt-content'
import { Lobby, SceneSelect, DifficultySelect } from './Screens'
import { Game } from './Game'
import { Hud, ErrorBanner } from './Hud'

const ArchiveModal = lazy(() => import('./ArchiveModal').then((module) => ({ default: module.ArchiveModal })))
const ProcessPanel = lazy(() => import('./ProcessPanel').then((module) => ({ default: module.ProcessPanel })))
const VerdictModal = lazy(() => import('./Modals').then((module) => ({ default: module.VerdictModal })))
const ReasoningModal = lazy(() => import('./Modals').then((module) => ({ default: module.ReasoningModal })))
const TimelineModal = lazy(() => import('./Modals').then((module) => ({ default: module.TimelineModal })))
const EndingModal = lazy(() => import('./Modals').then((module) => ({ default: module.EndingModal })))
const RunLogModal = lazy(() => import('./Modals').then((module) => ({ default: module.RunLogModal })))

export function App() {
  const phase = useGameStore((s) => s.session.state.phase)
  const restoreLatest = useGameStore((s) => s.restoreLatest)
  const loadWallpapers = useShellStore((s) => s.loadWallpapers)
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const [verdictOpen, setVerdictOpen] = useState(false)
  const [timelineOpen, setTimelineOpen] = useState(false)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [endingOpen, setEndingOpen] = useState(false)
  const [processOpen, setProcessOpen] = useState(false)
  const [ready, setReady] = useState(false)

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
    if (phase === 'ended') setEndingOpen(true)
    if (phase === 'lobby' || phase === 'scene-select' || phase === 'difficulty-select') setEndingOpen(false)
  }, [phase])

  const inGame = phase === 'playing' || phase === 'ended'
  if (!ready) return <Background><div className="flex min-h-[50vh] items-center justify-center text-sm text-slate-500">正在打开档案…</div></Background>
  return (
    <Background wide={inGame}>
      <Hud onArchive={() => setArchiveOpen(true)} onProcess={() => setProcessOpen(true)} />
      <ErrorBanner />
      {phase === 'lobby' && <Lobby />}
      {phase === 'scene-select' && <SceneSelect onProcess={() => setProcessOpen(true)} />}
      {phase === 'difficulty-select' && <DifficultySelect onProcess={() => setProcessOpen(true)} />}
      {inGame && <Game onReasoning={() => setReasoningOpen(true)} onVerdict={() => setVerdictOpen(true)} onTimeline={() => setTimelineOpen(true)} onEnding={() => setEndingOpen(true)} onLog={() => setLogOpen(true)} />}
      {reasoningOpen && (
        <Suspense fallback={null}>
          <ReasoningModal open onClose={() => setReasoningOpen(false)} />
        </Suspense>
      )}
      {verdictOpen && (
        <Suspense fallback={null}>
          <VerdictModal open onClose={() => setVerdictOpen(false)} />
        </Suspense>
      )}
      {timelineOpen && (
        <Suspense fallback={null}>
          <TimelineModal open onClose={() => setTimelineOpen(false)} />
        </Suspense>
      )}
      {archiveOpen && (
        <Suspense fallback={null}>
          <ArchiveModal open onClose={() => setArchiveOpen(false)} onTimeline={() => setTimelineOpen(true)} />
        </Suspense>
      )}
      {logOpen && (
        <Suspense fallback={null}>
          <RunLogModal open onClose={() => setLogOpen(false)} />
        </Suspense>
      )}
      {processOpen && (
        <Suspense fallback={null}>
          <ProcessPanel open onClose={() => setProcessOpen(false)} />
        </Suspense>
      )}
      {endingOpen && phase === 'ended' && (
        <Suspense fallback={null}>
          <EndingModal open onClose={() => setEndingOpen(false)} onTimeline={() => setTimelineOpen(true)} />
        </Suspense>
      )}
    </Background>
  )
}
