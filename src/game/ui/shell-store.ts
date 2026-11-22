/**
 * 前端外壳状态：壁纸 / 明暗 / 卡片透明度 / 主题。
 *
 * 从旧版前端外壳状态与动作移植，但不依赖旧 engine/session。
 * 只负责浏览器外壳（localStorage + /api/wallpapers），不参与 游戏状态。
 */

import { create } from 'zustand'
import { readRaw, readRaw as readLocal, removeRaw as removeLocal, writeRaw as writeLocal } from '../runtime/browser-storage'

export type ShellTheme = 'dark' | 'light'

/** 右侧 dock 的面板；null = 收起。 */
export type ShellView = 'lobby' | 'newcase' | 'game'

export type ShellDock = 'case' | 'scene' | 'proc' | null

/** 设置页签（与 SettingsModal 的 SettingsTab 同集合；这里只用来申请打开哪一页）。 */
export type ShellSettingsTab =
  | 'overview'
  | 'prompts'
  | 'appearance'
  | 'archive'
  | 'guide'
  | 'providers'
  | 'routing'
  | 'flow'
  | 'schema'
  | 'constraints'

/** 一次「打开设置并定位页签」的请求；由 HUD 消费，避免大厅与 HUD 互相持有状态。 */
export interface SettingsRequest {
  tab: ShellSettingsTab
  at: number
}

export interface WallpaperItem {
  id: string
  name: string
  date: string
  thumb: string
}

export interface ShellWallpaperState {
  list: WallpaperItem[]
  active: string | null
  activeUrl: string | null
  /** 背景明暗 0=原图无损, 1=全黑 */
  darkness: number
  /** 界面卡片透明度 0.5-1 (1=实心) */
  cardAlpha: number
  /** 背景透明度 0-0.4：数值越大壁纸越明显（0 = 完全看不见壁纸） */
  bgAlpha: number
}

export interface ShellStore {
  theme: ShellTheme
  /** 界面字号缩放，只影响 rem 字体；不改变游戏数据 */
  fontScale: number
  /** 侧栏是否收起（收起后顶栏留「展开」）。 */
  sidebarCollapsed: boolean
  /** 右侧 dock 当前面板；null = 收起。 */
  dock: ShellDock
  /** 右侧 dock 宽度（可拖拽，260–560）。 */
  dockWidth: number
  /** 主区当前视图：大厅 / 新案件 / 对局。 */
  view: ShellView
  wallpaper: ShellWallpaperState
  /** 待处理的设置页签请求；HUD 打开弹窗后清空。 */
  settingsRequest: SettingsRequest | null
  /** 申请打开「案件回顾」：设置里的总档案点击某个已结束分支时使用。 */
  reviewRequest: { caseId: string; branchId: string; at: number } | null
  /** 过程弹层（生成进度卡上的「查看过程」）：放在外壳状态里，避免逐层传 onProcess。 */
  processOpen: boolean

  toggleSidebar(): void
  /** 窄窗口下（侧栏是浮层）收起侧栏：点遮罩 / 选中分支后调用；不写回设置。宽窗口下什么都不做。 */
  collapseOverlaySidebar(): void
  setDock(dock: ShellDock): void
  setDockWidth(width: number): void
  setView(view: ShellView): void
  openSettings(tab: ShellSettingsTab): void
  consumeSettingsRequest(): void
  requestReview(caseId: string, branchId: string): void
  consumeReview(): void
  openProcess(): void
  closeProcess(): void

  loadWallpapers(): Promise<void>
  uploadWallpaper(data: string, thumb: string): Promise<void>
  setActiveWallpaper(id: string): Promise<void>
  deleteWallpaper(id: string): Promise<void>
  setWallpaperDarkness(darkness: number): void
  setCardAlpha(alpha: number): void
  setBgAlpha(alpha: number): void
  setTheme(theme: ShellTheme): void
  setFontScale(scale: number): void
}

