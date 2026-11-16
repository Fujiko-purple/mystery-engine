/**
 * 全局状态(zustand)
 * 持有引擎会话(GameSession),向 UI 暴露动作与派生数据。
 * 引擎纯逻辑与 UI 的唯一桥梁。
 */

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
  newSession,
  requestSceneOptions,
  enterDifficultySelect,
  backToSceneSelect,
  startGame,
  generateTruth,
  resumeGenerateTruth,
  playerAction,
  mindPalaceSubmit,
  accuse,
  switchScene,
  type GameSession,
} from './engine/game'
import type { Difficulty, GameState } from './engine/types'
import type { ClaimReview } from './engine/claim'
import type { HumanGateDecision } from './governance/pipeline-types'
import { accuseWithClaim, judgeClaim } from './engine/claim'
import type { StreamCallbacks, LlmMessage } from './engine/llm'
import { transcriptFromMessages, transcriptToMessages } from './engine/transcript'
import { clearTurnFlags } from './engine/state'
import {
  getArchive,
  saveArchiveEntry,
  deleteArchiveEntry,
  migrateLegacyArchive,
  buildHistoryTopics,
  buildEasterEggs,
  type TurnEntry,
  type ArchiveEntry,
} from './archive'
import { flowAppend, logAppend, logClear, turnAppend } from './log'
import { getLlmConfig } from './config'
import { cloneGameState, diffGameState } from './governance/trace'
import { CheckpointStore, createCheckpoint, type SnapshotMessage } from './domain/checkpoints'
import { PROMPT_DEFS } from './governance/prompt-defs'
import { loadPipelineTopology } from './governance/stage-registry'
import { clearTruthPauseSnapshot, loadTruthPauseSnapshot, saveTruthPauseSnapshot } from './engine/pipeline-protocol'
import { TOOLS } from './engine/tools'

export const checkpointStore = new CheckpointStore()

/** 记录一条全流程事件(非 LLM 阶段);失败静默,不阻塞游戏 */
function flow(stage: string, status: string, extra: Record<string, unknown> = {}, identity: { runId?: string; turnId?: string; turn?: number } = {}): void {
  try {
    const current = useGameStore.getState().session
    void flowAppend({
      ts: new Date().toISOString(),
      runId: identity.runId ?? current.runId,
      turnId: identity.turnId ?? current.state.turnId,
      turn: identity.turn ?? current.state.turnCount,
      stage,
      status,
      ...extra,
    })
  } catch {
    /* ignore */
  }
}

/** 选场景时的内存快照:用于创建 scene Checkpoint(不落盘,刷新后由 truth 快照兜底) */
type SceneSnapshot = { state: GameState; messages: LlmMessage[] }
let pendingSceneSnapshot: SceneSnapshot | null = null

/** 真相/开场事务快照:失败时恢复 state/messages/transcript/memory,并删除刚创建的 CaseInstance */
type SessionSnapshot = Pick<GameSession, 'state' | 'messages' | 'transcript' | 'msgLogged' | 'narrativeMemory' | 'easterEggPool' | 'pipelinePause'>
function snapshotSession(session: GameSession): SessionSnapshot {
  return {
    state: cloneGameState(session.state),
    messages: session.messages.slice(),
    transcript: session.transcript.slice(),
    msgLogged: session.msgLogged,
    narrativeMemory: session.narrativeMemory,
    easterEggPool: session.easterEggPool,
    pipelinePause: session.pipelinePause,
  }
}
function restoreSession(session: GameSession, snap: SessionSnapshot): void {
  session.state = cloneGameState(snap.state)
  session.messages = snap.messages.slice()
  session.transcript = snap.transcript.slice()
  session.msgLogged = snap.msgLogged
  session.narrativeMemory = snap.narrativeMemory
  session.easterEggPool = snap.easterEggPool
  session.pipelinePause = snap.pipelinePause
  session.evidenceSnapshot = undefined
}

function hashText(value: string): string {
  let h = 2166136261
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(16)
}

function makeRunManifest(runId: string, truth?: import('./engine/types').CaseTruth | null) {
  const cfg = getLlmConfig('turn')
  const promptHashes = Object.fromEntries(PROMPT_DEFS.map((p) => [p.id, hashText(p.defaultText)]))
  return {
    runId, engineVersion: '0.0.0', provider: cfg.name, model: cfg.model || cfg.models?.[0]?.id || '',
    promptHashes,
    schemaHashes: { tools: hashText(JSON.stringify(TOOLS)) },
    pipelineTopologyHash: hashText(JSON.stringify(loadPipelineTopology())),
    rulesetHash: hashText(JSON.stringify(promptHashes)),
    caseTruthHash: truth ? hashText(JSON.stringify(truth)) : undefined,
    createdAt: Date.now(),
  }
}

function snapshotMessages(messages: LlmMessage[]): SnapshotMessage[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content,
    toolCalls: m.tool_calls?.map((tc) => ({
      name: tc.function.name,
      args: (() => { try { return JSON.parse(tc.function.arguments) as Record<string, unknown> } catch { return {} } })(),
    })),
  }))
}

/** 场景配图默认风格(贴合二次元壁纸 + 悬疑氛围;玩家可在外观设置覆盖,存 localStorage) */
const DEFAULT_IMAGE_STYLE = '日系二次元插画,电影级光影,悬疑推理氛围,细腻场景描绘,高细节'

/** 档案 id 清理:去非法文件名字符(与后端目录名规则一致),空则回退调用方处理 */
function sanitizeId(name: string): string {
  return String(name ?? '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60)
}

/** 生图服务接入配置(前端「生图服务」面板编辑,类似 LLM API 面板;localStorage 持久化) */
export interface ImageGenConfig {
  /** dashscope(通义万相,默认) | openai(OpenAI 兼容自定义端点) | pollinations(免费兜底) */
  provider: 'dashscope' | 'openai' | 'pollinations'
  model: string
  apiKey: string
  /** OpenAI 兼容端点(如中转/Gemini 适配器);仅 provider=openai 时使用 */
  baseUrl: string
}
/** 默认:通义万相 qwen-image(用 .env 的 DASHSCOPE_API_KEY) */
const DEFAULT_IMAGE_GEN: ImageGenConfig = { provider: 'dashscope', model: 'qwen-image-3.0-pro', apiKey: '', baseUrl: '' }

/** 压缩 dataURL 图片(最长边 maxSide,JPEG 0.8):生图原图可能数 MB(qwen-image 2752x1536 PNG),先压小再存防 UI 卡顿 */
function compressDataUrl(dataUrl: string, maxSide = 1280): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        c.getContext('2d')?.drawImage(img, 0, 0, w, h)
        resolve(c.toDataURL('image/jpeg', 0.8))
      } catch {
        resolve(dataUrl) // 压缩失败回退原图(仍可显示)
      }
    }
    img.onerror = () => resolve(dataUrl)
    img.src = dataUrl
  })
}

