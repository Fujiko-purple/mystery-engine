/**
 * 叙事正文渲染测试（纯字符串，不依赖 DOM）。
 *
 * 重点：连续 💬 台词必须合并成一个对话块；中文正文不再输出 italic；
 * 斜体标记只降颜色，不改变字形。
 */
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { renderAiText } from '../src/ui/renderText'

let pass = 0
let fail = 0
function check(name: string, ok: boolean, detail = '') {
  if (ok) { pass++; console.log('  ✅ ' + name) }
  else { fail++; console.log('  ❌ ' + name + (detail ? '：' + detail : '')) }
}

function render(text: string): string {
  return renderToStaticMarkup(React.createElement('div', { className: 'cinema-story' }, renderAiText(text)))
}

console.log('\n=== 1. 连续对话合并 ===')
const dialogue = render(['开场叙述', '💬 「第一句」', '💬 「第二句」', '收束叙述'].join('\n'))
check('只有一个对话块', (dialogue.match(/class="story-dialogue"/g) || []).length === 1, dialogue)
check('两行台词都在同一块里', (dialogue.match(/story-dialogue-line/g) || []).length === 2, dialogue)
check('对话标记 💬 不显示', !dialogue.includes('💬'), dialogue)
check('台词使用暖色而不是亮青', dialogue.includes('text-amber-100/95') && !dialogue.includes('sky-300'), dialogue)
check('台词不再斜体', !dialogue.includes('italic'), dialogue)

console.log('\n=== 2. 内心独白与强调 ===')
const thought = render(['💭 他嘴上客气。', '这是 *强调* 与「引号」。'].join('\n'))
check('内心独白有独立样式', thought.includes('story-thought'), thought)
check('内心独白不再整段斜体', !thought.includes('italic'), thought)
check('*强调* 只降颜色', thought.includes('<em class="text-slate-400">') && !thought.includes('italic'), thought)
check('普通引号仍按对话着色', thought.includes('text-amber-100/95'), thought)

console.log('\n=== 3. 行级标记保持 ===')
const marks = render(['🎯 关键发现', '⚠️ 警告', '🔍 观察'].join('\n'))
check('关键发现保留色块', marks.includes('bg-amber-500/10'), marks)
check('警告保留红色块', marks.includes('bg-red-500/10'), marks)
check('观察保留左侧线', marks.includes('border-yellow-500/60'), marks)

console.log('\n=== 4. 弯引号对话着色（E28） ===')
const curly = render('他压低声音：“钥匙不在我这儿。”然后转身离开。')
check('弯引号 “…” 按对话着色', curly.includes('<span class="text-amber-100/95">'), curly)
check('弯引号内容完整保留', curly.includes('“钥匙不在我这儿。”'), curly)
const straight = render('他说"好"，又补了一句「走吧」。')
check('直引号与直角引号仍然着色', (straight.match(/text-amber-100\/95/g) || []).length === 2, straight)
const unpaired = render('只有左引号“没有闭合')
check('不成对的弯引号不着色', !unpaired.includes('text-amber-100/95'), unpaired)

console.log('\n========================================')
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 条断言）')
if (fail > 0) process.exit(1)
