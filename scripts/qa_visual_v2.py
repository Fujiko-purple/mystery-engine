#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
qa-visual-full-v2 视觉复测脚本
================================
真实启动 worktree 的 Vite dev server（127.0.0.1:5173，避开主仓库已占用的 IPv6 :5173），
用 Playwright + Edge headless 打开页面；通过页面内 Vite 模块注入固定案件/档案/检查点夹具，
所有 /api/* 网络请求在浏览器侧 mock（包括一次合法 SSE 判定响应），不调用真实模型、不写本地存档。

覆盖：大厅 / 场景选择 / 难度选择 / v2 三栏 / 经典界面 / 设置 12 页签 /
      档案库列表+详情 / 案件版本 / 最终指控确认卡 / 移动端大厅+v2+设置，
      夜间 dark 与日间 light 两套主题，桌面 1440×900 与移动 390×844。

产物：
  screenshots/qa-visual-v2/*.png
  screenshots/qa-visual-v2-audit.json
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

sys.stdout.reconfigure(encoding='utf-8', errors='replace')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'screenshots', 'qa-visual-v2')
AUDIT_PATH = os.path.join(ROOT, 'screenshots', 'qa-visual-v2-audit.json')
BASE_URL = 'http://127.0.0.1:5173/'
EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'

# ----------------------------------------------------------------------------
# 夹具
# ----------------------------------------------------------------------------
TRUTH = {
    'caseType': 'murder',
    'caseName': '雾港旧灯塔',
    'premise': '灯塔守望人在风暴夜失踪，塔顶只剩一盏熄灭的灯与半枚湿脚印。',
    'truth': '守望人并非失踪，而是为掩盖十年前沉船走私案，主动熄灭灯塔并躲在潮汐洞中。',
    'keyEvidence': [
        {'id': 'ev-1', 'evidence': '灯芯上的盐霜与洞内海水成分一致', 'pointsTo': '说明灯是从洞内一侧熄灭', 'aliases': ['盐霜'], 'category': '物证'},
        {'id': 'ev-2', 'evidence': '值班簿最后一页被撕走', 'pointsTo': '记录当晚私自离岗的人', 'aliases': ['值班簿'], 'category': '时间线'},
        {'id': 'ev-3', 'evidence': '潮汐洞口的半枚鞋印', 'pointsTo': '守望人藏在洞中', 'aliases': ['鞋印'], 'category': '关键发现'},
    ],
    'npcs': [
        {'name': '沈望', 'identity': '灯塔守望人', 'secret': '十年前走私案知情者', 'scene': '灯塔底层'},
        {'name': '林潮', 'identity': '渔港船工'},
    ],
    'murderer': {'identity': '沈望', 'motive': '掩盖走私旧案'},
    'method': {'trick': '熄灯后借潮声掩盖脚步声，从维修梯下到潮汐洞'},
    'timeline': [{'phase': '调查', 'goal': '确认失踪时间', 'keyBeats': ['核对值班簿', '检查灯芯']}],
}

CLUES = [
    {'id': 'c1', 'category': '物证', 'text': '灯芯上结着一层细盐霜', 'isKey': True, 'isNew': True, 'evidenceId': 'ev-1'},
    {'id': 'c2', 'category': '时间线', 'text': '值班簿最后一页被撕走', 'isKey': True, 'isNew': False, 'evidenceId': 'ev-2'},
    {'id': 'c3', 'category': '证言', 'text': '船工说夜里听见塔上有两声钟响', 'isKey': False, 'isNew': False},
    {'id': 'c4', 'category': '技术数据', 'text': '潮汐表显示凌晨两点水位最高', 'isKey': False, 'isNew': False},
    {'id': 'c5', 'category': '关键发现', 'text': '潮汐洞口发现半枚鞋印', 'isKey': True, 'isNew': False, 'evidenceId': 'ev-3'},
]

OPTIONS = [
    {'id': 'A', 'kind': 'action', 'text': '检查灯塔顶层的灯芯与透镜', 'cost': 1},
    {'id': 'B', 'kind': 'action', 'text': '沿维修梯下到潮汐洞查看鞋印', 'cost': 1},
    {'id': 'C', 'kind': 'action', 'text': '向船工林潮打听风暴夜的情形', 'cost': 1},
    {'id': 'D', 'kind': 'action', 'text': '翻阅十年前的港务旧报纸', 'cost': 2},
    {'id': 'free', 'kind': 'free', 'text': '自由行动', 'cost': 0},
    {'id': 'mind-palace', 'kind': 'mind-palace', 'text': '推理复盘（0 AP）', 'cost': 0},
    {'id': 'switch-scene', 'kind': 'switch-scene', 'text': '切换场景', 'cost': 0},
]

PLAY_STATE = {
    'phase': 'playing', 'caseName': '雾港旧灯塔', 'sceneName': '灯塔底层',
    'sceneDesc': '风暴刚过，咸湿的风从门缝里钻进来，墙上的值班表被吹得翻卷。',
    'difficulty': '标准', 'ap': 3, 'maxAp': 5, 'negativeImpacts': 1, 'maxNegativeImpacts': 3,
    'clues': CLUES,
    'suspicions': [
        {'id': 's1', 'text': '守望人为何在风暴夜离开塔顶？', 'resolved': False, 'isNew': True},
        {'id': 's2', 'text': '谁撕走了值班簿最后一页？', 'resolved': False, 'isNew': False},
        {'id': 's3', 'text': '十年前沉船案与灯塔有关吗？', 'resolved': True, 'isNew': False},
    ],
    'clueLinks': [
        {'fromId': 'c1', 'toId': 'c5', 'relation': '→', 'note': '盐霜来自洞内海水'},
        {'fromId': 'c2', 'toId': 's1', 'relation': '❓', 'note': '缺失的值班记录'},
        {'fromId': 'c3', 'toId': 'c4', 'relation': '↔', 'note': '钟响与涨潮时间吻合'},
    ],
    'options': OPTIONS,
    'mindPalace': {'mode': 'guide', 'feedback': '方向正确，但还缺少能证明灯是从洞内熄灭的证据。', 'accuseAvailable': False},
    'lastText': '风停之后，灯塔底层安静得能听见海水拍打礁石的声音。你在值班桌下找到一小片被踩碎的贝壳，断口很新。\n\n桌上的值班簿翻在最后一页，那一页却被人沿着装订线整齐撕走，只剩下毛糙的纸根。',
    'lastAction': '检查值班桌与值班簿',
    'turnCount': 3, 'ending': None,
}

HISTORY = [
    {'turn': 0, 'action': '', 'text': '风暴夜，灯塔熄灭了。海面上没有一束光，只有潮声一阵紧过一阵。', 'reward': None, 'warning': None},
    {'turn': 1, 'action': '检查值班簿', 'text': '值班簿最后一页被撕走，纸根还是新的。桌角有一小撮盐粒，像是不久前才落下的。', 'reward': '获得线索：值班簿缺页', 'warning': None},
    {'turn': 2, 'action': '查看灯芯', 'text': '灯芯上的盐霜在灯下泛着微光，像是被海水浸过。你抬头看向维修梯，铁锈上有新鲜的擦痕。', 'reward': None, 'warning': None},
]

ARCHIVE = [{
    'id': '雾港旧灯塔', 'date': '2026/11/15 23:40:12', 'caseName': '雾港旧灯塔', 'sceneName': '灯塔底层',
    'sceneDesc': '风暴刚过，咸湿的风从门缝里钻进来。', 'caseSceneDesc': '风暴刚过，咸湿的风从门缝里钻进来。',
    'difficulty': '标准', 'result': 'win', 'title': '真相大白',
    'summary': '你揭开了守望人借熄灯掩盖走私旧案的真相，潮汐洞里的鞋印与灯芯盐霜成为决定性证据。',
    'turns': 9, 'clues': 8, 'keyClues': 3,
    'history': [
        {'turn': 0, 'action': '', 'text': '风暴夜，灯塔熄灭了。', 'reward': None, 'warning': None},
        {'turn': 1, 'action': '检查值班簿', 'text': '值班簿最后一页被撕走。', 'reward': None, 'warning': None},
        {'turn': 2, 'action': '检查灯芯', 'text': '灯芯上结着细盐霜，像被海水浸过。', 'reward': '获得线索：灯芯盐霜', 'warning': None},
    ],
    'truth': TRUTH,
    'evidenceDiscovered': ['ev-1', 'ev-2', 'ev-3'],
}]

SCENE_OPTIONS = [
    {'index': 1, 'category': '悬疑', 'name': '雾港旧灯塔', 'desc': '风暴夜守望人失踪，塔顶只剩一盏熄灭的灯。'},
    {'index': 2, 'category': '犯罪', 'name': '雨夜电车', 'desc': '末班电车驶入废弃站台，车上多了一名不存在的乘客。'},
    {'index': 3, 'category': '日常', 'name': '旧书店的借书卡', 'desc': '一本从未被借出的书，借书卡上却写满了陌生名字。'},
]

# ----------------------------------------------------------------------------
# 页面内注入 / 审计
# ----------------------------------------------------------------------------
INJECT_JS = r'''
async (p) => {
  const game = await import('/src/engine/game.ts')
  const store = await import('/src/store.ts')
  const cpmod = await import('/src/domain/checkpoints.ts')
  const s = game.newSession()
  s.state = { ...s.state, ...p.state }
  if (p.truth) s.state.caseTruth = p.truth
  document.documentElement.dataset.theme = p.theme
  localStorage.setItem('mystery-theme', p.theme)
  let caseInstanceId = null
  let branchId = null
  if (p.withCheckpoint) {
    const rec = store.checkpointStore.createCase({ caseName: p.caseName, caseTruth: p.truth, runId: s.runId })
    caseInstanceId = rec.caseInstanceId
    branchId = rec.branches[0].branchId
    store.checkpointStore.appendCheckpoint(
      caseInstanceId, branchId, s.runId,
      cpmod.createCheckpoint({
        caseInstanceId, branchId, runId: s.runId, kind: 'turn_after',
        turnNumber: p.state.turnCount || 0, state: s.state, messages: [],
      }),
    )
  }
  store.useGameStore.setState({
    session: s,
    history: p.history || [],
    uiMode: p.uiMode || 'v2',
    theme: p.theme,
    archive: p.archive || [],
    caseInstanceId,
    branchId,
    caseSceneDesc: p.state.sceneDesc || null,
    busy: false,
    error: null,
    endingOpen: false,
    archived: false,
    thinkingStream: '',
    streamText: '',
    turnTools: [],
    pendingDifficulty: null,
  })
  return { caseInstanceId, branchId }
}
'''

AUDIT_JS = r'''
() => {
  function rgba(s) {
    const c = document.createElement('canvas'); c.width = c.height = 1;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#010203';
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return [d[0], d[1], d[2], d[3] / 255];
  }
  function over(top, bottom) {
    const a = top[3] + bottom[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    return [
      (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
      (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
      (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a,
      a,
    ];
  }
  function bgOf(el) {
    const chain = [];
    let node = el;
    while (node) {
      const cs = getComputedStyle(node);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent') {
        const c = rgba(cs.backgroundColor);
        if (c[3] > 0) chain.push(c);
      }
      if (node === document.documentElement) break;
      node = node.parentElement;
    }
    chain.push(rgba(getComputedStyle(document.body).backgroundColor));
    let out = chain[chain.length - 1];
    for (let i = chain.length - 2; i >= 0; i--) out = over(chain[i], out);
    return out;
  }
  function lum(c) {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function ratio(a, b) { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); }
  const issues = [];
  const ignored = { disabled: 0, decorative: 0, offscreen: 0, bgImage: 0 };
  let textCount = 0;
  let minRatio = 99;
  let smallLow = 0;
  let lowSlate500 = 0;
  let lowSlate600 = 0;
  let lowSlate700 = 0;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom < 0 || r.top > innerHeight) { ignored.offscreen++; continue; }
    const ownText = [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent.trim()).join(' ');
    if (!ownText) continue;
    textCount++;
    const fs = parseFloat(cs.fontSize);
    const fw = parseInt(cs.fontWeight, 10) || 400;
    const bg = bgOf(el);
    let fg = rgba(cs.color);
    fg = over(fg, bg);
    const cr = ratio(fg, bg);
    if (cr < minRatio) minRatio = cr;
    const threshold = (fs >= 18.66 || (fs >= 14 && fw >= 700)) ? 3 : 4.5;
    if (cr >= threshold) continue;
    let hasBgImage = false;
    let pnode = el;
    while (pnode) {
      if (getComputedStyle(pnode).backgroundImage !== 'none') { hasBgImage = true; break; }
      pnode = pnode.parentElement;
    }
    if (hasBgImage) { ignored.bgImage++; continue; }
    const disabled = !!el.closest('button:disabled, [aria-disabled="true"]');
    if (disabled) { ignored.disabled++; continue; }
    if (/^[·•—–|/]+$/.test(ownText.trim())) { ignored.decorative++; continue; }
    if (fs <= 12) smallLow++;
    const cls = String(el.className || '');
    if (cls.includes('text-slate-500')) lowSlate500++;
    if (cls.includes('text-slate-600')) lowSlate600++;
    if (cls.includes('text-slate-700')) lowSlate700++;
    if (issues.length < 30) {
      issues.push({
        text: ownText.slice(0, 60), fs, fw, color: cs.color,
        bg: 'rgb(' + bg.slice(0, 3).map(Math.round).join(',') + ')',
        ratio: Number(cr.toFixed(2)), cls: cls.slice(0, 100), tag: el.tagName,
      });
    }
  }
  const vw = innerWidth;
  const overflow = [];
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.right > vw + 1) {
      const cs = getComputedStyle(el);
      if (cs.position === 'fixed') continue;
      if (overflow.length < 10) overflow.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 80), right: Math.round(r.right) });
    }
  }
  const hud = document.querySelector('div.sticky.top-2');
  const hrs = hud ? hud.getBoundingClientRect() : null;
  const kids = hud ? [...hud.children].map((c) => c.getBoundingClientRect().top) : [];
  const rows = hrs && hrs.height <= 70 ? 1 : [...new Set(kids.map((x) => Math.round(x)))].length;
  const story = document.querySelector('main') || document.querySelector('.paper-frame');
  const storyRect = story ? story.getBoundingClientRect() : null;
  return {
    vw, vh: innerHeight,
    docW: document.documentElement.scrollWidth,
    bodyW: document.body.scrollWidth,
    docH: document.documentElement.scrollHeight,
    horizontalScroll: document.documentElement.scrollWidth > vw || document.body.scrollWidth > vw,
    textCount, minRatio: textCount ? Number(minRatio.toFixed(2)) : null,
    low: issues, lowCount: issues.length, smallLow,
    lowSlate500, lowSlate600, lowSlate700,
    ignored,
    overflow,
    hud: hrs ? { top: Math.round(hrs.top), height: Math.round(hrs.height), width: Math.round(hrs.width), rows } : null,
    storyTop: storyRect ? Math.round(storyRect.top) : null,
    storyHeight: storyRect ? Math.round(storyRect.height) : null,
  };
}
'''

# ----------------------------------------------------------------------------
# 工具
# ----------------------------------------------------------------------------
def log(msg):
    print(msg, flush=True)

def server_alive(url):
    try:
        with urllib.request.urlopen(url, timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False

def start_server():
    if server_alive(BASE_URL):
        log('[server] 127.0.0.1:5173 已有响应，确认是本 worktree 服务后复用')
        return None
    log('[server] 启动 worktree dev server：npm run dev -- --host 127.0.0.1 --port 5173 --strictPort')
    proc = subprocess.Popen(
        ['npm.cmd', 'run', 'dev', '--', '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
    )
    for _ in range(180):
        if server_alive(BASE_URL):
            log('[server] 就绪：' + BASE_URL)
            return proc
        time.sleep(0.5)
    raise RuntimeError('dev server 启动超时')

def stop_server(proc):
    if not proc:
        return
    subprocess.call(['taskkill', '/PID', str(proc.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    log('[server] 已关闭本脚本启动的 dev server')

def sse_verdict():
    args = {
        'targetText': '沈望',
        'conclusionText': '沈望为掩盖十年前走私旧案，在风暴夜熄灭灯塔并藏进潮汐洞；灯芯盐霜与洞口鞋印可证。',
        'citedEvidenceIds': ['ev-1', 'ev-3'],
        'unmappedQuotes': [],
        'verdict': 'win',
        'targetMatched': True,
        'conclusionMatched': True,
        'evidenceMatched': True,
        'reason': '指认对象、作案手法与关键证据一致，指控成立。',
    }
    chunks = [
        {'choices': [{'delta': {'tool_calls': [{'index': 0, 'id': 'call_qa', 'type': 'function', 'function': {'name': 'submit_verdict', 'arguments': json.dumps(args, ensure_ascii=False)}}]}}]},
        {'choices': [{'finish_reason': 'tool_calls', 'delta': {}}]},
        '[DONE]',
    ]
    return '\n\n'.join('data: ' + (c if isinstance(c, str) else json.dumps(c, ensure_ascii=False)) for c in chunks) + '\n\n'

def route_handler(route):
    req = route.request
    path = urlparse(req.url).path
    method = req.method
    try:
        if path == '/api/chat/completions':
            route.fulfill(status=200, headers={'Content-Type': 'text/event-stream; charset=utf-8'}, body=sse_verdict())
            return
        if path == '/api/cases':
            if method == 'GET':
                route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps(ARCHIVE, ensure_ascii=False))
            else:
                route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps({'ok': True, 'id': 'qa', 'entry': ARCHIVE[0]}, ensure_ascii=False))
            return
        if path == '/api/wallpapers':
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body='[]')
            return
        if path == '/api/prompts':
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps({'overrides': {}}) if method == 'GET' else json.dumps({'ok': True}))
            return
        if path == '/api/prompts/versions':
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body='[]')
            return
        if path == '/api/tool-schemas':
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps({'overrides': {}}) if method == 'GET' else json.dumps({'ok': True}))
            return
        if path == '/api/tool-schemas/versions':
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body='[]')
            return
        if path == '/api/trace':
            if 'count=1' in req.url:
                route.fulfill(status=200, content_type='application/json; charset=utf-8', body=json.dumps({'count': 0}))
            else:
                route.fulfill(status=200, content_type='application/json; charset=utf-8', body='[]')
            return
        if path in ('/api/turns', '/api/operator/versions', '/api/operator/audit', '/api/models'):
            body = '[]'
            if path == '/api/models':
                body = json.dumps({'data': [{'id': 'deepseek-chat'}]})
            route.fulfill(status=200, content_type='application/json; charset=utf-8', body=body)
            return
        if path == '/api/config/system-prompt':
            route.fulfill(status=200, content_type='text/plain; charset=utf-8', body='# QA 固定规则\n只做视觉巡检，不调用真实模型。')
            return
        if path == '/api/log':
            route.fulfill(status=200, content_type='text/plain; charset=utf-8', body='OK')
            return
        route.fulfill(status=200, content_type='application/json; charset=utf-8', body='{}')
    except Exception as e:
        try:
            route.fulfill(status=500, content_type='application/json; charset=utf-8', body=json.dumps({'error': str(e)}))
        except Exception:
            pass

def new_context(browser, width, height, theme, mobile=False):
    kwargs = dict(viewport={'width': width, 'height': height}, device_scale_factor=2 if mobile else 1)
    if mobile:
        kwargs.update(is_mobile=True, has_touch=True)
    ctx = browser.new_context(**kwargs)
    profile = {
        'profiles': [{'id': 'qa', 'name': 'QA Mock', 'baseUrl': 'https://api.deepseek.com', 'apiKey': '', 'models': [{'id': 'deepseek-chat', 'label': 'DeepSeek Chat'}], 'protocol': 'openai'}],
        'selection': {'profileId': 'qa', 'model': 'deepseek-chat'},
    }
    ctx.add_init_script(
        "localStorage.setItem('mystery-theme', %s);"
        "localStorage.setItem('mystery-ui-mode', 'v2');"
        "localStorage.setItem('mystery-llm-profiles', %s);"
        % (json.dumps(theme), json.dumps(json.dumps(profile, ensure_ascii=False)))
    )
    ctx.route('**/api/**', route_handler)
    return ctx

def inject(page, mode, theme):
    state = {}
    history = []
    with_cp = False
    if mode == 'scene':
        state = {'phase': 'scene-select', 'sceneOptions': SCENE_OPTIONS, 'caseName': '', 'sceneName': '', 'sceneDesc': '', 'lastText': '', 'turnCount': 0}
    elif mode == 'difficulty':
        state = {'phase': 'difficulty-select', 'caseName': '雾港旧灯塔', 'sceneName': '灯塔底层', 'sceneDesc': '风暴刚过，咸湿的风从门缝里钻进来。', 'lastText': '', 'turnCount': 0}
    elif mode == 'play':
        state = dict(PLAY_STATE)
        history = HISTORY
        with_cp = True
    elif mode == 'final':
        state = dict(PLAY_STATE)
        state.update({'phase': 'final-call', 'ap': 0, 'mindPalace': {'mode': 'complete', 'feedback': '逻辑完备，可以指认凶手。', 'accuseAvailable': True}})
        history = HISTORY
        with_cp = True
    payload = {
        'state': state, 'truth': TRUTH if mode in ('play', 'final') else None,
        'history': history, 'archive': ARCHIVE, 'theme': theme, 'uiMode': 'v2',
        'withCheckpoint': with_cp, 'caseName': '雾港旧灯塔',
    }
    return page.evaluate(INJECT_JS, payload)

def audit(page):
    return page.evaluate(AUDIT_JS)

class Recorder:
    def __init__(self):
        self.errors = []
        self.audits = []
        self.logs = []
    def attach(self, page):
        def on_pageerror(err):
            self.errors.append({'kind': 'pageerror', 'message': str(err)})
        def on_console(msg):
            if msg.type == 'error':
                self.errors.append({'kind': 'console', 'message': msg.text})
        page.on('pageerror', on_pageerror)
        page.on('console', on_console)
    def shot(self, page, name, note=''):
        path = os.path.join(OUT_DIR, name + '.png')
        page.screenshot(path=path)
        size = os.path.getsize(path)
        a = audit(page)
        a['name'] = name
        a['note'] = note
        self.audits.append(a)
        self.logs.append(name)
        low = a['lowCount']
        log('[shot] %-52s %8d B  low=%d  min=%s  hud=%s  docW=%d' % (name, size, low, a['minRatio'], a['hud'], a['docW']))
        return a

def click_text(page, text, exact=False, timeout=8000):
    loc = page.get_by_text(text, exact=exact).first
    loc.wait_for(state='visible', timeout=timeout)
    loc.click()

def open_settings(page):
    page.locator('button[title="设置 / 治理中心"]').first.click()
    # 移动端设置导航是折叠/隐藏的,不要求 nav 可见;等待弹层挂载即可
    page.wait_for_timeout(900)

def close_settings(page):
    page.locator('div[title="点击外部关闭"] aside button').first.click()
    page.wait_for_timeout(400)

def capture_theme(browser, theme, rec):
    w, h = 1440, 900
    ctx = new_context(browser, w, h, theme, mobile=False)
    page = ctx.new_page()
    rec.attach(page)
    page.goto(BASE_URL, wait_until='networkidle')
    page.wait_for_timeout(1200)
    rec.shot(page, f'{theme}-01-lobby', '大厅：卷宗卡片与开始游戏按钮')

    inject(page, 'scene', theme)
    page.wait_for_timeout(500)
    rec.shot(page, f'{theme}-02-scene-select', '场景选择：三张场景卡')

    inject(page, 'difficulty', theme)
    page.wait_for_timeout(400)
    rec.shot(page, f'{theme}-03-difficulty-select', '难度选择：简单/标准/困难')

    inject(page, 'play', theme)
    page.wait_for_timeout(900)
    rec.shot(page, f'{theme}-04-v2-three-column', 'v2 三栏：调查板/故事流/线索图 + 行动 Dock')

    page.locator('button[title^="切换界面"]').first.click()
    page.wait_for_timeout(700)
    rec.shot(page, f'{theme}-05-classic', '经典界面：档案侧栏 + 正文流')

    open_settings(page)
    tabs = [
        ('overview', '概览'), ('guide', '操作手册'), ('agent', '治理 Agent'), ('pipeline', '流程'),
        ('prompts', '提示词'), ('schemas', '输出 Schema'), ('models', '模型路由'), ('trace', '运行记录'),
        ('data', '数据'), ('providers', '提供商 / 模型目录'), ('appearance', '外观'), ('archive', '档案库'), ('versions', '案件版本'),
    ]
    for i, (slug, label) in enumerate(tabs, 1):
        page.get_by_role('button', name=label, exact=True).click()
        page.wait_for_timeout(650)
        rec.shot(page, f'{theme}-06-settings-{i:02d}-{slug}', f'设置页签：{label}')

    # 回到档案库页签（后面新增了案件版本页，不能假设最后一个页签是档案库）
    page.get_by_role('button', name='档案库', exact=True).click()
    page.wait_for_timeout(500)
    rec.shot(page, f'{theme}-07-archive-list', '档案库列表：1 个完结案件')
    page.locator('button', has_text='《雾港旧灯塔》').first.click()
    page.wait_for_timeout(500)
    rec.shot(page, f'{theme}-08-archive-detail', '档案库详情：真相大纲 + 剧情回放')
    page.get_by_role('button', name=re.compile('返回档案库')).click()
    page.wait_for_timeout(400)
    close_settings(page)

    open_settings(page)
    page.get_by_role('button', name='案件版本', exact=True).click()
    page.wait_for_timeout(500)
    rec.shot(page, f'{theme}-09-case-timeline', '案件版本：原始分支 + 1 个响应后快照')
    close_settings(page)

    inject(page, 'final', theme)
    page.wait_for_timeout(800)
    # v2 行动 Dock 默认在「行动」页;先切到「推理 / 指控」页再定位确认卡
    page.get_by_role('button', name='推理 / 指控', exact=True).first.click()
    page.wait_for_timeout(300)
    page.get_by_text('推理复盘区', exact=True).scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    for evidence_text in ('灯芯上结着', '潮汐洞口发现半枚'):
        page.get_by_role('button').filter(has_text=evidence_text).first.click()
        page.wait_for_timeout(100)
    page.locator('textarea').last.fill('我指认沈望为凶手：他为掩盖十年前走私旧案，在风暴夜熄灭灯塔并躲进潮汐洞，灯芯盐霜与洞口鞋印可以证明。')
    page.get_by_role('button').filter(has_text='整理主张').first.click()
    page.get_by_text('请确认系统理解的指控', exact=False).first.wait_for(state='visible', timeout=12000)
    page.get_by_text('请确认系统理解的指控', exact=False).first.scroll_into_view_if_needed()
    page.wait_for_timeout(300)
    rec.shot(page, f'{theme}-10-accuse-confirm', '最终指控确认卡：指认/结论/引用证据 + 提交裁决')

    ctx.close()

def capture_mobile(browser, theme, rec):
    w, h = 390, 844
    ctx = new_context(browser, w, h, theme, mobile=True)
    page = ctx.new_page()
    rec.attach(page)
    page.goto(BASE_URL, wait_until='networkidle')
    page.wait_for_timeout(1200)
    rec.shot(page, f'mobile-390x844-{theme}-01-lobby', '移动端大厅 390×844')

    inject(page, 'play', theme)
    page.wait_for_timeout(900)
    rec.shot(page, f'mobile-390x844-{theme}-02-v2', '移动端 v2：单栏故事流 + 单行 HUD')

    open_settings(page)
    rec.shot(page, f'mobile-390x844-{theme}-03-settings', '移动端设置弹层')
    ctx.close()

def main():
    if not os.path.exists(EDGE):
        raise RuntimeError('找不到 Edge：' + EDGE)
    if os.path.isdir(OUT_DIR):
        shutil.rmtree(OUT_DIR)
    os.makedirs(OUT_DIR, exist_ok=True)
    rec = Recorder()
    server = start_server()
    started = time.time()
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(executable_path=EDGE, headless=True, args=['--no-sandbox', '--disable-gpu'])
            for theme in ('dark', 'light'):
                log('[theme] ' + theme)
                capture_theme(browser, theme, rec)
                capture_mobile(browser, theme, rec)
            browser.close()
    finally:
        stop_server(server)

    total_ms = int((time.time() - started) * 1000)
    pngs = sorted([f for f in os.listdir(OUT_DIR) if f.endswith('.png')])
    result = {
        'generatedAt': time.strftime('%Y-%m-%dT%H:%M:%S%z'),
        'baseUrl': BASE_URL,
        'browser': 'Microsoft Edge headless (Playwright 1.58.0)',
        'viewports': {'desktop': '1440x900 DPR1', 'mobile': '390x844 DPR2 isMobile/hasTouch'},
        'themes': ['dark', 'light'],
        'screenshotCount': len(pngs),
        'durationMs': total_ms,
        'logs': rec.logs,
        'audits': rec.audits,
        'errors': rec.errors,
    }
    with open(AUDIT_PATH, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=1)
    log('[done] %d screenshots, %d errors, audit -> %s' % (len(pngs), len(rec.errors), AUDIT_PATH))
    if len(pngs) != 50:
        raise RuntimeError(f'截图数量异常：{len(pngs)}，期望 50')
    if rec.errors:
        raise RuntimeError('浏览器出现 pageerror/console error，详见审计 JSON')

if __name__ == '__main__':
    main()
