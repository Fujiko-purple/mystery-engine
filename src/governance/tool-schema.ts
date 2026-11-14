/**
 * 工具输出 schema 的纯校验层（无 React / 无 IO）。
 *
 * 设计边界：
 * - 默认 schema 仍以 ToolDef.parameters 为准，代码是最后防线；
 * - 治理中心允许覆盖 description / parameters，但必须通过结构校验；
 * - 不允许删除默认 schema 的必填字段（executor 依赖这些字段，删掉会让 AI 与引擎契约脱节）；
 * - 这里不信任任何提交内容，后端保存前与前端保存前共用同一套校验。
 */

export interface ToolSchemaBase {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ToolSchemaInput {
  description: string
  parameters: Record<string, unknown>
}

export interface ToolSchemaValidation {
  ok: boolean
  errors: string[]
  value?: ToolSchemaInput
}

const ALLOWED_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean'])
const SCHEMA_KEYS = new Set([
  'type',
  'description',
  'properties',
  'required',
  'items',
  'enum',
  'default',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'pattern',
  'additionalProperties',
])
const MAX_DESCRIPTION = 4_000
const MAX_SCHEMA_JSON = 50_000
const MAX_DEPTH = 8
const MAX_PROPERTIES = 64

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validateSchemaNode(schema: unknown, path: string, errors: string[], depth: number): void {
  if (depth > MAX_DEPTH) {
    errors.push(`${path}:嵌套层级超过 ${MAX_DEPTH}`)
    return
  }
  if (!isRecord(schema)) {
    errors.push(`${path}:必须是对象`)
    return
  }
  for (const key of Object.keys(schema)) {
    if (!SCHEMA_KEYS.has(key)) errors.push(`${path}:不支持字段 ${key}`)
  }
  const type = schema.type
  if (type !== undefined) {
    if (typeof type !== 'string' || !ALLOWED_TYPES.has(type)) {
      errors.push(`${path}.type:必须是 ${[...ALLOWED_TYPES].join('/')} 之一`)
    }
  }
  if (schema.description !== undefined && (typeof schema.description !== 'string' || schema.description.length > MAX_DESCRIPTION)) {
    errors.push(`${path}.description:必须是不超过 ${MAX_DESCRIPTION} 字的字符串`)
  }
  if (schema.enum !== undefined) {
    if (!Array.isArray(schema.enum) || schema.enum.length === 0) errors.push(`${path}.enum:必须是非空数组`)
    else if (schema.enum.some((v) => v === null || !['string', 'number', 'boolean'].includes(typeof v))) {
      errors.push(`${path}.enum:元素只能是字符串/数字/布尔值`)
    }
  }
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== 'string') errors.push(`${path}.pattern:必须是字符串`)
    else {
      try {
        new RegExp(schema.pattern)
      } catch {
        errors.push(`${path}.pattern:不是合法正则`)
      }
    }
  }
  for (const key of ['minimum', 'maximum']) {
    const value = schema[key]
    if (value !== undefined && !isFiniteNumber(value)) errors.push(`${path}.${key}:必须是有限数字`)
  }
  const limits: Array<[string, number, number]> = [
    ['minLength', 0, Number.MAX_SAFE_INTEGER],
    ['maxLength', 0, Number.MAX_SAFE_INTEGER],
    ['minItems', 0, Number.MAX_SAFE_INTEGER],
    ['maxItems', 0, Number.MAX_SAFE_INTEGER],
  ]
  for (const [key, min, max] of limits) {
    const value = schema[key]
    if (value === undefined) continue
    if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
      errors.push(`${path}.${key}:必须是非负整数`)
    }
  }
  if (isFiniteNumber(schema.minItems) && isFiniteNumber(schema.maxItems) && schema.minItems > schema.maxItems) {
    errors.push(`${path}:minItems 不能大于 maxItems`)
  }
  if (isFiniteNumber(schema.minLength) && isFiniteNumber(schema.maxLength) && schema.minLength > schema.maxLength) {
    errors.push(`${path}:minLength 不能大于 maxLength`)
  }
  if (isFiniteNumber(schema.minimum) && isFiniteNumber(schema.maximum) && schema.minimum > schema.maximum) {
    errors.push(`${path}:minimum 不能大于 maximum`)
  }
  if (schema.additionalProperties !== undefined && typeof schema.additionalProperties !== 'boolean') {
    errors.push(`${path}.additionalProperties:必须是布尔值`)
  }
  if (schema.properties !== undefined) {
    if (!isRecord(schema.properties)) {
      errors.push(`${path}.properties:必须是对象`)
    } else {
      const names = Object.keys(schema.properties)
      if (names.length > MAX_PROPERTIES) errors.push(`${path}.properties:字段数不能超过 ${MAX_PROPERTIES}`)
      for (const name of names) validateSchemaNode(schema.properties[name], `${path}.properties.${name}`, errors, depth + 1)
    }
  }
  if (schema.required !== undefined) {
    if (!Array.isArray(schema.required) || schema.required.some((v) => typeof v !== 'string')) {
      errors.push(`${path}.required:必须是字符串数组`)
    } else if (new Set(schema.required).size !== schema.required.length) {
      errors.push(`${path}.required:不能重复`)
    } else if (isRecord(schema.properties)) {
      for (const key of schema.required) {
        if (!(key in schema.properties)) errors.push(`${path}.required:${key} 不在 properties 中`)
      }
    }
  }
  if (schema.items !== undefined) {
    if (type !== undefined && type !== 'array') errors.push(`${path}.items:仅 array 类型可用`)
    validateSchemaNode(schema.items, `${path}.items`, errors, depth + 1)
  } else if (type === 'array') {
    errors.push(`${path}.items:array 必须声明 items`)
  }
}

