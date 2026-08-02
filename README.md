# 推理游戏引擎 (Mystery Engine)

一个 **LLM Agent 驱动的文字推理游戏引擎**:AI 只负责「写故事 + 做判断」,所有状态(行动点/线索/疑点/选项/胜负)由确定性代码管理,双方通过**工具调用(Function Calling)**协作。

> 本项目的原始设计来自用户的提示词文档(见「参考文档」),历经多版本迭代后,以「导图 -哈基米优化版本 - 2.md」为游戏规则蓝本,重构为引擎 + AI 分离架构。

---

## 一、项目是什么

用户想要一个沉浸式文字推理游戏(大厅 → 选场景 → 选难度 → 调查线索 → 推理复盘 → 指认凶手)。早期方案是「一段 36KB 的巨型提示词让 AI 记住所有规则」,存在三个硬伤:

1. **上下文压力大**:AI 要同时记住规则并实时维护 AP/线索/疑点等变量,长提示词中后段规则容易被模型忽略
2. **格式不稳定**:状态栏/选项由 AI 以文本输出,经常格式漂移(用户原话:「线索关系不清晰 混乱」)
3. **状态易出错**:AP 计算、线索累积由 AI 脑内维护,数值不可靠

**本引擎的解法**:

```
┌─ UI 层(React) ────────┐    ┌─ 引擎层(确定性代码) ────────┐    ┌─ AI 层(LLM) ─────┐
│ 状态栏/选项/关系图/回放 │ ←→ │ 状态机(AP/线索/疑点/胜负)    │ ←→ │ DeepSeek/Claude  │
│ 推理复盘区/档案库/编辑器 │    │ 工具执行器 + 消息历史管理      │    │ 等(多提供商切换) │
└───────────────────────┘    │ 状态快照压缩 + 回合协议注入     │    └──────────────────┘
                             │ 正文质量保障(占位/截断/选项检测) │
                             └────────────────────────────────┘
```

- **AI 输出两样东西**:① 叙事正文(玩家看到的文字)② 工具调用(改变状态的指令)
- **引擎执行工具并渲染 UI**:正文进描述区,工具调用改状态、状态栏由数据渲染
- **AI 不维护任何数值**:状态快照每轮由引擎注入,AI 只读
- **AI 输出受四重校验**:空泛占位文本、正文夹带选项列表、被 max_tokens 截断的正文,都会被引擎检测并强制重写,玩家永远不会看到残缺的叙事

## 二、技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端框架 | React 19 + Vite 8 + TypeScript 6 | 严格模式全开 |
| 样式 | Tailwind CSS v4 | 暗色氛围(slate-950 + violet/amber 点缀) |
| 状态管理 | Zustand v5 | 单一 store 持有引擎会话 |
| LLM API | DeepSeek(默认,OpenAI 兼容) | 前端可实时切换:GPT/Kimi/智谱/通义/Claude(Anthropic 协议) |
| 流式输出 | SSE 逐块转发 | 思维链(reasoning_content)与正文均实时增量显示 |
| 测试 | tsx + 脚本 | `scripts/smoke.ts`(冒烟)、`scripts/playtest.ts`(自动试玩) |
| 版本管理 | git(本地) | 每阶段完成即提交,可随时回退 |

## 三、目录结构

