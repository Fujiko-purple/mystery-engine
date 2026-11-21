import { cx } from '../../ui/cx'
import { Icon, type IconName } from '../../ui/Icon'

/**
 * 全局唯一的「转圈」原语。
 *
 * 过程面板节点、侧栏分支行、生成进度卡、新案件步骤，全部用这一个；
 * 想改颜色/粗细/速度只改这里，不会各处漂移。
 */
export function SpinRing({
  size,
  thickness = 2,
  color = 'rgb(196 181 253)',
  className,
}: {
  /** 像素尺寸；省略时由 className 决定（例如 absolute -inset-[2px] 铺满父容器） */
  size?: number
  thickness?: number
  /** 圆环颜色（顶边透明，靠旋转产生转动感） */
  color?: string
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cx('pointer-events-none inline-block animate-spin rounded-full', className)}
      style={{
        ...(size ? { width: size, height: size } : {}),
        borderWidth: thickness,
        borderStyle: 'solid',
        borderColor: color,
        borderTopColor: 'transparent',
      }}
    />
  )
}

/** 带图标的阶段加载圈：生成进度卡与行动重生成共用。 */
export function LoadingSpinner({ size = 16, icon = 'sparkles' }: { size?: number; icon?: IconName }) {
  return (
    <span className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden="true">
      <SpinRing size={size} thickness={2} color="rgb(167 139 250)" className="absolute inset-0" />
      <Icon name={icon} size={Math.max(10, Math.round(size * 0.4))} className="text-violet-300" />
    </span>
  )
}