const THEME_KEY = 'mystery-theme'
const WALLPAPER_ACTIVE_KEY = 'mystery-wallpaper-active'
const WALLPAPER_DARKNESS_KEY = 'mystery-wallpaper-darkness'
const CARD_ALPHA_KEY = 'mystery-card-alpha'
const BG_ALPHA_KEY = 'mystery-bg-alpha'
const FONT_SCALE_KEY = 'mystery-font-scale'
const SIDEBAR_KEY = 'mystery-sidebar-collapsed'
const DOCK_WIDTH_KEY = 'mystery-dock-width'

function readNumber(key: string, fallback: number): number {
  const raw = readRaw(key)
  if (raw === null) return fallback
  const value = Number(raw)
  return Number.isFinite(value) ? value : fallback
}

function applyTheme(theme: ShellTheme): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = theme
  // index.html 的 <html style="color-scheme: dark"> 是内联样式，优先级高于 style.css 里的
  // html[data-theme='light'] { color-scheme: light }：日间主题下原生下拉 / 滑块 / 文件选择仍按暗色绘制。
  // 直接改同一个内联属性。
  document.documentElement.style.colorScheme = theme
}

function clampFontScale(value: number): number {
  return Math.min(1.3, Math.max(0.85, Number.isFinite(value) ? value : 1))
}

function applyFontScale(scale: number): void {
  if (typeof document === 'undefined') return
  document.documentElement.style.fontSize = Math.round(16 * scale) + 'px'
  // 正文 / 气泡按 px 写的字号用这个变量缩放；写在根上，portal 到 body 的弹窗也拿得到
  document.documentElement.style.setProperty('--font-scale', String(scale))
}

/** 窄窗口（< 1024px，侧栏是盖在正文上的浮层）。 */
export function isOverlaySidebarViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(max-width: 1023.98px)').matches
}

const initialTheme: ShellTheme = readLocal(THEME_KEY) === 'light' ? 'light' : 'dark'
const initialFontScale = clampFontScale(readNumber(FONT_SCALE_KEY, 1))
// 窄窗口下侧栏是浮层，默认收起（不写回设置，宽窗口下仍按玩家上次的选择）
const initialSidebarCollapsed = readLocal(SIDEBAR_KEY) === '1' || isOverlaySidebarViewport()
applyTheme(initialTheme)
applyFontScale(initialFontScale)

/** 从 /api/wallpapers 拉取列表与当前壁纸原图；失败时保留现有外观。 */
async function fetchWallpaperList(): Promise<WallpaperItem[]> {
  const response = await fetch('/api/wallpapers')
  if (!response.ok) throw new Error('壁纸列表读取失败')
  const data = (await response.json()) as unknown
  if (!Array.isArray(data)) return []
  return data.map((item) => {
    const raw = item && typeof item === 'object' ? item as Record<string, unknown> : {}
    return {
      id: String(raw.id ?? ''),
      name: String(raw.name ?? ''),
      date: String(raw.date ?? ''),
      thumb: String(raw.thumb ?? ''),
    }
  }).filter((item) => item.id.length > 0)
}

async function fetchWallpaperImage(id: string): Promise<string | null> {
  const response = await fetch('/api/wallpapers?action=image&id=' + encodeURIComponent(id))
  if (!response.ok) throw new Error('壁纸读取失败')
  const data = (await response.json()) as { exists?: unknown; data?: unknown }
  return data.exists === true && typeof data.data === 'string' ? data.data : null
}

