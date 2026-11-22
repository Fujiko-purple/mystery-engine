/**
 * 内容文件名（约束包 / 提示词版本）的前端清洗：与服务端 `validContentId` 同一条规则。
 *
 * 服务端只接受「字母（含中文）/ 数字 / 空格 / _ / -」，1–80 个字符，且不能是 CON / NUL 这类 Windows 保留名。
 * 以前前端只去掉 Windows 非法字符，「悬疑·都市」「测试（新）」「turn-protocol (1)」这类名字会被服务端拒绝，
 * 面板只显示「保存失败」不给原因。现在先在前端换成合法名字，用户写的显示名照样保留在文件内容里。
 */

const CONTENT_ID_RULE = /^[\p{L}\p{N}_\- ]{1,80}$/u
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i

/** 与服务端 validContentId 完全一致。 */
export function isValidContentId(id: string): boolean {
  return CONTENT_ID_RULE.test(id) && !WINDOWS_RESERVED_NAME.test(id.trim())
}

/**
 * 把任意名字换成合法的内容文件名：不合规字符（中文标点、emoji、括号、点号…）换成 `-`，
 * 空白换成 `-`，连续 `-` 合并，首尾的 `-` 去掉，按码点截到 maxLength；清洗完为空就用 fallback，
 * 撞上保留名就加 `-1`。
 */
export function toContentId(name: string, fallback: string, maxLength = 60): string {
  const cleaned = Array.from(String(name))
    .map((char) => /[\p{L}\p{N}_-]/u.test(char) ? char : '-')
    .join('')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
  let id = Array.from(cleaned).slice(0, Math.max(1, maxLength)).join('').replace(/-+$/g, '')
  if (!id) id = fallback
  if (WINDOWS_RESERVED_NAME.test(id)) id = id + '-1'
  return id
}

/** 已有同名时依次加 `-2`、`-3`…；`except` 是「自己」的旧名（改名时不算撞名）。 */
export function uniqueContentId(base: string, existing: readonly string[], except = ''): string {
  const taken = (id: string): boolean => existing.some((item) => item === id && item !== except)
  if (!taken(base)) return base
  let index = 2
  while (taken(base + '-' + index)) index++
  return base + '-' + index
}