interface GameStore {
  session: GameSession
  /** 是否正在等待 AI 回复 */
  busy: boolean
  /** 错误信息(网络/API/工具异常) */
  error: string | null
  /** 剧情回放:全部历史正文(引擎快照不含,防止上下文膨胀) */
  history: TurnEntry[]
  /** 结局档案(已归档的案件) */
  archive: ArchiveEntry[]
  /** 本局是否已归档(防止同一局结局被重复归档) */
  archived: boolean
  /** 结局卡片是否打开(ended 后默认打开;可关闭回到正文界面,再从主界面重新打开) */
  endingOpen: boolean
  /** 界面模式:classic=现有 MainPlay(默认);v2=GameShell 三栏调查板。localStorage 持久化,可随时切回 */
  uiMode: 'classic' | 'v2'
  /** 日间/夜间主题 */
  theme: 'dark' | 'light'
  /** 玩家上次选择的难度(真相生成失败时供「重试」按钮复用) */
  pendingDifficulty: Difficulty | null
  /** 当前案件实体与分支(Checkpoint 数据层) */
  caseInstanceId: string | null
  branchId: string | null
  /** 当前案件原始场景描述(不随 set_scene 变化) */
  caseSceneDesc: string | null
  /** AI 思维链实时流(等待回复期间增量显示) */
  thinkingStream: string
  /** AI 正文实时流:生成期间逐字增量显示(完成后切换为引擎处理后的最终正文 lastText) */
  streamText: string
  /** 本回合 AI 调用的工具名(用于游玩记录) */
  turnTools: string[]
  /** 外观:壁纸库(list+active+activeUrl)+ 明暗度 + 卡片透明度(localStorage 持久化) */
  wallpaper: {
    list: Array<{ id: string; name: string; date: string; thumb: string }>
    active: string | null
    activeUrl: string | null
    /** 背景明暗 0=原图无损,1=全黑 */
    darkness: number
    /** 界面卡片透明度 0.5-1(1=实心) */
    cardAlpha: number
  }
  loadWallpapers(): Promise<void>
  /** 上传新壁纸(原图+缩略图),自动设为当前 */
  uploadWallpaper(data: string, thumb: string): Promise<void>
  /** 切换当前壁纸 */
  setActiveWallpaper(id: string): Promise<void>
  deleteWallpaper(id: string): Promise<void>
  /** 实时调整背景明暗(预览/保存) */
  setWallpaperDarkness(d: number): void
  /** 实时调整卡片透明度(预览/保存) */
  setCardAlpha(a: number): void
  /** 场景配图(生图)状态:开关 + 三态 + 当前图/场景/描述 */
  sceneImage: {
    /** 生图总开关(默认关,防悄悄烧生图额度) */
    enabled: boolean
    /** idle=未生成 / loading=生成中 / done=成功 / error=失败 */
    status: 'idle' | 'loading' | 'done' | 'error'
    /** 生成的图片 dataURL(base64) */
    url: string | null
    /** 已处理(配图/失败)的场景名,用于判断场景变化 */
    scene: string
    /** 发给生图服务的完整 prompt */
    prompt: string
    /** 错误/提示消息 */
    message: string | null
    /** 本局已生成的场景图(按时间追加不覆盖——换生图模型/同场景多次配图都保留,结局随案存) */
    allImages: Array<{ scene: string; data: string }>
    /** 生图风格前缀(玩家可编辑,拼在每个场景描述前,影响整局画风;localStorage 持久化) */
    style: string
    /** 生图服务接入配置(provider/model/key/端点,外观设置「生图服务」编辑) */
    gen: ImageGenConfig
  }
  /** 打开/关闭场景配图(localStorage 持久化) */
  setSceneImageEnabled(on: boolean): void
  /** 设置生图风格前缀(外观设置输入框实时改,持久化) */
  setSceneImageStyle(style: string): void
  /** 设置生图服务接入配置(provider/model/key/端点,持久化) */
  setImageGen(gen: ImageGenConfig): void
  /** 为场景请求配图:AI 描述的 prompt 优先,切场景兜底用场景名;force 强制重发(重试按钮) */
  requestSceneImage(scene?: string, prompt?: string, force?: boolean): Promise<void>

  init(): Promise<void>
  /** 加载本地档案库(含旧 localStorage 数据一次性迁移) */
  loadArchive(): Promise<void>
  /** 删除一条档案(本地文件删除成功后才更新 UI) */
  removeArchiveEntry(id: string): void
  /** 选择场景:直接进入难度选择(不调 AI,选完难度才一次性开局) */
  chooseScene(index: number): void
  /** 从难度选择返回重选剧情(纯流程,无 AI 调用) */
  backToSceneSelect(): void
  chooseDifficulty(d: Difficulty): Promise<void>
  /** 玩家确认/取消真相 HumanGate 后恢复流程;确认后继续建案、开场 */
  resumeTruth(decision: HumanGateDecision): Promise<void>
  /** 取消真相暂停:清会话暂停点与本地快照,停留难度选择 */
  cancelTruthPause(): void
  /** App 挂载时恢复刷新前的真相暂停;无可恢复快照返回 false */
  restoreTruthPause(): boolean
  act(text: string): Promise<void>
  submitHypothesis(hypothesis: string): Promise<void>
  /** 一次判定调用:理解玩家主张 + 判定 */
  prepareAccusation(text: string, attachedEvidenceIds?: string[]): Promise<ClaimReview>
  /** 玩家确认后再应用判定并写结局 */
  doAccuseReview(review: ClaimReview): Promise<void>
  /** 从历史快照新建分支并恢复该时刻 */
  branchFromCheckpoint(checkpointId: string): void
  /** 切换到同一案件下已有分支的最新快照 */
  switchBranch(branchId: string): void
  doAccuse(text: string): Promise<void>
  doSwitchScene(): Promise<void>
  /** 同案重玩:复用档案真相/场景/难度,跳过真相生成,AI 重新演绎开局 */
  replayArchive(entry: ArchiveEntry): Promise<void>
  clearError(): void
  setEndingOpen(open: boolean): void
  /** 切换界面模式(经典 / v2 调查板),写入 localStorage 供下次进入沿用 */
  setUiMode(mode: 'classic' | 'v2'): void
  setTheme(theme: 'dark' | 'light'): void
}