```
mystery-engine/
├── index.html              # 入口 HTML
├── vite.config.ts          # Vite 配置 + /api 代理(动态转发/注入 Key/规则读写/游玩记录/档案库)
├── tsconfig.json           # TS 严格模式配置
├── .env                    # DEEPSEEK_API_KEY(已被 .gitignore 排除,绝不入库)
├── config/
│   └── system-prompt.md    # ★ 游戏风味规则(用户可编辑,前端编辑器读写)
├── logs/
│   └── latest-game.jsonl   # 游玩记录(每回合自动追加,新开局清空,排查剧情问题)
├── saves/
│   └── archive/            # 结局档案(每个完结案件一个 JSON;单一数据源,可直接读文件分析)
├── scripts/
│   ├── smoke.ts            # 冒烟测试:引擎全链路(直连 API)
│   └── playtest.ts         # 自动试玩:模拟玩家多回合,观察 AI 行为
└── src/
    ├── main.tsx            # 入口
    ├── App.tsx             # 阶段路由(lobby / scene-select / difficulty-select / playing / ended)
    ├── store.ts            # Zustand store:持有 GameSession,包装引擎调用(busy/error/回放/归档/游玩日志)
    ├── config.ts           # LLM 提供商配置(前端实时切换,localStorage)
    ├── archive.ts          # 结局归档(saves/archive/ 本地文件,经 /api/archive 读写)+ 防同质化
    ├── log.ts              # 游玩记录写入(调用 /api/log)
    ├── engine/             # ★ 引擎核心(纯逻辑,零 React 依赖,可独立测试)
    │   ├── types.ts        # 所有类型定义(Clue/Suspicion/GameState/ToolCall...)
    │   ├── state.ts        # 状态机:工具执行器 + 硬规则(胜负边界)
    │   ├── tools.ts        # 工具协议:13 个工具的 JSON Schema 定义
    │   ├── llm.ts          # LLM 封装:OpenAI 兼容流式 + Anthropic 转换 + 截断检测
    │   ├── prompt.ts       # 系统提示词(引擎骨架,不可改)+ 动态加载 config/system-prompt.md
    │   └── game.ts         # 回合控制器:消息组装/工具循环/历史裁剪/正文质量保障
    └── ui/                 # 界面组件
        ├── layout.tsx      # 背景氛围 + HUD(AP 条/负面影响/档案库/规则/API 按钮)+ 思考指示器
        ├── Lobby.tsx       # 游戏大厅(点击开始才请求场景,启动不自动生成)
        ├── SceneSelect.tsx # 场景选择(三卡片)
        ├── DifficultySelect.tsx  # 难度选择(可返回重选剧情)
        ├── MainPlay.tsx    # 主战场(描述区/状态栏/推理复盘区/关系图/回放/选中即发送)
        ├── StatusPanel.tsx # 线索/疑点列表
        ├── ReasoningPanel.tsx    # 内嵌推理复盘区(替代思维殿堂弹窗,0 AP,AP=0 高亮)
        ├── ClueGraph.tsx   # 线索关系图(环形 SVG,由数据渲染)
        ├── HistoryModal.tsx      # 剧情回放(全部历史正文,新内容在最下)
        ├── ArchiveModal.tsx      # 结局档案库(已完结案件,含完整回放)
        ├── ApiSettings.tsx       # API 切换面板(提供商/模型/Key/地址,实时生效)
        ├── PromptEditor.tsx      # 游戏规则编辑器(读写 config/system-prompt.md)
        ├── Ending.tsx      # 结局结算
        └── renderText.tsx  # AI 正文标记渲染器(💬/💭/🔍/⚠️/🎯/加粗/对话高亮)
```

## 四、引擎设计(核心)

### 4.1 游戏状态(GameState)

引擎维护的唯一数据源,包含:阶段(phase,含 lobby)、难度、AP(0-5)、负面影响(0-3)、线索列表(带分类图标)、疑点列表、线索关系、本轮选项、推理复盘状态、结局信息。**AI 只能通过工具调用修改,不能直接输出状态**。

### 4.2 工具协议(13 个工具)

| 工具 | 作用 | 触发时机 |
|---|---|---|
| `set_scene_options` | 提供 3 个场景选项(自动重置游戏) | 开局/切换场景 |
| `start_game` | 确认难度进入游戏(幂等) | 开局 |
| `set_scene` | 更新场景名/简述 | 移动 |
| `spend_ap` | 扣行动点 | 普通行动 |
| `award_ap` | 奖励行动点(🎯 关键发现) | 关键突破 |
| `add_clue` | 登记线索(分类+是否关键) | 新发现 |
| `add_suspicion` | 登记疑点 | 新疑问 |
| `resolve_suspicion` | 解决疑点(按编号) | 疑点查明 |
| `add_link` | 建立线索关系(关系图数据源) | 逻辑关联 |
| `add_negative_impact` | 负面影响 +1(必须体现于剧情) | 鲁莽行为 |
| `set_options` | 提供 1-4 个行动选项(引擎自动追加固定选项) | 每轮必调 |
| `feedback_mind_palace` | 推理反馈(guide/correct/complete) | 假说提交 |
| `accuse` | 最终指控判定(胜利/失败) | 指认 |

