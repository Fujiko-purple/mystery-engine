/**
 * 内联思考分流。
 *
 * 有些模型 / 中转把思考直接写在正文里（`<think>…</think>`、`<thought>…</thought>`），
 * 例如本地 vLLM / Ollama 没开 reasoning parser、部分 R1 / QwQ 中转。思考里常常带着导演视角的真相，
 * 绝不能流进故事、transcript、后日谈，也不能参与审查结论的判定。
 *
 * - `createInlineThinkingSplitter`：流式状态机，标签可能被拆在两个 delta 里（`<thi` + `nk>`），
 *   遇到「可能是标签开头」的尾巴先扣住，等下一个 delta 再决定；正文里合法出现的 `<` 照常放行。
 * - `splitInlineThinking`：一次性分流（非流式响应 / 兜底）。
 * - `stripInlineThinking`：只要正文（format-contracts 的校验器兜底用）。
 *
 * 纯函数，零依赖；llm-http 的流式与非流式解析、format-contracts 的校验器共用。
 */

const OPEN_TAGS = ['<think>', '<thinking>', '<thought>'] as const
const CLOSE_TAGS = ['</think>', '</thinking>', '</thought>'] as const

export interface InlineThinkingChunk {
  /** 给玩家看的正文增量 */
  text: string
  /** 应改走思考通道的增量 */
  reasoning: string
}

export interface InlineThinkingSplitter {
  push(delta: string): InlineThinkingChunk
  /** 流结束：放出扣住的尾巴（没闭合的思考段仍归思考）。 */
  finish(): InlineThinkingChunk
  /** 是否见过开标签（决定要不要按「只有闭标签」的 R1 形态兜底）。 */
  readonly sawOpenTag: boolean
}

function findEarliest(lower: string, tags: readonly string[]): { at: number; length: number } | null {
  let best: { at: number; length: number } | null = null
  for (const tag of tags) {
    const at = lower.indexOf(tag)
    if (at >= 0 && (!best || at < best.at)) best = { at, length: tag.length }
  }
  return best
}

/** 末尾「可能是某个标签开头」的长度；不可能成为标签的 `<` 不扣。 */
function partialTagSuffixLength(lower: string, tags: readonly string[]): number {
  const start = lower.lastIndexOf('<')
  if (start < 0) return 0
  const suffix = lower.slice(start)
  return tags.some((tag) => tag.length > suffix.length && tag.startsWith(suffix)) ? suffix.length : 0
}

export function createInlineThinkingSplitter(): InlineThinkingSplitter {
  let inThink = false
  let opened = false
  /** 思考段刚闭合：之后正文开头的空白不往外放（否则正文以一串空行开头）。 */
  let trimLeading = false
  let pending = ''

  const step = (final: boolean): InlineThinkingChunk => {
    let text = ''
    let reasoning = ''
    let rest = pending
    pending = ''
    const emit = (piece: string) => {
      if (!piece) return
      if (inThink) {
        reasoning += piece
        return
      }
      if (trimLeading) {
        const trimmed = piece.replace(/^\s+/, '')
        if (!trimmed) return
        trimLeading = false
        text += trimmed
        return
      }
      text += piece
    }
    while (rest) {
      const lower = rest.toLowerCase()
      const hit = findEarliest(lower, inThink ? CLOSE_TAGS : OPEN_TAGS)
      if (hit) {
        emit(rest.slice(0, hit.at))
        if (inThink) {
          inThink = false
          trimLeading = true
        } else {
          inThink = true
          opened = true
        }
        rest = rest.slice(hit.at + hit.length)
        continue
      }
      const hold = final ? 0 : partialTagSuffixLength(lower, inThink ? CLOSE_TAGS : OPEN_TAGS)
      emit(rest.slice(0, rest.length - hold))
      pending = hold > 0 ? rest.slice(rest.length - hold) : ''
      rest = ''
    }
    return { text, reasoning }
  }

  return {
    push(delta: string) {
      if (!delta) return { text: '', reasoning: '' }
      pending += delta
      return step(false)
    },
    finish() {
      return step(true)
    },
    get sawOpenTag() {
      return opened
    },
  }
}

/**
 * R1 形态兜底：模板已经替模型写了 `<think>`，输出里只有「思考…</think>正文」。
 * 只在整段从没出现开标签时使用；闭标签之前的内容全部归思考。
 */
export function splitOrphanThinkClose(content: string): { content: string; reasoning: string } {
  const lower = content.toLowerCase()
  let last: { at: number; length: number } | null = null
  for (const tag of CLOSE_TAGS) {
    const at = lower.lastIndexOf(tag)
    if (at >= 0 && (!last || at > last.at)) last = { at, length: tag.length }
  }
  if (!last) return { content, reasoning: '' }
  const reasoning = content.slice(0, last.at).replace(/<\/?(?:think|thinking|thought)>/gi, '').trim()
  return { content: content.slice(last.at + last.length).replace(/^\s+/, ''), reasoning }
}

/** 一次性分流：返回去掉思考段的正文与思考文本（都可能为空串）。 */
export function splitInlineThinking(raw: string | null | undefined): { content: string; reasoning: string } {
  const source = String(raw ?? '')
  if (!source) return { content: '', reasoning: '' }
  const splitter = createInlineThinkingSplitter()
  const head = splitter.push(source)
  const tail = splitter.finish()
  const content = head.text + tail.text
  const reasoning = head.reasoning + tail.reasoning
  if (splitter.sawOpenTag) return { content, reasoning }
  return splitOrphanThinkClose(content)
}

/** 只要正文（校验器兜底）。没有思考标签时原样返回。 */
export function stripInlineThinking(raw: string | null | undefined): string {
  const source = String(raw ?? '')
  if (!/<\/?(?:think|thinking|thought)>/i.test(source)) return source
  return splitInlineThinking(source).content
}

/**
 * 深度清洗 JSON 值里的所有字符串（工具参数兜底用）：只去掉内联思考标签，其他值原样保留。
 * 没有任何字符串变化时返回原引用，避免给正常路径增加无谓拷贝。
 */
export function stripInlineThinkingDeep<T>(value: T): T {
  if (typeof value === 'string') return stripInlineThinking(value) as T
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const cleaned = stripInlineThinkingDeep(item)
      if (cleaned !== item) changed = true
      return cleaned
    })
    return (changed ? next : value) as T
  }
  if (value && typeof value === 'object') {
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      const cleaned = stripInlineThinkingDeep(item)
      if (cleaned !== item) changed = true
      next[key] = cleaned
    }
    return (changed ? next : value) as T
  }
  return value
}

/** 把分流出的思考并进已有思考（两者都有时换行拼接）。 */
export function mergeReasoning(existing: string | null | undefined, extra: string): string | null {
  const a = String(existing ?? '')
  const b = extra.trim()
  if (!b) return a || null
  return a ? a + '\n' + b : b
}