/** 包装引擎调用:统一 busy/error 处理,成功回合后记录回放与游玩日志;结局时自动归档 */
async function wrap(set: (fn: (s: GameStore) => Partial<GameStore>) => void, fn: (s: GameStore) => Promise<GameState>, checkpointKind: 'turn' | 'reasoning' | 'accuse' | null = null) {
  set(() => ({ busy: true, error: null, thinkingStream: '', streamText: '', turnTools: [] }))
  try {
    const s = useGameStore.getState()
    // 回合前快照:治理中心 Turn 记录用。stateBefore 必须是深拷贝——
    // 引擎在回合内会原地改 lastReward 等字段，浅引用会让「之前」也变成之后。
    const stateBefore = cloneGameState(s.session.state)
    // 完整 transcript 模式下,行动前快照直接用 transcript 重建,避免上一回合兜底残留进入分支快照
    const messagesBefore = s.session.fullNarrativeContext !== false
      ? transcriptToMessages(s.session.transcript)
      : s.session.messages.slice()
    const turnBefore = {
      ap: stateBefore.ap,
      clues: stateBefore.clues.length,
      suspicions: stateBefore.suspicions.length,
      options: stateBefore.options.map((o) => o.text),
    }
    // 生图开关同步给引擎:关闭时隐藏 add_scene_image 工具与协议引导(AI 完全不知道配图)
    s.session.sceneImageTool = useGameStore.getState().sceneImage.enabled
    // 上回合的奖励/警告通知已写入回放历史,新回合开始前清除(不再重复显示)
    s.session.state.lastReward = null
    s.session.state.lastWarning = null
    // isNew 标注在下一回合开始清除(保持到玩家看完整轮状态栏,而非回合结束即消失)
    s.session.state = clearTurnFlags(s.session.state)
    await fn(s)
    // 记录剧情回放(仅游戏内回合 playing/ended;场景选择/切换场景的 AI 文案不进回放)
    const { session, history } = useGameStore.getState()
    const st = session.state
    const stateAfter = cloneGameState(st)
    const stateDiff = diffGameState(stateBefore, stateAfter)
    // 为真实行动回合保存行动前/响应后快照(开局/纯流程不计入)
    const active = useGameStore.getState()
    if (active.caseInstanceId && active.branchId && checkpointKind === 'turn' && stateBefore.turnCount !== stateAfter.turnCount) {
      const runId = session.runId
      const before = createCheckpoint({ caseInstanceId: active.caseInstanceId, branchId: active.branchId, runId, kind: 'turn_before', turnNumber: stateBefore.turnCount, state: stateBefore, messages: snapshotMessages(messagesBefore), narrativeMemory: session.narrativeMemory ?? null })
      const after = createCheckpoint({ caseInstanceId: active.caseInstanceId, branchId: active.branchId, runId, kind: 'turn_after', turnNumber: stateAfter.turnCount, state: stateAfter, messages: snapshotMessages(session.messages), narrativeMemory: session.narrativeMemory ?? null, calls: useGameStore.getState().turnTools.map((name) => ({ stage: 'turn', toolNames: [name] })) })
      checkpointStore.appendCheckpoint(active.caseInstanceId, active.branchId, runId, before)
      checkpointStore.appendCheckpoint(active.caseInstanceId, active.branchId, runId, after)
    }
    // 推理/指控阶段也追加到同一 Branch,不新建分支
    if (active.caseInstanceId && active.branchId && (checkpointKind === 'reasoning' || checkpointKind === 'accuse')) {
      const cp = createCheckpoint({
        caseInstanceId: active.caseInstanceId,
        branchId: active.branchId,
        runId: session.runId,
        kind: checkpointKind,
        turnNumber: stateAfter.turnCount,
        state: stateAfter,
        messages: snapshotMessages(session.messages),
        narrativeMemory: session.narrativeMemory ?? null,
        calls: useGameStore.getState().turnTools.map((name) => ({ stage: checkpointKind, toolNames: [name] })),
      })
      checkpointStore.appendCheckpoint(active.caseInstanceId, active.branchId, session.runId, cp)
    }
    if (
      st.lastText &&
      (st.phase === 'playing' || st.phase === 'final-call' || st.phase === 'ended') &&
      history[history.length - 1]?.text !== st.lastText
    ) {
      set((s2) => ({
        history: [
          ...s2.history,
          {
            turn: st.turnCount,
            action: st.lastAction,
            text: st.lastText,
            reward: st.lastReward,
            warning: st.lastWarning,
          },
        ],
      }))
    }
    // 游玩记录:每回合追加到本地 logs/latest-game.jsonl(供排查剧情问题)
    if (st.lastText) {
      const cur = useGameStore.getState()
      void logAppend({
        ts: new Date().toISOString(),
        phase: st.phase,
        turn: st.turnCount,
        case: st.caseName,
        scene: st.sceneName,
        difficulty: st.difficulty,
        action: st.lastAction,
        tools: cur.turnTools,
        ap: st.ap,
        clues: st.clues.length,
        suspicions: st.suspicions.length,
        text: st.lastText.slice(0, 2000),
      })
    }
    // 治理中心:回合级记录(玩家选择/选项/AP/线索变化)
    if (st.lastText && (st.phase === 'playing' || st.phase === 'final-call' || st.phase === 'ended')) {
      const cur = useGameStore.getState()
      void turnAppend({
        ts: new Date().toISOString(),
        runId: session.runId,
        turn: st.turnCount,
        turnId: st.turnId,
        phase: st.phase,
        action: st.lastAction,
        options: turnBefore.options,
        caseName: st.caseName,
        sceneName: st.sceneName,
        difficulty: st.difficulty,
        apBefore: turnBefore.ap,
        apAfter: st.ap,
        cluesBefore: turnBefore.clues,
        cluesAfter: st.clues.length,
        suspicionsBefore: turnBefore.suspicions,
        suspicionsAfter: st.suspicions.length,
        model: getLlmConfig('turn').model,
        ending: st.ending?.result ?? null,
        // Phase 1: Trace 记录 JudgmentEngine 判定明细与证据发现快照
        judgment: st.lastJudgment ?? null,
        evidenceDiscovered: [...(st.evidenceDiscovered ?? [])],
        tools: cur.turnTools,
        stateBefore,
        stateAfter,
        stateDiff,
      })
    }
    // 走到结局 → 自动归档(仅一次:写入本地文件成功后更新 UI 状态)
    if (st.phase === 'ended' && st.ending) {
      const cur = useGameStore.getState()
      if (!cur.archived) {
        // 档案身份 = 案件名(开局冻结),不是当前地点——玩家中途 set_scene 移动
        // 不会再把档案/重玩/防同质化提示改名成「某个房间」。
        const caseName = st.caseName || st.sceneName || '未命名案件'
        const entry: ArchiveEntry = {
          id: sanitizeId(caseName) || `game-${Date.now()}`,
          date: new Date().toLocaleString('zh-CN'),
          caseName,
          sceneName: st.sceneName || caseName,
          sceneDesc: st.sceneDesc,
          caseSceneDesc: cur.caseSceneDesc ?? st.sceneDesc,
          difficulty: st.difficulty ?? '标准',
          result: st.ending.result,
          title: st.ending.title,
          summary: st.ending.summary,
          turns: st.ending.stats.turnCount,
          clues: st.ending.stats.cluesFound,
          keyClues: st.ending.stats.keyCluesFound,
          history: [...cur.history],
          // 运行数据树关联(LC-11):档案可回溯到 CaseInstance/Branch/Run
          caseInstanceId: cur.caseInstanceId ?? undefined,
          branchId: cur.branchId ?? undefined,
          runId: cur.session.runId,
        }
        // 真相随档案一起落盘(结局时才写文件;中途退出/切换场景不留文件)
        if (cur.session.state.caseTruth) {
          entry.truth = cur.session.state.caseTruth
        }
        // 证据发现快照随档案保存(旧档案无此字段;重玩按新局清空)
        entry.evidenceDiscovered = [...(cur.session.state.evidenceDiscovered ?? [])]
        // 图随案存:本局全部场景图一并落盘(每案一文件夹 <案件>/case.json + images/)
        // 写盘成功才标记已归档并加入内存列表(用返回的最终档案:含后端实际 id 与 images 引用);
        // 失败仍打开结局卡片(玩家能看到结局),但不误标已归档——否则刷新后档案列表中不存在,玩家误以为已存档
        const saved = await saveArchiveEntry(entry, cur.sceneImage.allImages)
        const final = saved ?? entry
        flow('archive', saved ? 'ok' : 'failed', { caseName, archiveId: final.id })
        set((s2) => ({
          archive: saved ? [final, ...s2.archive] : s2.archive,
          archived: !!saved,
          endingOpen: true,
          // 写盘失败要提示玩家(否则点「再来一局」init 清空内存,该局记录永久丢失且无感知)
          error: saved ? s2.error : '归档失败:本局记录未能写入磁盘,点「再来一局」将丢失,请重试或检查磁盘。',
        }))
      }
    }
    // 场景配图:生图开关开着时,为新场景(兜底场景名)或 AI 新描写的画面
    // (add_scene_image 登记的 scenePrompt)异步生成插画;按完整 prompt 去重,不阻塞回合
    // phase 含 ended:指控回合 AI 调 add_scene_image 可为「后日谈」配一张图(社交失败无指控
    // 调用则 scenePrompt 为空 + 场景没变,不会误触发)
    const img = useGameStore.getState().sceneImage
    if (img.enabled && (st.phase === 'playing' || st.phase === 'final-call' || st.phase === 'ended') && st.sceneName && img.status !== 'loading') {
      const sp = st.scenePrompt
      // 有 AI 描述 → 用描述生图;无描述且场景变化 → 兜底用场景名;
      // 无描述且场景没变 → 不触发(防止兜底用通用场景名覆盖 AI 精绘图并多烧一次额度)
      const sceneChanged = img.scene !== st.sceneName
      const prompt = sp ? `${img.style} ${sp}` : sceneChanged ? `${img.style} 场景:${st.sceneName}` : null
      if (prompt && img.prompt !== prompt) {
        void useGameStore.getState().requestSceneImage(st.sceneName, prompt)
        // 消费 AI 描述,避免下回合用旧描述重复触发(残余也由 clearTurnFlags 清)
        if (sp) s.session.state = { ...s.session.state, scenePrompt: '' }
      }
    }
    set(() => ({ busy: false, streamText: '' }))
  } catch (e) {
    set(() => ({ busy: false, streamText: '', error: e instanceof Error ? e.message : String(e) }))
  }
}

