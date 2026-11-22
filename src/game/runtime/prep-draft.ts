/**
 * 开局草稿：场景候选 / 已选案件 / 难度 / 自定义场景这些「还没成为案件」的进度。
 *
 * 为什么需要它：案件一旦创建就落到 saves/cases 文件里，但**开局阶段**（抽卷宗、选场景、选难度、
 * 真相生成中）还没有案件实例，这些状态只在内存里。切到别的案件或刷新就会丢。
 *
 * 这里把这段「准备期」快照存到 localStorage，切走/刷新后再恢复到同一步页面。
 * 案件一建立就清掉（此后真源是案件文件）。
 */

import type { Difficulty } from '../domain/blueprint'
import type { GameState, SceneOption } from '../domain/state'
import { readRaw, removeRaw, writeRaw } from './browser-storage'
import type { GameSession } from './game-controller'

const PREP_DRAFT_KEY = 'mystery-prep-draft-v1'
const PREP_PHASES = new Set<GameState['phase']>(['lobby', 'scene-select', 'difficulty-select'])

export interface PrepDraft {
  version: 1
  updatedAt: number
  phase: 'lobby' | 'scene-select' | 'difficulty-select'
  sceneOptions: SceneOption[]
  difficulty: Difficulty | null
  sceneName: string
  sceneDesc: string
  lastText: string
  selectedCaseName: string | null
  selectedGenreHint: string | null
  selectedPlayerHook: string | null
  customPremise: string | null
  sceneRejects: string[]
  /** 候选导语原文：选中场景后 state.lastText 会被换成场景描述，返回候选页时要还原。 */
  sceneIntroText: string | null
  /**
   * 本次采样得到的约束组合（渲染后的文本）。
   * 存下来是为了「失败重试」能复用**同一份**约束——重试和换一批的区别就在这里。
   */
  sceneConstraintText: string | null
  /**
   * 写草稿的那次开局会话的 runId（可选，旧草稿没有）。
   * 建案用的就是这个 runId：仓库里已经有分支是这个 runId，说明这份草稿对应的案件早就建好了
   * （例如写开场时刷新、finally 没来得及清草稿），再从草稿恢复就会把同一份卷宗再建一次案。
   */
  runId?: string
}

/** 是否处于「还没建案」的准备期。 */
export function isPrepPhase(phase: GameState['phase']): boolean {
  return PREP_PHASES.has(phase)
}

/**
 * 把当前准备期快照写进草稿；已经建案或进入游玩时清空草稿。
 * 失败（存不下/没有 storage）不影响主流程。
 */
export function savePrepDraft(session: GameSession): void {
  try {
    const phase = session.state.phase
    if (session.caseInstanceId || !isPrepPhase(phase)) {
      removeRaw(PREP_DRAFT_KEY)
      return
    }
    const draft: PrepDraft = {
      version: 1,
      updatedAt: Date.now(),
      phase: phase as PrepDraft['phase'],
      sceneOptions: session.state.sceneOptions.map((item) => ({ ...item })),
      difficulty: session.state.difficulty ?? null,
      sceneName: session.state.sceneName,
      sceneDesc: session.state.sceneDesc,
      lastText: session.state.lastText,
      selectedCaseName: session.selectedCaseName,
      selectedGenreHint: session.selectedGenreHint,
      selectedPlayerHook: session.selectedPlayerHook,
      customPremise: session.customPremise,
      sceneRejects: [...(session.sceneRejects ?? [])],
      sceneIntroText: session.sceneIntroText ?? (phase === 'scene-select' ? session.state.lastText : null),
      sceneConstraintText: session.sceneConstraintText ?? null,
      runId: session.runId,
    }
    writeRaw(PREP_DRAFT_KEY, JSON.stringify(draft))
  } catch {
    /* 草稿只是便利功能，失败不影响开局 */
  }
}

export function loadPrepDraft(): PrepDraft | null {
  try {
    const raw = readRaw(PREP_DRAFT_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PrepDraft>
    if (!parsed || parsed.version !== 1) return null
    if (typeof parsed.phase !== 'string' || !isPrepPhase(parsed.phase)) return null
    if (!Array.isArray(parsed.sceneOptions)) return null
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
      phase: parsed.phase as PrepDraft['phase'],
      sceneOptions: parsed.sceneOptions as SceneOption[],
      difficulty: (parsed.difficulty ?? null) as Difficulty | null,
      sceneName: String(parsed.sceneName ?? ''),
      sceneDesc: String(parsed.sceneDesc ?? ''),
      lastText: String(parsed.lastText ?? ''),
      selectedCaseName: parsed.selectedCaseName ?? null,
      selectedGenreHint: parsed.selectedGenreHint ?? null,
      selectedPlayerHook: parsed.selectedPlayerHook ?? null,
      customPremise: parsed.customPremise ?? null,
      sceneRejects: Array.isArray(parsed.sceneRejects) ? parsed.sceneRejects.map(String) : [],
      sceneConstraintText: typeof parsed.sceneConstraintText === 'string' ? parsed.sceneConstraintText : null,
      sceneIntroText: typeof parsed.sceneIntroText === 'string' ? parsed.sceneIntroText : null,
      ...(typeof parsed.runId === 'string' && parsed.runId ? { runId: parsed.runId } : {}),
    }
  } catch {
    return null
  }
}

export function clearPrepDraft(): void {
  try {
    removeRaw(PREP_DRAFT_KEY)
  } catch {
    /* ignore */
  }
}

/** 把草稿写回一个空会话（页面就能回到候选/难度那一屏）。 */
export function applyPrepDraft(session: GameSession, draft: PrepDraft): void {
  session.state = {
    ...session.state,
    phase: draft.phase,
    sceneOptions: draft.sceneOptions.map((item) => ({ ...item })),
    difficulty: draft.difficulty,
    sceneName: draft.sceneName,
    sceneDesc: draft.sceneDesc,
    lastText: draft.lastText,
  }
  session.selectedCaseName = draft.selectedCaseName
  session.selectedGenreHint = draft.selectedGenreHint
  session.selectedPlayerHook = draft.selectedPlayerHook
  session.customPremise = draft.customPremise
  session.sceneRejects = draft.sceneRejects
  // 难度页恢复后点「返回三份卷宗」时，导语要还原成候选导语而不是场景描述
  session.sceneIntroText = draft.sceneIntroText ?? undefined
  // 恢复同一次采样：这样「重试」仍是同一份请求，不会悄悄换一组约束
  session.sceneConstraintText = draft.sceneConstraintText ?? undefined
}
