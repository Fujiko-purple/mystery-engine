/**
 * 游戏控制器：把「蓝图 -> 四层视图 -> 干净 prompt -> 六工具 -> 状态归约」串起来。
 *
 * 这是 runtime 层，不依赖 React；UI 只通过 PlayerView 与动作 API 使用它。
 *
 * 实现按阶段拆在 ./controller/ 下（types / session / stage-validation / prep / opening /
 * turn / normalize / verdict / epilogue / branches）；本文件只做再导出，调用方继续从这里导入。
 */

export type {
  PendingVerdict,
  GameJournal,
  PendingRebound,
  GameSession,
  StageResult,
  ValidationReport,
  GameCallbacks,
  UnsavedStep,
} from './controller/types'
export {
  appendJournalCall,
  flushUnsavedSteps,
  recordJournalEvent,
  recordArchiveEvent,
  promptText,
  newGameSession,
  playerView,
} from './controller/session'
export {
  requestSceneOptions,
  chooseScene,
  backToSceneSelect,
  startCustomCase,
  generateBlueprint,
} from './controller/prep'
export { startGame, chooseDifficulty } from './controller/opening'
export { act, submitHypothesis } from './controller/turn'
export { prepareVerdict, confirmVerdict, discardPendingVerdict, winEndingSummaryOf } from './controller/verdict'
export { regenerateEpilogue, acceptEndingSummary, buildEpilogueRuntimeSummary } from './controller/epilogue'
export {
  revealTruth,
  availableCheckpoints,
  branchFromOpening,
  branchFromCheckpoint,
  truthRevealView,
  resumeCase,
  resumeLatestCase,
  switchGameBranch,
} from './controller/branches'
