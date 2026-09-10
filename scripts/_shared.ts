/**
 * 测试脚本共享工具
 * 这些脚本是开发期工具(由 npx tsx 手动运行),不参与生产构建。
 * 抽出来是为了消除各脚本间的重复:日志、开局装配、回合循环(原先在 3-4 个脚本里各写一份)。
 */

import {
  newSession,
  requestSceneOptions,
  generateTruth,
  startGame,
  playerAction,
  type GameSession,
} from '../src/engine/game'
import type { Difficulty, GamePhase } from '../src/engine/types'

/** 统一日志:这些脚本只在终端看输出,不落盘(原先各脚本还维护一份 logLines 数组,从未被读取,已移除) */
export const log = (s: string): void => console.log(s)

/** 终端时间戳 HH:MM:SS */
export const ts = (): string => new Date().toTimeString().slice(0, 8)

/**
 * 读取当前游戏阶段。
 * 引擎会在 await 期间改变 phase,但 TS 的控制流收窄看不到这一点——守卫
 * `if (phase !== 'playing') break` 之后类型会被窄化成 'playing',随后再写
 * `if (phase === 'ended')` 会被判为「不可能的比较」(TS2367)。
 * 统一经此函数显式取最新值,避免各脚本各自绕开。
 */
export const phaseOf = (sess: GameSession): GamePhase => sess.state.phase

/** 从命令行参数读难度(非法值回退标准),替代原先各脚本的 `argv[2] as any` */
export function difficultyFromArgv(argv: string[] = process.argv): Difficulty {
  const v = argv[2]
  return v === '简单' || v === '困难' ? v : '标准'
}

/** 开局装配:请求场景 → 取第一个 → 生成真相 → 开局,返回就绪的会话 */
export async function setup(difficulty: Difficulty = '标准'): Promise<GameSession> {
  const sess = newSession()
  await requestSceneOptions(sess, '', {})
  const scene = sess.state.sceneOptions[0]
  sess.state.sceneName = scene.name
  sess.state.sceneDesc = scene.desc
  await generateTruth(sess, difficulty, '', {})
  await startGame(sess, difficulty, {})
  return sess
}

/**
 * 连续自由行动,直到 AP 耗尽 / 进入终局 / 达到轮数上限。
 * 必须带「自由行动:」前缀——裸文本不匹配任何选项时引擎判 cost=0 不扣 AP,
 * 就测不到「AP 耗尽 → 强制指认」的真实路径(真实玩家输入由前端加此前缀)。
 * @param maxTurns 轮数上限(默认 8)
 * @param onTurn   每回合行动后的回调(如 stress-play 用它采集正文快照查重复)
 */
export async function play(
  sess: GameSession,
  actions: string[],
  maxTurns = 8,
  onTurn?: (sess: GameSession) => void,
): Promise<void> {
  for (let t = 0; t < maxTurns; t++) {
    if (phaseOf(sess) !== 'playing' || sess.state.ap <= 0) break
    await playerAction(sess, `自由行动:${actions[t % actions.length]}`, {
      onTools: (tl) => log(`    [回合${sess.state.turnCount} 工具] ${tl.map((x) => x.name).join(',')}`),
    })
    onTurn?.(sess)
    if (phaseOf(sess) === 'ended') break
  }
}
