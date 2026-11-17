import { useEffect, useState } from 'react'
import { V4Background } from './V4Background'
import { useShellStore } from './shell-store'
import { useV4Store } from '../store'
import { initializeJournalStore } from '../runtime/journal-store'
import { loadPromptContentFiles } from '../runtime/prompt-content'
import { V4Lobby, V4SceneSelect, V4DifficultySelect } from './V4Screens'
import { V4Game } from './V4Game'
import { V4Hud, V4ErrorBanner, V4Thinking } from './V4Hud'
import { V4VerdictModal, V4ReasoningModal, V4TimelineModal, V4ArchiveModal, V4EndingModal, V4RunLogModal } from './V4Modals'
import { V4ProcessPanel } from './V4ProcessPanel'

export function V4App() {
  const phase = useV4Store((s) => s.session.state.phase)
  const restoreLatest = useV4Store((s) => s.restoreLatest)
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
      // 先 hydrate IndexedDB journal，再 restoreLatest；controller 的 loadV4Journal 是同步 cache。
      await initializeJournalStore()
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
  if (!ready) return <V4Background><div className="flex min-h-[50vh] items-center justify-center text-sm text-slate-500">正在打开档案…</div></V4Background>
  return (
    <V4Background wide={inGame}>
      <V4Hud onArchive={() => setArchiveOpen(true)} onProcess={() => setProcessOpen(true)} />
      <V4ErrorBanner />
      <V4Thinking />
      {phase === 'lobby' && <V4Lobby />}
      {phase === 'scene-select' && <V4SceneSelect />}
      {phase === 'difficulty-select' && <V4DifficultySelect />}
      {inGame && <V4Game onReasoning={() => setReasoningOpen(true)} onVerdict={() => setVerdictOpen(true)} onTimeline={() => setTimelineOpen(true)} onArchive={() => setArchiveOpen(true)} onEnding={() => setEndingOpen(true)} onLog={() => setLogOpen(true)} />}
      <V4ReasoningModal open={reasoningOpen} onClose={() => setReasoningOpen(false)} />
      <V4VerdictModal open={verdictOpen} onClose={() => setVerdictOpen(false)} />
      <V4TimelineModal open={timelineOpen} onClose={() => setTimelineOpen(false)} />
      <V4ArchiveModal open={archiveOpen} onClose={() => setArchiveOpen(false)} />
      <V4RunLogModal open={logOpen} onClose={() => setLogOpen(false)} />
      <V4ProcessPanel open={processOpen} onClose={() => setProcessOpen(false)} />
      <V4EndingModal open={endingOpen && phase === 'ended'} onClose={() => setEndingOpen(false)} onTimeline={() => setTimelineOpen(true)} />
    </V4Background>
  )
}
