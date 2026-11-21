/**
 * 品牌图标：侧栏与小标题共用一份。
 * 悬停放大是既定的交互（缩略图 hover:scale-125），改这里两处一起变。
 */
export function BrandMark({ size = 18, rounded = 4, ring = false }: { size?: number; rounded?: number; ring?: boolean }) {
  return (
    <img
      src="/brand.png"
      alt=""
      aria-hidden="true"
      className={'shrink-0 object-cover transition-transform duration-150 hover:scale-125' + (ring ? ' ring-1 ring-[var(--line)]' : '')}
      style={{ width: size, height: size, borderRadius: rounded }}
    />
  )
}
