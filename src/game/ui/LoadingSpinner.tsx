import { Icon, type IconName } from '../../ui/Icon'

/** 统一的阶段加载圈：生成进度卡和行动重生成共用。 */
export function LoadingSpinner({ size = 16, icon = 'sparkles' }: { size?: number; icon?: IconName }) {
  return (
    <span className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }} aria-hidden="true">
      <span className="absolute inset-0 animate-spin rounded-full border-2 border-violet-400/20 border-t-violet-300" />
      <Icon name={icon} size={Math.max(10, Math.round(size * 0.4))} className="text-violet-300" />
    </span>
  )
}
