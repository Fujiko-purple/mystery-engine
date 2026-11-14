/**
 * 轻量 className 合并(只过滤假值,不引入 clsx 依赖)
 * v2 组件的条件样式很多,统一用它保持 JSX 可读。
 */
export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}
