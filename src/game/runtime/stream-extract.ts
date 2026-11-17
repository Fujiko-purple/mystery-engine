/**
 * V4 流式工具参数中的 body 提取器（纯函数状态机，零依赖）。
 *
 * 输入是 OpenAI 兼容流式响应里 tool_calls[i].function.arguments 的增量片段；
 * 输出是从根对象 "body" 字段中实时解码出的正文片段。
 *
 * 约束：
 * - 只认根对象字段，绝不把 options / evidenceIds / 嵌套对象里的 "body" 当正文；
 * - 支持 JSON 转义与 \uXXXX（含代理对）；片段可从任意字符处切断；
 * - 遇到格式错误不抛异常，最多停止提取；
 * - 每个 tool call 应使用一个独立 extractor（流式协议本身按 index 分流）。
 */

export interface BodyStreamExtractor {
  /** 追加参数 JSON 片段，返回本次新增的正文文本（可能为空串）。 */
  push(delta: string): string
  /** 流结束时调用；返回尚未冲刷的正文（本实现字符即时产出，通常为空串）。 */
  finish(): string
  /** 已提取到的正文。 */
  readonly body: string
  /** 是否在根对象中找到了 string 类型的目标字段。 */
  readonly found: boolean
  /** body 字符串已闭合、根对象已结束，或提取已因格式错误停止。 */
  readonly done: boolean
}

type ParserState =
  | 'start'
  | 'keyOrEnd'
  | 'colon'
  | 'value'
  | 'string'
  | 'skipCompound'
  | 'skipPrimitive'
  | 'afterValue'
  | 'done'
  | 'error'

type StringKind = 'key' | 'body' | 'skip'

function isWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t' || ch === '\uFEFF'
}

