/**
 * 全局状态(zustand)
 * 持有引擎会话(GameSession),向 UI 暴露动作与派生数据。
 * 引擎纯逻辑与 UI 的唯一桥梁。
 */

import { create } from 'zustand'
import {
  newSession,
  requestSceneOptions,
  selectScene,
  startGame,
  playerAction,
  mindPalaceOpen,
  mindPalaceSubmit,
  accuse,
  switchScene,
  type GameSession,
} from './engine/game'
import type { Difficulty, GameState } from './engine/types'

interface GameStore {
  session: GameSession
  /** 是否正在等待 AI 回复 */
  busy: boolean
  /** 错误信息(网络/API/工具异常) */
  error: string | null

  init(): Promise<void>
  chooseScene(index: number): Promise<void>
  chooseDifficulty(d: Difficulty): Promise<void>
  act(text: string): Promise<void>
  openMindPalace(): Promise<void>
  submitHypothesis(hypothesis: string): Promise<void>
  doAccuse(text: string): Promise<void>
  doSwitchScene(): Promise<void>
  clearError(): void
}

/** 包装引擎调用:统一 busy/error 处理 */
async function wrap(set: (fn: (s: GameStore) => Partial<GameStore>) => void, fn: (s: GameStore) => Promise<GameState>) {
  set(() => ({ busy: true, error: null }))
  try {
    const s = useGameStore.getState()
    await fn(s)
    set(() => ({ busy: false }))
  } catch (e) {
    set(() => ({ busy: false, error: e instanceof Error ? e.message : String(e) }))
  }
}

export const useGameStore = create<GameStore>((set) => ({
  session: newSession(),
  busy: false,
  error: null,

  /** 启动:请求三个场景选项 */
  init() {
    return wrap(set, async (s) => {
      await requestSceneOptions(s.session)
      return s.session.state
    })
  },

  /** 玩家选择场景 */
  chooseScene(index: number) {
    return wrap(set, async (s) => {
      await selectScene(s.session, index)
      return s.session.state
    })
  },

  /** 玩家选择难度后正式开局 */
  chooseDifficulty(d: Difficulty) {
    return wrap(set, async (s) => {
      await startGame(s.session, d)
      return s.session.state
    })
  },

  /** 常规行动(选项/自由行动) */
  act(text: string) {
    return wrap(set, async (s) => {
      await playerAction(s.session, text)
      return s.session.state
    })
  },

  /** 进入思维殿堂 */
  openMindPalace() {
    return wrap(set, async (s) => {
      await mindPalaceOpen(s.session)
      return s.session.state
    })
  },

  /** 思维殿堂提交推理 */
  submitHypothesis(hypothesis: string) {
    return wrap(set, async (s) => {
      await mindPalaceSubmit(s.session, hypothesis)
      return s.session.state
    })
  },

  /** 最终指控 */
  doAccuse(text: string) {
    return wrap(set, async (s) => {
      await accuse(s.session, text)
      return s.session.state
    })
  },

  /** 切换场景 */
  doSwitchScene() {
    return wrap(set, async (s) => {
      await switchScene(s.session)
      return s.session.state
    })
  },

  clearError() {
    set(() => ({ error: null }))
  },
}))

/** 便捷派生:当前游戏状态 */
export const selectState = (s: GameStore): GameState => s.session.state
