"""把一张方形封面生成 Windows 多尺寸 .ico。

用法:
  python scripts/make-launcher-icon.py <源图> [输出.ico]

源图建议 1024x1024 正方形；脚本会居中裁成 1:1 并生成 16-256 多尺寸。
"""
import sys
from pathlib import Path
from PIL import Image

SIZES = [16, 24, 32, 48, 64, 128, 256]
TARGET = 1024


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path("assets/launcher.ico")
    if not src.exists():
        print("源图不存在:", src)
        return 1
    img = Image.open(src).convert("RGBA")
    side = min(img.size)
    left = (img.width - side) // 2
    top = (img.height - side) // 2
    img = img.crop((left, top, left + side, top + side)).resize((TARGET, TARGET), Image.LANCZOS)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        img.save(out, format="ICO", sizes=[(s, s) for s in SIZES], bitmap_format="bmp")
    except TypeError:
        # 老版本 Pillow 没有 bitmap_format，退回默认
        img.save(out, format="ICO", sizes=[(s, s) for s in SIZES])
    print("已生成", out, "尺寸:", SIZES, "源:", src.name)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
