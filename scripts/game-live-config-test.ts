/**
 * live-llm-config 的纯逻辑测试：真实模型脚本的凭据只来自显式环境变量或 V4_KEY_FILE，
 * 不再依赖任何个人绝对路径；同时锁住错误提示不包含密钥本身。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { applyLiveModelConfig, loadLiveModelConfig } from './live-llm-config'

let passed = 0
function check(name: string, fn: () => void): void {
  try {
    fn()
    passed += 1
    console.log('  ✅ ' + name)
  } catch (error) {
    console.error('  ❌ ' + name)
    throw error
  }
}
function throwsWithCode(fn: () => unknown, code: string): void {
  assert.throws(fn, (error: unknown) => error instanceof Error && error.message.includes(code))
}

const dir = mkdtempSync(join(tmpdir(), 'mystery-live-config-'))
try {
  const enabledFile = join(dir, 'keys.json')
  writeFileSync(enabledFile, JSON.stringify({ keys: [
    { secret: '', enabled: true },
    null,
    { secret: '  disabled-secret  ', enabled: false },
    { secret: '  enabled-secret  ', enabled: true },
  ] }))
  const invalidJson = join(dir, 'invalid.json')
  writeFileSync(invalidJson, '{not json')
  const missingKeys = join(dir, 'missing-keys.json')
  writeFileSync(missingKeys, JSON.stringify({ keys: 'nope' }))
  const noEnabled = join(dir, 'no-enabled.json')
  writeFileSync(noEnabled, JSON.stringify({ keys: [{ secret: 'disabled-secret', enabled: false }] }))

  check('直接读取 LLM_API_KEY，并清理首尾空白', () => {
    const cfg = loadLiveModelConfig({ LLM_API_KEY: '  direct-key  ' })
    assert.equal(cfg.apiKey, 'direct-key')
    assert.equal(cfg.keySource, 'LLM_API_KEY')
  })
  check('LLM_* 优先于 V4_*（端点与模型）', () => {
    const cfg = loadLiveModelConfig({
      LLM_API_KEY: 'k',
      LLM_ENDPOINT: 'https://llm.example/v1/chat/completions',
      LLM_MODEL: 'model-new',
      V4_LLM_ENDPOINT: 'https://v4.example/v1/chat/completions',
      V4_LLM_MODEL: 'model-old',
    })
    assert.equal(cfg.endpoint, 'https://llm.example/v1/chat/completions')
    assert.equal(cfg.model, 'model-new')
    assert.equal(cfg.baseUrl, 'https://llm.example/v1')
    assert.equal(cfg.endpointHost, 'llm.example')
  })
  check('缺省端点/模型回落到本地开发网关，且 V4_* 仍兼容', () => {
    const cfg = loadLiveModelConfig({ LLM_API_KEY: 'k', V4_LLM_MODEL: 'model-v4' })
    assert.equal(cfg.endpoint, 'http://127.0.0.1:7863/v1/chat/completions')
    assert.equal(cfg.baseUrl, 'http://127.0.0.1:7863/v1')
    assert.equal(cfg.model, 'model-v4')
  })
  check('V4_KEY_FILE 只选 enabled 且有 secret 的条目，并清理空白', () => {
    const cfg = loadLiveModelConfig({ V4_KEY_FILE: '  ' + enabledFile + '  ' })
    assert.equal(cfg.apiKey, 'enabled-secret')
    assert.equal(cfg.keySource, basename(enabledFile))
  })
  check('LLM_KEY_FILE 是 V4_KEY_FILE 的别名', () => {
    const cfg = loadLiveModelConfig({ LLM_KEY_FILE: enabledFile })
    assert.equal(cfg.apiKey, 'enabled-secret')
  })
  check('LLM_BASE_URL 可覆盖浏览器 fixture 的 baseUrl', () => {
    const cfg = loadLiveModelConfig({ LLM_API_KEY: 'k', LLM_BASE_URL: 'https://browser.example/custom/v1' })
    assert.equal(cfg.baseUrl, 'https://browser.example/custom/v1')
  })
  check('非法端点不抛错，host 标记为 invalid-endpoint 且不回显原文', () => {
    const cfg = loadLiveModelConfig({ LLM_API_KEY: 'k', LLM_ENDPOINT: 'not a url?secret=leak' })
    assert.equal(cfg.endpointHost, 'invalid-endpoint')
  })
  check('缺少凭据时给出可操作错误，且不含任何密钥', () => {
    throwsWithCode(() => loadLiveModelConfig({}), 'LIVE_LLM_KEY_MISSING')
  })
  check('密钥文件不可读 / 非法 JSON / 缺 keys 数组 / 无启用 key 都有明确错误', () => {
    throwsWithCode(() => loadLiveModelConfig({ V4_KEY_FILE: join(dir, 'not-found.json') }), 'LIVE_KEY_FILE_UNREADABLE')
    throwsWithCode(() => loadLiveModelConfig({ V4_KEY_FILE: invalidJson }), 'LIVE_KEY_FILE_INVALID_JSON')
    throwsWithCode(() => loadLiveModelConfig({ V4_KEY_FILE: missingKeys }), 'LIVE_KEY_FILE_MISSING_KEYS_ARRAY')
    throwsWithCode(() => loadLiveModelConfig({ V4_KEY_FILE: noEnabled }), 'LIVE_KEY_FILE_NO_ENABLED_SECRET')
  })
  check('applyLiveModelConfig 写回 runtime 约定的三个环境变量', () => {
    const saved = { e: process.env.LLM_ENDPOINT, m: process.env.LLM_MODEL, k: process.env.LLM_API_KEY }
    try {
      applyLiveModelConfig({ apiKey: 'applied-key', endpoint: 'https://applied.example/v1/chat/completions', baseUrl: 'https://applied.example/v1', model: 'applied-model', keySource: 'test', endpointHost: 'applied.example' })
      assert.equal(process.env.LLM_API_KEY, 'applied-key')
      assert.equal(process.env.LLM_ENDPOINT, 'https://applied.example/v1/chat/completions')
      assert.equal(process.env.LLM_MODEL, 'applied-model')
    } finally {
      if (saved.e === undefined) delete process.env.LLM_ENDPOINT; else process.env.LLM_ENDPOINT = saved.e
      if (saved.m === undefined) delete process.env.LLM_MODEL; else process.env.LLM_MODEL = saved.m
      if (saved.k === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = saved.k
    }
  })
  check('错误信息不回显密钥文件内容', () => {
    try {
      loadLiveModelConfig({ V4_KEY_FILE: noEnabled })
      assert.fail('应当抛错')
    } catch (error) {
      assert.ok(error instanceof Error)
      assert.ok(!error.message.includes('disabled-secret'))
    }
  })
  console.log('结果: ' + passed + ' 通过 / 0 失败（共 ' + passed + ' 条断言）')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