type StoreSet = (fn: (s: GameStore) => Partial<GameStore>) => void

/**
 * 真相已确认后的共同落地下半段:建案 → scene/truth 快照 → RunManifest → 彩蛋池 → 开场 → opening 快照。
 * createdCase 由调用方持有:开场失败时用于删除刚创建的案件(事务回滚)。
 */
async function completeTruthSetup(
  set: StoreSet,
  session: GameSession,
  difficulty: Difficulty,
  list: ArchiveEntry[],
  callbacks: StreamCallbacks,
  createdCase?: { id: string | null },
): Promise<GameState> {
  // 建立案件实体与原始分支:后续每个回合的 Checkpoint 都挂在这里
  if (session.state.caseTruth) {
    const rec = checkpointStore.createCase({ caseName: session.state.caseName || session.state.sceneName || '未命名案件', caseTruth: session.state.caseTruth, runId: session.runId })
    if (createdCase) createdCase.id = rec.caseInstanceId
    set(() => ({ caseInstanceId: rec.caseInstanceId, branchId: rec.branches[0].branchId, caseSceneDesc: session.state.sceneDesc }))
    checkpointStore.attachRunManifest(rec.caseInstanceId, rec.branches[0].branchId, session.runId, makeRunManifest(session.runId, session.state.caseTruth))
    // LC-09:补 scene / truth 快照,让案件版本树覆盖开局前两个关键阶段
    if (pendingSceneSnapshot) {
      const sceneCp = createCheckpoint({
        caseInstanceId: rec.caseInstanceId, branchId: rec.branches[0].branchId, runId: session.runId,
        kind: 'scene', turnNumber: 0, state: pendingSceneSnapshot.state,
        messages: snapshotMessages(pendingSceneSnapshot.messages), narrativeMemory: null,
      })
      checkpointStore.appendCheckpoint(rec.caseInstanceId, rec.branches[0].branchId, session.runId, sceneCp)
    }
    const truthCp = createCheckpoint({
      caseInstanceId: rec.caseInstanceId, branchId: rec.branches[0].branchId, runId: session.runId,
      kind: 'truth', turnNumber: 0, state: session.state,
      messages: snapshotMessages(session.messages), narrativeMemory: session.narrativeMemory ?? null,
    })
    checkpointStore.appendCheckpoint(rec.caseInstanceId, rec.branches[0].branchId, session.runId, truthCp)
  }
  // 完整版彩蛋:候选池注入游戏回合上下文(正文层客串,不污染真相结构)
  session.easterEggPool = buildEasterEggs(list)
  // 正式开局(真相已入 session.state,导演备忘录自动注入)
  await startGame(session, difficulty, callbacks)
  flow('opening', 'done', { phase: session.state.phase })
  const active = useGameStore.getState()
  if (active.caseInstanceId && active.branchId) {
    const cp = createCheckpoint({
      caseInstanceId: active.caseInstanceId, branchId: active.branchId, runId: session.runId,
      kind: 'opening', turnNumber: session.state.turnCount, state: session.state,
      messages: snapshotMessages(session.messages), narrativeMemory: session.narrativeMemory ?? null,
    })
    checkpointStore.appendCheckpoint(active.caseInstanceId, active.branchId, session.runId, cp)
  }
  pendingSceneSnapshot = null
  return session.state
}

