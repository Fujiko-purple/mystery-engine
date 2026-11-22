/**
 * 懒加载分包的失败兜底：ErrorBoundary + 「重试」。
 *
 * 弹层（档案 / 结局 / 设置 / 过程面板…）都是启动就常驻挂载的 React.lazy 组件。分包请求失败时，
 * 以前没有任何 ErrorBoundary，React 19 会把整个根节点卸掉——整页白屏；而且 React.lazy 会记住失败结果，
 * 服务恢复了也打不开。现在：
 * - 失败只影响这一个弹层，界面右下角出现一张小卡「界面模块没加载出来 · 重试 / 刷新页面」；
 * - 点「重试」：所有加载失败的弹层一起重新 import（lazy-ui 不缓存失败的 Promise，这里换一个新的 lazy 实例）。
 */
import { Component, lazy, Suspense, useMemo, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react'

const RETRY_EVENT = 'ui-chunk-retry'

interface BoundaryProps {
  label: string
  onRetry: () => void
  children: ReactNode
}

interface BoundaryState {
  error: Error | null
}

class ChunkErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[ui] 界面模块「' + this.props.label + '」加载失败：', error, info.componentStack)
  }

  componentDidMount(): void {
    window.addEventListener(RETRY_EVENT, this.retryIfFailed)
  }

  componentWillUnmount(): void {
    window.removeEventListener(RETRY_EVENT, this.retryIfFailed)
  }

  /** 只有失败的这些才重来；正常的弹层不重挂（否则开着的弹窗会丢状态）。 */
  retryIfFailed = (): void => {
    if (!this.state.error) return
    this.setState({ error: null })
    this.props.onRetry()
  }

  render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div
        role="alert"
        data-chunk-error={this.props.label}
        className="fixed bottom-4 right-4 z-[90] w-[min(360px,calc(100vw-2rem))] rounded-xl border border-red-500/40 bg-slate-950/95 px-3.5 py-2.5 text-[12px] leading-5 text-red-200 shadow-2xl backdrop-blur"
      >
        <p className="font-semibold">界面模块「{this.props.label}」没加载出来</p>
        <p className="mt-0.5 break-words text-red-200/80">{error.message || '分包请求失败'}</p>
        <p className="mt-0.5 text-[11px] text-red-200/60">存档没有受影响。通常是开发服务器正在重新构建或网络断了一下。</p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(RETRY_EVENT))}
            className="rounded-md border border-red-400/40 px-2.5 py-1 text-[11px] text-red-100 hover:bg-red-500/15"
          >
            重试
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md border border-slate-600 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800/60"
          >
            刷新页面
          </button>
        </div>
      </div>
    )
  }
}

/** 组件函数类型（props 用 any 接，真正的 props 由下面的 PropsOf 从工厂返回值里取）。 */
type AnyComponent = (props: any) => ReactNode

/** 从组件函数类型取出 props 类型；组件是普通函数组件时才有值。 */
type PropsOf<C> = C extends (props: infer P) => unknown ? P : never

/**
 * 代替 `React.lazy(factory)`：返回的组件自带 ErrorBoundary 和 Suspense；
 * 重试时换一个新的 lazy 实例（React.lazy 会记住失败结果，不换实例永远是失败）。
 */
export function lazyWithRetry<C extends AnyComponent>(
  // 直接接「组件工厂」而不是 ComponentType<P>：ComponentType 是联合类型，
  // TS 从「函数 -> 联合」推 P 会推成 never，调用点会全部报 ComponentType<never> 不兼容。
  factory: () => Promise<{ default: C }>,
  label: string,
): ComponentType<PropsOf<C>> {
  type P = PropsOf<C>
  function RetryableLazy(props: P) {
    const [attempt, setAttempt] = useState(0)
    const Lazy = useMemo(() => lazy(factory) as unknown as ComponentType<P>, [attempt])
    return (
      <ChunkErrorBoundary label={label} onRetry={() => setAttempt((value) => value + 1)}>
        <Suspense fallback={null}>
          <Lazy {...props} />
        </Suspense>
      </ChunkErrorBoundary>
    )
  }
  return RetryableLazy
}
