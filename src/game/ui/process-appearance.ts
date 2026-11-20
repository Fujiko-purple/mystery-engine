import type { ProcessEntry } from '../store'

/**
 * 过程记录的外观注册表。
 *
 * 之前「运行中 / 完成 / 失败 / 已停止」的颜色分别散落在 ProcessPanel、
 * ProcessTraceDetails、Game 的 pending 气泡里，改一处很容易漏；这里集中定义，
 * 所有过程相关 UI 只查表，不再各写一套三元表达式。
 */
export type ProcessStatus = ProcessEntry['status']

export interface ProcessStatusAppearance {
  /** 状态胶囊文字 / 一般状态标签。 */
  label: string
  /** 故事流 pending 气泡上的状态文字（生成失败 / 已停止）。 */
  pendingLabel: string
  /** 状态胶囊 / 小标签。 */
  pill: string
  /** 过程节点圆环；运行中额外带转圈 class。 */
  node: string
  /** 故事流 pending 小圆点。 */
  dot: string
  /** 状态文字颜色。 */
  text: string
  /** 失败/停止时展开区顶部的说明卡。 */
  trace?: {
    label: string
    box: string
    title: string
    text: string
    meta: string
    retry: string
  }
}

export const PROCESS_STATUS: Record<ProcessStatus, ProcessStatusAppearance> = {
  running: {
    label: '进行中',
    pendingLabel: '生成中',
    pill: 'border-violet-400/40 bg-violet-500/10 text-violet-200',
    node: 'process-node-spin border-violet-400/60 text-violet-200',
    dot: 'animate-pulse bg-violet-400',
    text: 'text-violet-300',
  },
  done: {
    label: '完成',
    pendingLabel: '完成',
    pill: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300',
    node: 'border-emerald-400/40 text-emerald-300',
    dot: 'bg-emerald-400/70',
    text: 'text-emerald-300',
  },
  failed: {
    label: '失败',
    pendingLabel: '生成失败',
    pill: 'border-red-400/40 bg-red-500/10 text-red-300',
    node: 'border-red-400/50 text-red-300',
    dot: 'bg-red-400/80',
    text: 'text-red-300',
    trace: {
      label: '调用失败',
      box: 'border-red-500/25 bg-red-500/5 text-red-200',
      title: 'text-red-300',
      text: 'text-red-200/90',
      meta: 'text-red-300/60',
      retry: 'border-red-400/40 text-red-200 hover:bg-red-500/15',
    },
  },
  stopped: {
    label: '已停止',
    pendingLabel: '已停止',
    pill: 'border-amber-400/35 bg-amber-400/10 text-amber-300',
    node: 'border-amber-400/45 text-amber-300',
    dot: 'bg-amber-400/80',
    text: 'text-amber-300',
    trace: {
      label: '调用已停止',
      box: 'border-amber-400/25 bg-amber-400/5 text-amber-100/80',
      title: 'text-amber-300',
      text: 'text-amber-100/70',
      meta: 'text-amber-300/60',
      retry: 'border-amber-400/35 text-amber-200 hover:bg-amber-400/10',
    },
  },
}

/** 旧记录把「玩家取消」记成 failed；统一归一化成 stopped。 */
export function processStatusOf(entry: Pick<ProcessEntry, 'status' | 'error'>): ProcessStatus {
  if (entry.status === 'failed' && entry.error?.includes('已取消')) return 'stopped'
  return entry.status
}

/** 操作标签颜色：换一批 / 重新生成；普通调用用中性色。 */
export const PROCESS_TAG_CLASS: Record<'reroll' | 'regenerate' | 'rewrite', string> = {
  reroll: 'tag-reroll',
  regenerate: 'tag-regenerate',
  rewrite: 'tag-rewrite',
}

export function processTagClass(mode?: 'reroll' | 'regenerate' | 'rewrite'): string {
  return mode ? PROCESS_TAG_CLASS[mode] : 'border-slate-700 text-slate-400'
}

/** 操作类型也落到节点图标颜色上：换一批青色、重新生成品红。 */
export const PROCESS_TAG_ICON_CLASS: Record<'reroll' | 'regenerate' | 'rewrite', string> = {
  reroll: 'tag-reroll-icon',
  regenerate: 'tag-regenerate-icon',
  rewrite: 'tag-rewrite-icon',
}

export function processTagIconClass(mode?: 'reroll' | 'regenerate' | 'rewrite'): string {
  return mode ? PROCESS_TAG_ICON_CLASS[mode] : ''
}