export const useShellStore = create<ShellStore>((set, get) => ({
  theme: initialTheme,
  fontScale: initialFontScale,
  sidebarCollapsed: initialSidebarCollapsed,
  dock: null,
  dockWidth: Math.min(560, Math.max(260, readNumber(DOCK_WIDTH_KEY, 300))),
  view: 'lobby',
  wallpaper: {
    list: [],
    active: null,
    activeUrl: null,
    darkness: readNumber(WALLPAPER_DARKNESS_KEY, 0),
    cardAlpha: readNumber(CARD_ALPHA_KEY, 0.7),
    bgAlpha: readNumber(BG_ALPHA_KEY, 0.12),
  },
  settingsRequest: null,
  reviewRequest: null,
  processOpen: false,

  toggleSidebar() {
    const next = !get().sidebarCollapsed
    writeLocal(SIDEBAR_KEY, next ? '1' : '0')
    set({ sidebarCollapsed: next })
  },

  collapseOverlaySidebar() {
    if (get().sidebarCollapsed || !isOverlaySidebarViewport()) return
    set({ sidebarCollapsed: true })
  },

  setDock(dock) {
    set((state) => ({ dock: state.dock === dock ? null : dock }))
  },

  setDockWidth(width) {
    const next = Math.min(560, Math.max(260, Number.isFinite(width) ? width : 300))
    writeLocal(DOCK_WIDTH_KEY, String(next))
    set({ dockWidth: next })
  },

  setView(view) {
    set({ view })
  },

  openSettings(tab) {
    set({ settingsRequest: { tab, at: Date.now() } })
  },

  consumeSettingsRequest() {
    set({ settingsRequest: null })
  },

  requestReview(caseId, branchId) {
    set({ reviewRequest: { caseId, branchId, at: Date.now() } })
  },

  consumeReview() {
    set({ reviewRequest: null })
  },

  openProcess() {
    set({ processOpen: true })
  },

  closeProcess() {
    set({ processOpen: false })
  },

  async loadWallpapers() {
    try {
      const list = await fetchWallpaperList()
      const activeId = readLocal(WALLPAPER_ACTIVE_KEY)
      let activeUrl: string | null = null
      if (activeId && list.some((item) => item.id === activeId)) {
        activeUrl = await fetchWallpaperImage(activeId)
      }
      set((state) => ({
        wallpaper: {
          ...state.wallpaper,
          list,
          active: activeUrl ? activeId : null,
          activeUrl,
        },
      }))
    } catch {
      /* 壁纸读取失败不影响游戏，保留当前外观 */
    }
  },

  async uploadWallpaper(data, thumb) {
    const response = await fetch('/api/wallpapers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data, thumb }),
    })
    if (!response.ok) throw new Error('壁纸保存失败')
    const result = (await response.json()) as { id?: unknown }
    const id = String(result.id ?? '').trim()
    if (!id) throw new Error('壁纸保存失败：缺少 id')
    writeLocal(WALLPAPER_ACTIVE_KEY, id)
    await get().loadWallpapers()
  },

  async setActiveWallpaper(id) {
    const activeUrl = await fetchWallpaperImage(id)
    if (!activeUrl) throw new Error('壁纸不存在')
    writeLocal(WALLPAPER_ACTIVE_KEY, id)
    set((state) => ({
      wallpaper: { ...state.wallpaper, active: id, activeUrl },
    }))
  },

  async deleteWallpaper(id) {
    const response = await fetch('/api/wallpapers?id=' + encodeURIComponent(id), { method: 'DELETE' })
    if (!response.ok) throw new Error('壁纸删除失败')
    if (get().wallpaper.active === id) {
      removeLocal(WALLPAPER_ACTIVE_KEY)
      set((state) => ({
        wallpaper: { ...state.wallpaper, active: null, activeUrl: null },
      }))
    }
    await get().loadWallpapers()
  },

  setWallpaperDarkness(darkness) {
    writeLocal(WALLPAPER_DARKNESS_KEY, String(darkness))
    set((state) => ({ wallpaper: { ...state.wallpaper, darkness } }))
  },

  setBgAlpha(alpha) {
    const next = Math.min(0.4, Math.max(0, Number.isFinite(alpha) ? alpha : 0.12))
    writeLocal(BG_ALPHA_KEY, String(next))
    set((state) => ({ wallpaper: { ...state.wallpaper, bgAlpha: next } }))
  },

  setCardAlpha(alpha) {
    writeLocal(CARD_ALPHA_KEY, String(alpha))
    set((state) => ({ wallpaper: { ...state.wallpaper, cardAlpha: alpha } }))
  },

  setTheme(theme) {
    writeLocal(THEME_KEY, theme)
    applyTheme(theme)
    set({ theme })
  },

  setFontScale(scale) {
    const next = clampFontScale(scale)
    writeLocal(FONT_SCALE_KEY, String(next))
    applyFontScale(next)
    set({ fontScale: next })
  },
}))