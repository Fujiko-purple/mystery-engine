/**
 * 应用入口路由:按游戏阶段分发界面
 * lobby → 主菜单 | scene-select → 场景选择 | difficulty-select → 难度选择
 * playing → 主战场 | ended → 结局结算
 * 启动停留在 lobby,不触发任何 AI 调用;点「开始游戏」后才进入游戏。
 */

import { useEffect } from 'react'
import { useGameStore, selectState } from './store'
import { GameBackground, Hud, ErrorBanner, ThinkingIndicator } from './ui/layout'
import { Lobby } from './ui/Lobby'
import { SceneSelect } from './ui/SceneSelect'
import { DifficultySelect } from './ui/DifficultySelect'
import { MainPlay } from './ui/MainPlay'
import { GameShell } from './ui/GameShell'
import { Ending } from './ui/Ending'
import { TruthGateModal } from './ui/TruthGateModal'

export default function App() {
  const state = useGameStore(selectState)
  const loadArchive = useGameStore((s) => s.loadArchive)
  const loadWallpapers = useGameStore((s) => s.loadWallpapers)
  const endingOpen = useGameStore((s) => s.endingOpen)
  const uiMode = useGameStore((s) => s.uiMode)
  const setEndingOpen = useGameStore((s) => s.setEndingOpen)
  const restoreTruthPause = useGameStore((s) => s.restoreTruthPause)

  // 挂载即加载本地档案库(含旧 localStorage 数据迁移)与壁纸库,按钮随时可点
  useEffect(() => {
    // 刷新后先恢复真相 HumanGate,再加载档案/壁纸;同步恢复 phase=difficulty-select
    restoreTruthPause()
    void loadArchive()
    void loadWallpapers()
  }, [loadArchive, loadWallpapers, restoreTruthPause])

  const inGame = state.phase === 'playing' || state.phase === 'final-call' || state.phase === 'ended'
  const v2 = inGame && uiMode === 'v2'

  return (
    <GameBackground wide={v2}>
      <Hud />
      <ErrorBanner />
      {/* 深度思考指示器:所有阶段(AI 思考处)都可见 */}
      <ThinkingIndicator />
      <TruthGateModal />
      {state.phase === 'lobby' && <Lobby />}
      {state.phase === 'scene-select' && <SceneSelect />}
      {state.phase === 'difficulty-select' && <DifficultySelect />}
      {/* ended 不切换界面:停留在主战场看最后正文,结局以可关闭卡片呈现 */}
      {inGame && (v2 ? <GameShell /> : <MainPlay />)}
      {state.phase === 'ended' && endingOpen && <Ending onClose={() => setEndingOpen(false)} />}
    </GameBackground>
  )
}