export const useGameStore: UseBoundStore<StoreApi<GameStore>> = create<GameStore>((set) => {
  /** 流式回调:思维链/正文增量写入对应流;工具调用记入 turnTools */
  const streamCallbacks = (): StreamCallbacks => ({
    onReasoning: (d) => set((s) => ({ thinkingStream: s.thinkingStream + d })),
    onText: (d) => set((s) => ({ streamText: s.streamText + d })),
    onTools: (tools) => set((s) => ({ turnTools: [...s.turnTools, ...tools.map((t) => t.name)] })),
  })
  /** 真相导演环节只显示思维链,不写入普通回合正文流 */
  const truthStreamCallbacks = (): StreamCallbacks => ({
    onReasoning: (d) => set((s) => ({ thinkingStream: s.thinkingStream + d })),
  })

  return {
    session: newSession(),
    busy: false,
    error: null,
    history: [],
    archive: [], // 异步从本地文件加载(见 loadArchive)
    archived: false,
    endingOpen: false,
    uiMode: localStorage.getItem('mystery-ui-mode') === 'classic' ? 'classic' : 'v2',
    theme: localStorage.getItem('mystery-theme') === 'light' ? 'light' : 'dark',
    pendingDifficulty: null,
    caseInstanceId: null,
    branchId: null,
    caseSceneDesc: null,
    thinkingStream: '',
    streamText: '',
    turnTools: [],
    /** 外观默认:明暗 0(原图无损),卡片透明度 0.7 */
    wallpaper: {
      list: [],
      active: null,
      activeUrl: null,
      darkness: Number(localStorage.getItem('mystery-wallpaper-darkness') ?? 0),
      cardAlpha: Number(localStorage.getItem('mystery-card-alpha') ?? 0.7),
    },
    /** 场景配图默认:开关关(防悄悄烧额度),玩家在外观设置手动打开 */
    sceneImage: {
      enabled: localStorage.getItem('mystery-scene-image') === '1',
      status: 'idle',
      url: null,
      scene: '',
      prompt: '',
      message: null,
      allImages: [],
      style: localStorage.getItem('mystery-scene-style') ?? DEFAULT_IMAGE_STYLE,
      gen: (() => {
        try {
          return { ...DEFAULT_IMAGE_GEN, ...(JSON.parse(localStorage.getItem('mystery-image-gen') ?? '{}') ?? {}) }
        } catch {
          return { ...DEFAULT_IMAGE_GEN }
        }
      })(),
    },

    /** 启动/再来一局:清空旧回放与游玩记录,请求三个场景选项(注入历史案件防同质化) */
    init() {
      // busy 防护:Ending「再来一局」按钮无 disabled,不防护会并发双开局
      // (init 是唯一不查 busy 的引擎入口,其余动作都先判 busy)
      if (useGameStore.getState().busy) return Promise.resolve()
      // 新一局:重建 session(清空旧局消息历史,防止旧案内容泄漏进新局上下文;
      // set_scene_options 只重置 state 不动 messages)
      clearTruthPauseSnapshot()
      set(() => ({ history: [], archived: false, endingOpen: false, session: newSession(), caseInstanceId: null, branchId: null, caseSceneDesc: null }))
      void logClear()
      return wrap(set, async (s) => {
        // 刷新本地档案(迁移已由 loadArchive 完成),供防同质化注入最新列表
        const list = await getArchive()
        set(() => ({ archive: list }))
        await requestSceneOptions(s.session, buildHistoryTopics(list), streamCallbacks())
        return s.session.state
      })
    },

    /** 加载本地档案库(App 挂载时调用):先迁移旧 localStorage 数据,再读文件 */
    async loadArchive() {
      await migrateLegacyArchive()
      const list = await getArchive()
      set(() => ({ archive: list }))
    },

    /** 删除一条档案:先删本地文件,成功后才更新 UI(失败保持原状) */
    removeArchiveEntry(id: string) {
      void deleteArchiveEntry(id).then((ok) => {
        if (ok) set((s2) => ({ archive: s2.archive.filter((a) => a.id !== id) }))
      })
    },

    /** 挂载时加载壁纸库(列表 + 当前壁纸原图 + localStorage 明暗/透明度) */
    async loadWallpapers() {
      try {
        const list = (await (await fetch('/api/wallpapers')).json()) as Array<{ id: string; name: string; date: string; thumb: string }>
        const active = localStorage.getItem('mystery-wallpaper-active')
        let activeUrl: string | null = null
        if (active && list.some((w) => w.id === active)) {
          const img = (await (await fetch(`/api/wallpapers?action=image&id=${active}`)).json()) as { exists: boolean; data?: string }
          if (img.exists && img.data) activeUrl = img.data
        }
        set((s) => ({
          wallpaper: {
            ...s.wallpaper,
            list,
            active: activeUrl ? active : null,
            activeUrl: activeUrl ?? null,
          },
        }))
      } catch {
        /* 壁纸读取失败不影响游戏 */
      }
    },

    /** 上传新壁纸(原图+缩略图),自动设为当前并加载 */
    async uploadWallpaper(data: string, thumb: string) {
      const r = await fetch('/api/wallpapers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data, thumb }),
      })
      if (!r.ok) throw new Error('壁纸保存失败')
      const { id } = (await r.json()) as { id: string }
      localStorage.setItem('mystery-wallpaper-active', id)
      await useGameStore.getState().loadWallpapers()
    },

    /** 切换当前壁纸 */
    async setActiveWallpaper(id: string) {
      const img = (await (await fetch(`/api/wallpapers?action=image&id=${id}`)).json()) as { exists: boolean; data?: string }
      if (!img.exists || !img.data) throw new Error('壁纸不存在')
      localStorage.setItem('mystery-wallpaper-active', id)
      set((s) => ({ wallpaper: { ...s.wallpaper, active: id, activeUrl: img.data ?? null } }))
    },

    /** 删除壁纸(若删的是当前壁纸则恢复默认);失败抛错由 UI catch 提示 */
    async deleteWallpaper(id: string) {
      const res = await fetch(`/api/wallpapers?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('壁纸删除失败')
      const cur = useGameStore.getState().wallpaper
      if (cur.active === id) {
        localStorage.removeItem('mystery-wallpaper-active')
        set((s) => ({ wallpaper: { ...s.wallpaper, active: null, activeUrl: null } }))
      }
      await useGameStore.getState().loadWallpapers()
    },

    /** 实时调背景明暗(预览用;写入 localStorage) */
    setWallpaperDarkness(d: number) {
      localStorage.setItem('mystery-wallpaper-darkness', String(d))
      set((s) => ({ wallpaper: { ...s.wallpaper, darkness: d } }))
    },

    /** 实时调卡片透明度(预览用;写入 localStorage) */
    setCardAlpha(a: number) {
      localStorage.setItem('mystery-card-alpha', String(a))
      set((s) => ({ wallpaper: { ...s.wallpaper, cardAlpha: a } }))
    },

    /** 打开/关闭场景配图(localStorage 持久化,默认关) */
    setSceneImageEnabled(on: boolean) {
      localStorage.setItem('mystery-scene-image', on ? '1' : '0')
      set((s) => ({ sceneImage: { ...s.sceneImage, enabled: on } }))
    },

    /** 设置生图风格前缀(外观设置输入框,实时持久化;拼在每个场景描述前影响画风) */
    setSceneImageStyle(style: string) {
      localStorage.setItem('mystery-scene-style', style)
      set((s) => ({ sceneImage: { ...s.sceneImage, style } }))
    },

    /** 设置生图服务接入配置(外观设置「生图服务」面板,持久化) */
    setImageGen(gen: ImageGenConfig) {
      localStorage.setItem('mystery-image-gen', JSON.stringify(gen))
      set((s) => ({ sceneImage: { ...s.sceneImage, gen } }))
    },

    /**
     * 为指定(或当前)场景请求插图:AI 描述优先,无描述时用场景名兜底
     * - 按完整 prompt 去重(同描述生成过则跳过;切场景/AI 新描述都会让 prompt 变化)
     * - 期间 prompt 变化时旧结果作废(返回后校验 prompt 防并发覆盖)
     * - 失败转 error 状态,UI 显示「点击重试」(重试需 force 强制重发)
     */
    async requestSceneImage(sceneArg?: string, promptArg?: string, force = false) {
      const { session, sceneImage } = useGameStore.getState()
      const scene = sceneArg ?? session.state.sceneName
      if (!scene) return
      const prompt = promptArg ?? `${sceneImage.style} 场景:${scene}`
      if (!force && sceneImage.prompt === prompt && sceneImage.status === 'done' && sceneImage.url) return
      set((s) => ({ sceneImage: { ...s.sceneImage, status: 'loading', scene, prompt, url: null, message: null } }))
      try {
        const res = await fetch('/api/image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt, gen: sceneImage.gen }),
        })
        const data = (await res.json().catch(() => null)) as { ok?: boolean; data?: string; error?: string } | null
        // 生图耗时长,期间描述/场景可能已变:只接受当前 prompt 的结果,否则丢弃
        if (useGameStore.getState().sceneImage.prompt !== prompt) return
        const url = data?.ok && data.data ? data.data : null
        if (url) {
          // 原图可能数 MB(qwen-image 高清 PNG),先压成小图再存;压缩耗时也可能变,再校验一次
          const small = await compressDataUrl(url)
          if (useGameStore.getState().sceneImage.prompt !== prompt) return
          // 追加到本局图缓存(不覆盖:换模型/同场景多次配图都保留,结局随案存)
          set((s) => ({
            sceneImage: {
              ...s.sceneImage,
              status: 'done',
              url: small,
              allImages: [...s.sceneImage.allImages, { scene, data: small }],
            },
          }))
        } else {
          set((s) => ({ sceneImage: { ...s.sceneImage, status: 'error', message: data?.error ?? '生图失败' } }))
        }
      } catch (e) {
        if (useGameStore.getState().sceneImage.prompt !== prompt) return
        set((s) => ({ sceneImage: { ...s.sceneImage, status: 'error', message: e instanceof Error ? e.message : String(e) } }))
      }
    },

    /**
     * 玩家选择场景:直接进入难度选择(不调 AI,防连点、防重复生成)
     * 选完难度后,AI 一次性根据「剧情+难度」生成开局。
     */
    chooseScene(index: number) {
      const s = useGameStore.getState()
      if (s.busy) return
      const scene = s.session.state.sceneOptions[index - 1]
      if (scene) {
        s.session.state = { ...s.session.state, caseName: scene.name, sceneName: scene.name, sceneDesc: scene.desc }
      }
      // 选新剧情=新局准备:清掉上一局的场景图与本局图缓存(避免开局正文顶部残留旧图)
      set(() => ({
        sceneImage: { ...useGameStore.getState().sceneImage, status: 'idle', url: null, scene: '', message: null, allImages: [] },
      }))
      enterDifficultySelect(s.session)
      flow('scene_select', 'selected', { caseName: scene?.name ?? '', sceneName: scene?.name ?? '' })
      pendingSceneSnapshot = { state: cloneGameState(s.session.state), messages: s.session.messages.slice() }
      set(() => ({}))
    },

    /** 返回重选剧情(纯流程切换,无副作用) */
    backToSceneSelect() {
      const s = useGameStore.getState()
      if (s.busy) return
      backToSceneSelect(s.session)
      set(() => ({}))
    },

    /**
     * 玩家选择难度后:先真相预生成(导演本,防中途改设定),再一次性开局
     * 真相生成失败:抛 TruthError(文案已分类:网络/API/内容),UI 显示 + 重试按钮
     * HumanGate 暂停:保存可刷新恢复的快照,进入 TruthGateModal,不继续开局
     */
    chooseDifficulty(d: Difficulty) {
      if (useGameStore.getState().busy) return Promise.resolve()
      set(() => ({ pendingDifficulty: d }))
      const before = snapshotSession(useGameStore.getState().session)
      const createdCase: { id: string | null } = { id: null }
      flow('difficulty_select', 'selected', { difficulty: d })
      return wrap(set, async (s) => {
        flow('truth_generate', 'start', { difficulty: d })
        // 1. 真相预生成(带历史案件套路提示防同质化)
        // 真相只入内存(导演备忘录来源),落盘推迟到结局归档——中途退出不留文件
        // 真相生成属导演环节:思维链正常流式显示,但不计入回合工具记录
        const list = useGameStore.getState().archive
        try {
          await generateTruth(s.session, d, buildHistoryTopics(list), truthStreamCallbacks())
        } catch (e) {
          if (!s.session.pipelinePause) {
            // 真相失败:恢复 AP/场景/caseTruth/messages,避免半成品进入下一次重试(LC-15)
            restoreSession(s.session, before)
            throw e
          }
          // 人类闸门暂停是正常等待态,不是生成失败;快照供刷新后恢复。
          saveTruthPauseSnapshot(s.session)
          return s.session.state
        }
        flow('truth_generated', 'ok')
        try {
          return await completeTruthSetup(set, s.session, d, list, streamCallbacks(), createdCase)
        } catch (e) {
          // 开场失败:回滚到选难度前,并删除刚创建的 CaseInstance(LC-15)
          restoreSession(s.session, before)
          if (createdCase.id) checkpointStore.removeCase(createdCase.id)
          set(() => ({ caseInstanceId: null, branchId: null, caseSceneDesc: null }))
          throw e
        }
      }).finally(() => {
        // 开局成功(playing)后清除待重试难度;失败/暂停保留,供错误栏与恢复复用
        if (useGameStore.getState().session.state.phase === 'playing') {
          set(() => ({ pendingDifficulty: null }))
        }
      })
    },

    /** 确认 HumanGate:恢复真相段,成功后复用 chooseDifficulty 的建案/开场后半段 */
    resumeTruth(decision: HumanGateDecision) {
      const current = useGameStore.getState()
      if (current.busy || !current.session.pipelinePause) return Promise.resolve()
      const runMeta = current.session.pipelinePause.checkpoint.vars.run as { difficulty?: Difficulty } | undefined
      const difficulty = current.pendingDifficulty ?? current.session.state.difficulty ?? runMeta?.difficulty ?? null
      if (!difficulty) {
        set(() => ({ error: '无法恢复真相确认:缺少难度信息' }))
        return Promise.resolve()
      }
      const before = snapshotSession(useGameStore.getState().session)
      const createdCase: { id: string | null } = { id: null }
      return wrap(set, async (s) => {
        try {
          await resumeGenerateTruth(s.session, decision, truthStreamCallbacks())
          await completeTruthSetup(set, s.session, difficulty, useGameStore.getState().archive, streamCallbacks(), createdCase)
          // 完整恢复(建案+开场)成功后才删除快照;开场失败时仍可刷新回到闸门重试。
          clearTruthPauseSnapshot()
          return s.session.state
        } catch (e) {
          // 恢复过程中再次触发 HumanGate:保留新暂停点,不回滚
          if (s.session.pipelinePause) {
            saveTruthPauseSnapshot(s.session)
            return s.session.state
          }
          // 恢复后开场失败:恢复暂停点与状态,删除刚建的 case,让玩家可再次确认
          restoreSession(s.session, before)
          if (createdCase.id) checkpointStore.removeCase(createdCase.id)
          set(() => ({ caseInstanceId: null, branchId: null, caseSceneDesc: null }))
          throw e
        }
      }).finally(() => {
        if (useGameStore.getState().session.state.phase === 'playing') {
          set(() => ({ pendingDifficulty: null }))
        }
      })
    },

    /** 取消真相暂停:清 session/localStorage,phase 保持 difficulty-select */
    cancelTruthPause() {
      clearTruthPauseSnapshot()
      set((s) => ({
        session: { ...s.session, pipelinePause: undefined },
        error: null,
      }))
    },

    /** App 挂载时恢复刷新前的真相暂停;损坏/过期快照由协议层清理 */
    restoreTruthPause() {
      const snapshot = loadTruthPauseSnapshot()
      if (!snapshot) return false
      const runMeta = snapshot.checkpoint.vars.run as { difficulty?: Difficulty } | undefined
      const difficulty = snapshot.state.difficulty ?? runMeta?.difficulty ?? null
      set((s) => ({
        session: {
          ...s.session,
          state: cloneGameState(snapshot.state),
          messages: snapshot.messages,
          runId: snapshot.runId,
          msgLogged: 0,
          turnSeq: snapshot.turnSeq,
          pipelinePause: { checkpoint: snapshot.checkpoint, gate: snapshot.gate },
          evidenceSnapshot: undefined,
          narrativeMemory: undefined,
        },
        pendingDifficulty: difficulty,
        busy: false,
        error: null,
        history: [],
        archived: false,
        endingOpen: false,
        caseInstanceId: null,
        branchId: null,
        caseSceneDesc: snapshot.state.sceneDesc,
      }))
      return true
    },

    /** 常规行动(选项/自由行动)——busy 时直接忽略,防连点 */
    act(text: string) {
      if (useGameStore.getState().busy) return Promise.resolve()
      const task = wrap(set, async (s) => {
        await playerAction(s.session, text, streamCallbacks())
        return s.session.state
      }, 'turn')
      void task.finally(() => flow('turn', useGameStore.getState().error ? 'failed' : 'end', { action: text, phase: useGameStore.getState().session.state.phase }))
      return task
    },

    /** 提交推理(AI 验证反馈,0 AP) */
    submitHypothesis(hypothesis: string) {
      if (useGameStore.getState().busy) return Promise.resolve()
      const task = wrap(set, async (s) => {
        await mindPalaceSubmit(s.session, hypothesis, streamCallbacks())
        return s.session.state
      }, 'reasoning')
      void task.finally(() => flow('reasoning', useGameStore.getState().error ? 'failed' : 'end', { mode: useGameStore.getState().session.state.mindPalace.mode }))
      return task
    },

    /** 一次判定调用:理解玩家主张 + 判定;只返回结果,不改状态 */
    async prepareAccusation(text: string, attachedEvidenceIds: string[] = []): Promise<ClaimReview> {
      const s = useGameStore.getState()
      if (s.busy) {
        return { rawText: text, targetText: '', conclusionText: '', citedEvidenceIds: [], unmappedQuotes: [text], success: false, reason: '正在处理中', targetMatched: false, conclusionMatched: false, evidenceMatched: false, citedClueIds: [], confidence: 0, decidedBy: 'judgment-engine' }
      }
      flow('judge_claim', 'start', { claim: text.slice(0, 200) })
      set(() => ({ busy: true, error: null }))
      try {
        const review = await judgeClaim(s.session, text, streamCallbacks(), attachedEvidenceIds)
        flow('judge_claim', 'end', { success: review.success, confidence: review.confidence })
        return review
      } catch (e) {
        flow('judge_claim', 'failed')
        throw e
      } finally {
        set(() => ({ busy: false }))
      }
    },

    /** 从历史快照新建分支并恢复该时刻 */
    branchFromCheckpoint(checkpointId: string) {
      const cp = checkpointStore.findCheckpoint(checkpointId)
      if (!cp) return
      const branch = checkpointStore.forkBranch({ caseInstanceId: cp.caseInstanceId, checkpointId, title: '从回合 ' + cp.turnNumber + ' 分支' })
      const runId = branch.runs[0].runId
      checkpointStore.attachRunManifest(cp.caseInstanceId, branch.branchId, runId, makeRunManifest(runId, cp.state.caseTruth))
      const messages: LlmMessage[] = cp.messages.map((m) => ({
        role: m.role,
        content: m.content,
        tool_calls: m.toolCalls?.map((t, i) => ({ id: 'restored-' + i, type: 'function' as const, function: { name: t.name, arguments: JSON.stringify(t.args) } })),
      }))
      const history: TurnEntry[] = []
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i]
        if (m.role !== 'user') continue
        const body = messages.slice(i + 1).find((x) => x.role === 'assistant')?.content ?? ''
        if (body) history.push({ turn: history.length + 1, action: String(m.content ?? '').replace(/^【行动】玩家:/, ''), text: body, reward: null, warning: null })
      }
      set((s) => ({
        session: { ...s.session, state: cloneGameState(cp.state), messages, transcript: transcriptFromMessages(messages), runId, msgLogged: 0, turnSeq: cp.turnNumber, narrativeMemory: cp.narrativeMemory ?? undefined, pipelinePause: undefined, evidenceSnapshot: undefined },
        history,
        archived: false,
        endingOpen: false,
        caseInstanceId: cp.caseInstanceId,
        branchId: branch.branchId,
        error: null,
      }))
      flow('branch', 'created', { checkpointId, turn: cp.turnNumber }, { runId, turnId: useGameStore.getState().session.state.turnId })
    },

    /** 切换到同一案件下已有分支的最新快照 */
    switchBranch(branchId: string) {
      const current = useGameStore.getState()
      if (!current.caseInstanceId) return
      const record = checkpointStore.getCase(current.caseInstanceId)
      const branch = record?.branches.find((b) => b.branchId === branchId)
      if (!branch) return
      const run = branch.runs[branch.runs.length - 1]
      const cp = run?.checkpoints[run.checkpoints.length - 1]
      if (!cp) { set(() => ({ error: '该分支还没有可恢复的快照' })); return }
      const messages: LlmMessage[] = cp.messages.map((m) => ({
        role: m.role,
        content: m.content,
        tool_calls: m.toolCalls?.map((t, i) => ({ id: 'restored-' + i, type: 'function' as const, function: { name: t.name, arguments: JSON.stringify(t.args) } })),
      }))
      const history: TurnEntry[] = []
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i]
        if (m.role !== 'user') continue
        const body = messages.slice(i + 1).find((x) => x.role === 'assistant')?.content ?? ''
        if (body) history.push({ turn: history.length + 1, action: String(m.content ?? '').replace(/^【行动】玩家:/, ''), text: body, reward: null, warning: null })
      }
      set((s) => ({
        session: { ...s.session, state: cloneGameState(cp.state), messages, transcript: transcriptFromMessages(messages), runId: run.runId, msgLogged: 0, turnSeq: cp.turnNumber, narrativeMemory: cp.narrativeMemory ?? undefined, pipelinePause: undefined, evidenceSnapshot: undefined },
        history, archived: false, endingOpen: false, branchId, error: null,
      }))
      flow('branch', 'switched', { branchId }, { runId: run.runId, turnId: useGameStore.getState().session.state.turnId })
    },

    /** 玩家确认判定结果后再写结局 */
    doAccuseReview(review: ClaimReview) {
      if (useGameStore.getState().busy) return Promise.resolve()
      const task = wrap(set, async (s) => {
        await accuseWithClaim(s.session, review, streamCallbacks())
        return s.session.state
      }, 'accuse')
      void task.finally(() => flow('accuse', useGameStore.getState().error ? 'failed' : 'end', { result: useGameStore.getState().session.state.ending?.result ?? null }))
      return task
    },

    /** 最终指控 */
    doAccuse(text: string) {
      if (useGameStore.getState().busy) return Promise.resolve()
      return wrap(set, async (s) => {
        await accuse(s.session, text, streamCallbacks())
        return s.session.state
      }, 'accuse')
    },

    /** 切换场景 */
    doSwitchScene() {
      if (useGameStore.getState().busy) return Promise.resolve()
      return wrap(set, async (s) => {
        const previousState = s.session.state
        const previousRunId = s.session.runId
        const previousTurnSeq = s.session.turnSeq
        const newRunId = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
        const active = useGameStore.getState()
        // 先补新 RunRecord,再让引擎用新 runId 生成 turnId/Trace;否则 call 与 turn 会落在两个 Run
        if (active.caseInstanceId && active.branchId) checkpointStore.ensureRun(active.caseInstanceId, active.branchId, newRunId)
        s.session.runId = newRunId
        s.session.turnSeq = 0
        try {
          await switchScene(s.session, streamCallbacks())
        } catch (e) {
          s.session.state = previousState
          s.session.runId = previousRunId
          s.session.turnSeq = previousTurnSeq
          throw e
        }
        // 切换成功后再清空旧局消息与 transcript;旧局正文/结局不能泄漏进新场景
        s.session.messages = []
        s.session.transcript = []
        if (active.caseInstanceId && active.branchId) {
          const cp = createCheckpoint({
            caseInstanceId: active.caseInstanceId,
            branchId: active.branchId,
            runId: newRunId,
            kind: 'scene',
            turnNumber: 0,
            state: s.session.state,
            messages: [],
          })
          checkpointStore.appendCheckpoint(active.caseInstanceId, active.branchId, newRunId, cp)
        }
        flow('scene_switch', 'ok', { fromRun: previousRunId, toRun: newRunId }, { runId: newRunId, turnId: s.session.state.turnId, turn: 0 })
        set(() => ({ history: [], archived: false, endingOpen: false }))
        return s.session.state
      })
    },

    /** 同案重玩:复用档案的真相/场景/难度,跳过真相生成,AI 基于同一真相重新演绎开局 */
    async replayArchive(entry: ArchiveEntry) {
      if (useGameStore.getState().busy) return Promise.resolve()
      if (!entry.truth) return Promise.resolve() // 无真相的旧档案无法重玩
      // 新局:重建 session,预置真相(caseTruth)复用而非重新生成
      const sess = newSession()
      sess.state = {
        ...sess.state,
        phase: 'playing' as const,
        caseName: entry.caseName ?? entry.sceneName,
        // 重玩从案件原始地点开始,而不是上次结局地点
        sceneName: entry.caseName ?? entry.sceneName,
        sceneDesc: entry.caseSceneDesc ?? entry.sceneDesc ?? '',
        difficulty: entry.difficulty as Difficulty,
        caseTruth: entry.truth,
        // 同案重玩 = 新一局:证据重新发现(档案里的 evidenceDiscovered 仅作审计)
        evidenceDiscovered: [],
        lastJudgment: null,
      }
      const rec = checkpointStore.createCase({ caseName: entry.caseName ?? entry.sceneName, caseTruth: entry.truth, runId: sess.runId })
      checkpointStore.attachRunManifest(rec.caseInstanceId, rec.branches[0].branchId, sess.runId, makeRunManifest(sess.runId, entry.truth))
      set(() => ({ history: [], archived: false, endingOpen: false, pendingDifficulty: null, session: sess, caseInstanceId: rec.caseInstanceId, branchId: rec.branches[0].branchId, caseSceneDesc: sess.state.sceneDesc }))
      return wrap(set, async (s) => {
        // startGame 只写开局正文(导演备忘录来自已预置的 caseTruth),不再生成真相
        await startGame(s.session, entry.difficulty as Difficulty, streamCallbacks())
        const cp = createCheckpoint({
          caseInstanceId: rec.caseInstanceId, branchId: rec.branches[0].branchId, runId: s.session.runId,
          kind: 'opening', turnNumber: s.session.state.turnCount, state: s.session.state,
          messages: snapshotMessages(s.session.messages), narrativeMemory: s.session.narrativeMemory ?? null,
        })
        checkpointStore.appendCheckpoint(rec.caseInstanceId, rec.branches[0].branchId, s.session.runId, cp)
        return s.session.state
      })
    },

    clearError() {
      set(() => ({ error: null }))
    },

    setEndingOpen(open: boolean) {
      set(() => ({ endingOpen: open }))
    },
    /** 切换界面模式:只影响渲染壳,不触碰引擎会话/回放/存档 */
    setTheme(theme: 'dark' | 'light') {
      localStorage.setItem('mystery-theme', theme)
      if (typeof document !== 'undefined') document.documentElement.dataset.theme = theme
      set(() => ({ theme }))
    },

    setUiMode(mode: 'classic' | 'v2') {
      localStorage.setItem('mystery-ui-mode', mode)
      set(() => ({ uiMode: mode }))
    },
  }
})

/** 便捷派生:当前游戏状态 */
export const selectState = (s: GameStore): GameState => s.session.state


// 启动时应用已保存的主题(SSR/Node 测试无 document 时跳过)
if (typeof document !== 'undefined') {
  document.documentElement.dataset.theme = localStorage.getItem('mystery-theme') === 'light' ? 'light' : 'dark'
}