### 4.3 硬规则(引擎保证,AI 无法绕过)

- 负面影响 ≥ 3 → 【社交失败】自动结束
- AP = 0 → 开放指控(推理复盘区红色高亮,最后机会)
- AP 上限 5、负面上限 3,工具执行时钳制
- 这些边界在 `state.ts` 的 `enforceHardRules` 中,不依赖 AI 自觉

### 4.4 回合循环(runTurn)

```
玩家行动 → 引擎组装消息(规则 + 状态快照 + 历史 + 回合协议)
        → AI 回复(正文 + 工具调用)
        → 引擎执行工具、结果回传 → AI 继续 → 直到无工具调用(上限 4 轮)
        → 正文质量校验(四重检测) → 正文入描述区,状态入 UI
```

**关键工程决策**:

1. **状态快照**(`buildSnapshot`):每轮把状态压缩为带编号的文本(`[1]🔍 物证:xxx`),AI 用编号引用线索/疑点。AI 不背账本,上下文占用大减。
2. **回合协议注入**(`ACTION_PROTOCOL`):每条玩家消息末尾注入「本回合必须:写正文/登记/给选项/不重复」,离模型注意力最近,遵循度远高于躺在 system 里的规则(实测有效)。协议含节奏限制(单回合最多 2 线索/1 疑点/1 事件,防止剧情跳跃)。
3. **正文质量保障(四重检测)**:任何一轮最终正文被判定不合格,引擎回弹一轮「只准输出正文、不给工具」的强制请求:
   - **空泛占位**:空、<8 字、「已生成回应完毕」「等待玩家下一步行动」等占位话
   - **夹带选项列表**:正文含「选项:」或连续序号行(A./1./-)——选项只能由 set_options 生成
   - **生成截断**:`finish_reason=length`(推理思考挤占输出预算导致正文被硬截断)
   - **工具空转**:连续 2 轮「无正文+纯 set_options」提前结束;同回合重复 set_options 不再执行
4. **引擎兜底**:AI 忘调 `spend_ap` 自动补扣;忘调 `set_options` 回弹强制补调;漏调 `start_game` 回弹补调(否则界面停留在难度选择)。
5. **max_tokens 64K**:thinking 与正文共享输出预算,8192 会被长思考占满截断(实测复现);64K 是上限不是目标,按实际生成计费,设高不增加成本。请求超时 10 分钟与之匹配。

### 4.5 历史管理

- 滑动窗口(最近 12 条),裁剪时**保证 tool 消息与其前导 assistant(tool_calls) 成对**,否则 API 报 400(已修复的坑)。
- 玩家动作在 runTurn 开始前提前提取(长工具回合裁剪历史后不会丢失回放动作)。
- 推理复盘/指控回合不注入选项协议(无需新选项)。

## 五、提示词配置(重要)

系统提示词分两部分:

| 部分 | 位置 | 能否编辑 |
|---|---|---|
| 引擎骨架(铁律/工具协议/推理与指控流程) | `src/engine/prompt.ts` | ❌ 改坏会破坏游戏 |
| 游戏风味规则(内容规则/难度差异/NPC 行为/文风/玩家偏好) | **`config/system-prompt.md`** | ✅ **前端「📝 规则」按钮直接编辑,保存后下一回合即生效** |

想调整玩法(案件类型偏好、氛围、禁项等),用前端「📝 规则」按钮编辑,或直接改 `config/system-prompt.md` 的玩家偏好区。测试脚本(Node 环境)会自动读取同一文件。

> 教训:测试脚本曾误覆盖此文件,已加 git 保护;改完记得 `git add config/system-prompt.md` 单独提交,防止内容丢失。

## 六、运行与测试

