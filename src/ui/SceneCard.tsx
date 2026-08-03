/**
 * 场景氛围卡
 * 仅开局(turnCount=0)显示大卡:场景名 + 难度徽章 + 场景描述引言(档案纸质感)。
 * 进入回合后不再显示——场景名/难度/回合由 HUD 顶栏承担,避免信息重复。
 * 纯视觉组件,数据只读自引擎状态。
 */

import { useGameStore, selectState } from '../store'
import { Icon } from './Icon'
import { DifficultyBadge } from './layout'

export function SceneCard() {
  const state = useGameStore(selectState)

  // 开局后不再渲染(HUD 顶栏承担场景信息)
  if (state.turnCount > 0) return null

  return (
    <div className="paper-frame paper-texture relative overflow-hidden rounded-xl border border-slate-700/60 bg-gradient-to-b from-slate-900/90 via-slate-900/80 to-slate-950/95 px-6 pb-6 pt-5">
      {/* 顶部金线 */}
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/70 to-transparent" />
      {/* 双角装饰 */}
      <span className="absolute left-3 top-2 h-1.5 w-1.5 rotate-45 bg-amber-400/50" />
      <span className="absolute right-3 top-2 h-1.5 w-1.5 rotate-45 bg-amber-400/50" />

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Icon name="search" size={26} className="text-amber-400/80" />
        <h2 className="text-xl font-bold tracking-wide text-slate-100">
          《{state.sceneName || '未命名场景'}》
        </h2>
        {state.difficulty && <DifficultyBadge difficulty={state.difficulty} />}
      </div>
      {state.sceneDesc && (
        <p className="max-w-2xl text-sm leading-relaxed text-slate-400">
          <Icon name="book-open" size={13} className="mr-1 inline-block text-slate-600" />
          {state.sceneDesc}
        </p>
      )}
    </div>
  )
}
