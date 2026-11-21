import { useShellStore } from './shell-store'
import { Icon } from '../../ui/Icon'
import { cx } from '../../ui/cx'

/**
 * 「查看过程」的统一入口。
 *
 * 生成进度卡、场景候选页、难度页都用它打开右侧过程记录面板；
 * 之前每个页面各写一份按钮样式，改动容易漏，这里收成一处。
 */
export function ProcessLink({
  label = '查看过程',
  tone = 'quiet',
  className,
  title,
}: {
  label?: string
  /** strong：生成中，按钮更显眼；quiet：静止状态，收在角落。 */
  tone?: 'quiet' | 'strong'
  className?: string
  title?: string
}) {
  const openProcess = useShellStore((s) => s.openProcess)
  return (
    <button
      type="button"
      data-process-link
      onClick={openProcess}
      title={title ?? '打开过程记录：每次模型调用的输入、思考、工具调用与回复'}
      className={cx(
        'inline-flex shrink-0 items-center gap-1 rounded border px-2 py-[3px] text-[10.5px] transition',
        tone === 'strong'
          ? 'border-[var(--line-strong)] text-[var(--text-2)] hover:text-[var(--text)]'
          : 'border-[var(--line)] text-[var(--text-3)] hover:border-[var(--line-strong)] hover:text-[var(--text)]',
        className,
      )}
    >
      <Icon name="scroll" size={11} />
      {label}
    </button>
  )
}