```bash
npm install          # 安装依赖
npm run dev          # 启动开发服务器(默认 http://localhost:5173)
npx tsc --noEmit     # 类型检查
npx vite build       # 生产构建

# 快捷启动:双击项目目录下的 start-dev.bat

# 冒烟测试(直连 API,不经浏览器;Windows PowerShell 下先设置环境变量)
$env:LLM_ENDPOINT="https://api.deepseek.com/chat/completions"
$env:DEEPSEEK_API_KEY="sk-xxx"
npx tsx scripts/smoke.ts

# 自动试玩(观察 AI 行为)
$env:DEBUG_TOOLS="1"   # 可选:打印每轮工具调用
npx tsx scripts/playtest.ts
```

API Key 放在 `.env`(`DEEPSEEK_API_KEY=sk-xxx`),由 Vite dev server 代理注入,前端代码零密钥、无 CORS 问题。前端「⚙️ API」面板可实时切换提供商(Key 存 localStorage,可为空时回退 .env 默认)。

游玩排查看 `logs/latest-game.jsonl`:每回合一行,含时间/阶段/回合/动作/工具调用/AP/线索数/正文前 2000 字。
完结案件档案在 `saves/archive/*.json`(前端档案库可导出 Markdown 全文或删除)。

## 七、校准历程(重要经验,后续接手者必读)

试玩发现的问题与解法:

| 问题 | 解法 |
|---|---|
| AI 不登记线索/疑点(全写正文里) | 系统提示词 + 回合协议强调「正文写了必须 add_clue 登记」 |
| AI 正文敷衍(只回「请做出你的选择」) | 回合协议第 1 条「正文是玩家唯一看到的叙事」+ 占位文本检测回弹 |
| AI 正文写「(已生成回应完毕,等待玩家下一步行动)」 | `isPlaceholderText` 检测占位模式 + 强制重写(要求 NPC 原话/细节) |
| 正文夹带选项列表(AI 把 set_options 又抄进正文) | `hasOptionList` 检测(「选项:」/连续序号行)+ 强制重写 |
| 正文被截断(停在引号中间) | `finish_reason=length` 检测 + max_tokens 8192→64K(thinking 共享预算) |
| AI 反复调 set_options 空转(一回合 4 次) | 同回合去重 + 连续 2 轮纯 set_options 提前结束循环 |
| AI 正文不衔接玩家行动(写总结句开场) | 协议要求第一段直接写行动结果,禁止氛围句/总结句开场 |
| 正文/工具反复横跳(强调一个忽略另一个) | 回合协议注入 user 消息(靠近注意力)+ 引擎强制回弹 |
| 重复调用工具(start_game 调两次) | 引擎幂等(start_game 已 playing 时直接放行)+ 协议「不重复调用」 |
| 历史裁剪导致孤儿 tool 消息 → API 400 | `trimHistory` 保证 tool 链成对 |
| 开局正文重复两次(连续点击剧情) | 流程重构:点剧情直接进难度选择,选完难度 AI 一次性开局 + store busy 防连点 |
| 选择难度后不进游戏(AI 漏调 start_game) | startGame 兜底:回弹一轮强制补调 start_game |
| 规则文件内容被误删 | git 单独提交 config/system-prompt.md,恢复用 `git show <旧提交>:config/system-prompt.md` |
| 档案库从 localStorage 迁移到文件的时机不对(点开始游戏才迁,档案库显示空) | App 挂载时即迁移(幂等:迁移成功才清空 localStorage,失败不删) |
| 思维链/正文「生成一点停一会」假流式 | 代理逐块转发 `reader.read()`/`res.write()`,禁止 `await text()` 缓冲 |
| 代理转发异常崩溃(ERR_HTTP_HEADERS_SENT) | `headersSent` 时只 `res.end()` 不再 setHeader |

**结论:DeepSeek 对 system 提示词的遵循是摇摆的,可靠做法是「协议注入 user 消息 + 引擎兜底 + 输出校验」,而不是把希望全押在提示词上。**

## 八、已实现功能