/** 校验一份「工具输出 schema」覆盖内容（description + OpenAI function parameters） */
export function validateToolSchemaInput(base: ToolSchemaBase, raw: unknown): ToolSchemaValidation {
  const errors: string[] = []
  if (!isRecord(raw)) return { ok: false, errors: ['schema 必须是对象'] }

  const description = typeof raw.description === 'string' ? raw.description.trim() : ''
  if (!description) errors.push('description 不能为空')
  if (description.length > MAX_DESCRIPTION) errors.push(`description 不能超过 ${MAX_DESCRIPTION} 字`)

  const parameters = raw.parameters
  if (!isRecord(parameters)) {
    return { ok: false, errors: [...errors, 'parameters 必须是对象'] }
  }
  const size = JSON.stringify(parameters).length
  if (size > MAX_SCHEMA_JSON) errors.push(`parameters 过大（${size} > ${MAX_SCHEMA_JSON} 字节）`)
  validateSchemaNode(parameters, 'parameters', errors, 0)
  if (parameters.type !== 'object') errors.push('parameters.type 必须是 object')
  if (!isRecord(parameters.properties)) {
    errors.push('parameters.properties 必须是对象')
  } else {
    const required = Array.isArray(parameters.required) ? parameters.required : []
    const baseRequired = Array.isArray(base.parameters.required)
      ? base.parameters.required.filter((v): v is string => typeof v === 'string')
      : []
    for (const key of baseRequired) {
      if (!required.includes(key)) errors.push(`不得删除默认必填字段：${key}`)
    }
    const baseProperties = isRecord(base.parameters.properties) ? base.parameters.properties : {}
    const properties = parameters.properties
    for (const key of baseRequired) {
      const baseProp = baseProperties[key]
      const nextProp = properties[key]
      if (!isRecord(nextProp)) {
        errors.push(`不得删除默认必填字段定义：${key}`)
        continue
      }
      if (isRecord(baseProp) && baseProp.type !== undefined && nextProp.type !== baseProp.type) {
        errors.push(`必填字段 ${key} 的类型必须保持为 ${String(baseProp.type)}`)
      }
    }
  }

  if (errors.length) return { ok: false, errors }
  return { ok: true, errors: [], value: { description, parameters } }
}

/** 从 JSON 文本校验，UI 用；错误带行号会由 textarea 自己展示 */
export function parseAndValidateToolSchema(base: ToolSchemaBase, text: string): ToolSchemaValidation {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (e) {
    return { ok: false, errors: ['JSON 解析失败：' + (e instanceof Error ? e.message : String(e))] }
  }
  return validateToolSchemaInput(base, parsed)
}