function isHex(ch: string): boolean {
  return /^[0-9a-fA-F]$/.test(ch)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 通用根字段字符串提取器；body 提取只是 fieldName='body' 的包装。
 * 单独导出便于测试和未来提取 options 等字段（不用于正文）。
 */
export function createStringFieldStreamExtractor(fieldName: string): BodyStreamExtractor {
  let state: ParserState = 'start'
  let pendingKey: string | null = null
  let stringKind: StringKind = 'skip'
  let stringBuffer = ''
  let stringReturnState: ParserState = 'afterValue'
  let escaped = false
  let unicodeHex: string | null = null
  let skipDepth = 0
  let bodyValue = ''
  let bodyFound = false
  let bodyClosed = false

  const markDone = () => {
    state = 'done'
  }

  const fail = () => {
    state = 'error'
    escaped = false
    unicodeHex = null
  }

  const appendStringChar = (ch: string): string => {
    if (stringKind === 'key' || stringKind === 'body') stringBuffer += ch
    if (stringKind === 'body') {
      bodyValue += ch
      return ch
    }
    return ''
  }

  const beginString = (kind: StringKind, returnState: ParserState = 'afterValue') => {
    if (kind === 'body') bodyFound = true
    state = 'string'
    stringKind = kind
    stringBuffer = ''
    stringReturnState = returnState
    escaped = false
    unicodeHex = null
  }

  const closeString = () => {
    if (stringKind === 'key') {
      pendingKey = stringBuffer
      state = 'colon'
      return
    }
    if (stringKind === 'body') {
      bodyClosed = true
      markDone()
      return
    }
    state = stringReturnState
  }

  const handleStringChar = (ch: string): string => {
    if (unicodeHex !== null) {
      if (!isHex(ch)) {
        fail()
        return ''
      }
      unicodeHex += ch
      if (unicodeHex.length === 4) {
        const decoded = String.fromCharCode(Number.parseInt(unicodeHex, 16))
        unicodeHex = null
        escaped = false
        return appendStringChar(decoded)
      }
      return ''
    }

    if (escaped) {
      escaped = false
      if (ch === 'u') {
        unicodeHex = ''
        return ''
      }
      const decoded = ch === 'n' ? '\n'
        : ch === 'r' ? '\r'
          : ch === 't' ? '\t'
            : ch === 'b' ? '\b'
              : ch === 'f' ? '\f'
                : ch
      return appendStringChar(decoded)
    }

    if (ch === '\\') {
      escaped = true
      return ''
    }
    if (ch === '"') {
      closeString()
      return ''
    }
    return appendStringChar(ch)
  }

  const beginSkipValue = (ch: string): boolean => {
    if (ch === '"') {
      beginString('skip')
      return true
    }
    if (ch === '{' || ch === '[') {
      skipDepth = 1
      state = 'skipCompound'
      return true
    }
    state = 'skipPrimitive'
    return false
  }

  const pushChar = (ch: string): string => {
    if (state === 'done' || state === 'error') return ''

    if (state === 'start') {
      if (isWhitespace(ch)) return ''
      if (ch === '{') {
        state = 'keyOrEnd'
        return ''
      }
      fail()
      return ''
    }

    if (state === 'keyOrEnd') {
      if (isWhitespace(ch)) return ''
      if (ch === '}') {
        markDone()
        return ''
      }
      if (ch === '"') {
        beginString('key')
        return ''
      }
      fail()
      return ''
    }

    if (state === 'colon') {
      if (isWhitespace(ch)) return ''
      if (ch === ':') {
        state = 'value'
        return ''
      }
      fail()
      return ''
    }

    if (state === 'value') {
      if (isWhitespace(ch)) return ''
      if (pendingKey === fieldName) {
        if (ch === '"') {
          beginString('body')
          return ''
        }
        // body 存在但不是字符串：停止提取，保留已解析内容。
        fail()
        return ''
      }
      const consumed = beginSkipValue(ch)
      if (consumed) return ''
      // 基本类型：当前字符属于被跳过的值，继续由 skipPrimitive 消费。
    }

    if (state === 'string') return handleStringChar(ch)

    if (state === 'skipCompound') {
      if (ch === '"') {
        beginString('skip', 'skipCompound')
        return ''
      }
      if (ch === '{' || ch === '[') {
        skipDepth++
        return ''
      }
      if (ch === '}' || ch === ']') {
        skipDepth--
        if (skipDepth <= 0) state = 'afterValue'
      }
      return ''
    }

    if (state === 'skipPrimitive') {
      if (ch === ',' || ch === '}' || ch === ']' || isWhitespace(ch)) {
        state = 'afterValue'
        // 分隔符留给 afterValue/下一状态处理。
        return ch === ',' || ch === '}' || ch === ']' ? pushChar(ch) : ''
      }
      return ''
    }

    if (state === 'afterValue') {
      if (isWhitespace(ch)) return ''
      if (ch === ',') {
        pendingKey = null
        state = 'keyOrEnd'
        return ''
      }
      if (ch === '}') {
        markDone()
        return ''
      }
      fail()
      return ''
    }

    return ''
  }

  return {
    push(delta: string): string {
      if (!delta || state === 'done' || state === 'error') return ''
      let out = ''
      for (const ch of delta) out += pushChar(ch)
      return out
    },
    finish(): string {
      return ''
    },
    get body(): string {
      return bodyValue
    },
    get found(): boolean {
      return bodyFound
    },
    get done(): boolean {
      return bodyClosed || state === 'done' || state === 'error'
    },
  }
}

/** 推荐入口：每个 tool call 参数流创建一个 body 提取器。 */
export function createBodyStreamExtractor(): BodyStreamExtractor {
  return createStringFieldStreamExtractor('body')
}

/** 完整 JSON 的稳健兜底：优先 JSON.parse，失败时用流式状态机提取（可为半截 JSON）。 */
export function extractStringField(rawJson: string, field: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawJson)
    if (isRecord(parsed) && typeof parsed[field] === 'string') return parsed[field]
    return null
  } catch {
    const extractor = createStringFieldStreamExtractor(field)
    extractor.push(rawJson)
    extractor.finish()
    // 半截 JSON 也尽量返回已提取的部分正文；完全没找到 body 时才返回 null。
    return extractor.found ? extractor.body : null
  }
}
