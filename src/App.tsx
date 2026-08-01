/**
 * 应用入口路由:按游戏阶段分发界面
 * scene-select → 场景选择 | difficulty-select → 难度选择
 * playing → 主战场 | ended → 结局结算
 */

import { useEffect, useRef } from 'react'
import { useGameStore, selectState } from './store'
import { GameBackground, Hud, ErrorBanner } from './ui/layout'
import { SceneSelect } from './ui/SceneSelect'
import { DifficultySelect } from './ui/DifficultySelect'
import { MainPlay } from './ui/MainPlay'
import { Ending } from './ui/Ending'

export default function App() {
  const state = useGameStore(selectState)
  const init = useGameStore((s) => s.init)
  const inited = useRef(false)

  // 启动即请求场景选项(StrictMode 双调用保护)
  useEffect(() => {
    if (inited.current) return
    inited.current = true
    void init()
  }, [init])

  return (
    <GameBackground>
      <Hud />
      <ErrorBanner />
      {state.phase === 'scene-select' && <SceneSelect />}
      {state.phase === 'difficulty-select' && <DifficultySelect />}
      {state.phase === 'playing' && <MainPlay />}
      {state.phase === 'ended' && <Ending />}
    </GameBackground>
  )
}