- ✅ 游戏大厅:启动不自动生成,点击开始才请求场景
- ✅ 完整开局流程:场景选择(3 卡片)→ 难度选择(可返回)→ 一次性开局(场景+难度)
- ✅ 回合制调查:选项/自由行动/0AP 追问判定/AP 奖励/引擎兜底扣费
- ✅ 线索/疑点系统:分类图标、关键线索、🔔 新增标记、疑点解决、线索关系图
- ✅ 推理复盘区(内嵌,替代思维殿堂弹窗):提交假说(0 AP)→ AI 反馈;AP=0 红色高亮开放指控
- ✅ 结局系统:真相大白/指认失败/AP 耗尽/社交失败 + 自动归档
- ✅ 结局档案库:本地文件 `saves/archive/` 单一数据源(含完整剧情回放),可导出 Markdown 全文、删除;开局注入历史案件防同质化;旧 localStorage 数据自动一次性迁移
- ✅ 剧情回放:全部历史正文,新内容在最下
- ✅ 正文渲染:💬 对话 / 💭 内心 / 🔍 观察 / ⚠️ 警告 / 🎯 关键发现 / **加粗** / 引号对话蓝色斜体
- ✅ 深度思考流式显示:所有阶段 AI 思考时全局 ThinkingIndicator + 增量输出
- ✅ 前端 API 切换:多提供商预设 + 自定义模型/Key/地址,实时生效
- ✅ 前端规则编辑器:读写 config/system-prompt.md(角色卡式体验)
- ✅ 游玩记录自动落盘:logs/latest-game.jsonl 每回合追加
- ✅ 硬规则:负面 3 次社交失败、AP=0 开放指控,引擎保证
- ✅ 正文质量保障:占位/选项列表/截断检测 + 强制重写
- ✅ 桌面快捷启动:start-dev.bat(项目目录内,相对路径)

## 九、后续路线(按优先级)

1. **案件真相预生成**(最重要,已暂停待做):当前 AI 边玩边编案情,中途可能漂移。方案:开局后先由一个 AI 调用把完整真相(凶手/手法/动机/证据清单/时间轴)写成结构化 JSON 存盘(如 `saves/`),GM 按真相演绎,防中途改设定。
2. **工具插件化**:工具定义模块化,新增「场景构建/人物性格/逻辑检查」等能力无需改核心循环。
3. **UI 打磨**:打字机效果、音效、移动端适配、更丰富的场景视觉。

## 十、接手指南(给下一个 AI/开发者)

1. **先读本 README**,再读 `src/engine/` 五个文件(按 types → state → tools → llm → game 顺序),最后看 UI 与 store。
2. **改游戏机制**:`state.ts`(工具执行/硬规则)+ `tools.ts`(工具 schema)+ `prompt.ts`/回合协议(规则描述)。四者必须同步改。
3. **新增工具**:tools.ts 加 schema → state.ts 加 executor → prompt.ts/回合协议提一句。三步即可,无需动 UI(UI 从状态数据渲染)。
4. **改 AI 行为**:优先改「回合协议」(game.ts)和系统提示词(prompt.ts),实测比改工具描述更有效;行为问题优先用「引擎检测 + 回弹」机制兜底,不要只押提示词。
5. **改 UI 视觉**:只动 `src/ui/`,引擎与 UI 完全解耦。
6. **验证**:改完先 `npx tsc --noEmit`,再跑 `playtest.ts` 观察 3 轮以上;实机问题让用户把 `logs/latest-game.jsonl` 给你,对着记录排查。
7. **git**:每完成一个功能点提交一次,`git log` 可回溯,`git reset --hard <commit>` 回退;`config/system-prompt.md` 建议单独提交防误覆盖。

## 十一、参考文档(原始需求)

用户目录 `C:\Users\Administrator\Desktop\游戏记录\` 下的:
- **导图 -哈基米优化版本 - 2.md**:推理游戏规则蓝本(思维殿堂/0AP追问/微表情等)
- **导图 -沉浸式.md**:沉浸感规则(五感法则/Show Don't Tell)——**建议合并进提示词的精华**
- **游戏模板.md / 导图.md**:早期版本(整合线索机制已被思维殿堂替代)
- **互动叙事 _分支故事.md**:经营模拟游戏模板(另一条产品线,引擎可复用)
- **游戏提示词.md**:最初的 React 前端构想(本项目的 UI 方向来源)
- **游戏流程记录.md**:用户痛点记录(格式问题/线索关系混乱——已由引擎架构根治)

---

*项目状态:核心闭环完成,正文质量保障体系就绪。后续开发见「后续路线」。*
