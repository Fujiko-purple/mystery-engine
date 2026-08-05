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
| LLM API | DeepSeek(默认,OpenAI 兼容) | 前端可实时切换:GPT/Kimi/智谱/通义/Claude(Anthropic 协议)/opencodego 中转(自定义端点) |
| 流式输出 | SSE 逐块转发 | 思维链(reasoning_content)与正文均实时增量显示 |
| 测试 | tsx + 脚本 | `scripts/edge-test.ts`(边界回归)、`scripts/smoke.ts`(冒烟)、`scripts/playtest.ts`(自动试玩)、`scripts/stress-test.ts`(压力)、`scripts/win-test.ts`(win 路径)、`scripts/truth-test.ts`(真相单测) |
| 版本管理 | git(本地) | 每阶段完成即提交,可随时回退 |

## 三、目录结构

```
mystery-engine/
├── index.html              # 入口 HTML
├── vite.config.ts          # Vite 配置 + /api 代理(动态转发/注入 Key/规则读写/游玩记录/档案库/生图)
├── tsconfig.json           # TS 严格模式配置
├── .env                    # DEEPSEEK_API_KEY(已被 .gitignore 排除,绝不入库)
├── config/
│   └── system-prompt.md    # ★ 游戏风味规则(用户可编辑,前端编辑器读写)
├── logs/
│   ├── latest-game.jsonl   # 游玩记录(每回合自动追加,新开局清空,排查剧情问题)
│   └── prompts/            # 调试记录(新开局清空)
│       ├── latest.jsonl   # 全量快照:每次 LLM 请求的完整上下文(精确复现)
│       └── chat.jsonl     # 增量对话流:每条消息只记一次+思维链(像聊天记录,无冗余)
├── saves/
│   └── cases/              # 案件档案:每案一文件夹 <案件名>/case.json(摘要+回放+真相)+ images/(本局场景图)
├── scripts/
│   ├── smoke.ts            # 冒烟测试:引擎全链路(直连 API)
│   ├── playtest.ts         # 自动试玩:真相预生成 + 模拟玩家多回合,观察 AI 行为
│   ├── stress-test.ts      # 压力测试:边界行为(自由行动扣费/负面/推理0AP/错误指控→lose)
│   ├── win-test.ts         # win 路径验证:深入调查后正确指控 → 真相大白
│   ├── truth-test.ts       # 真相预生成单测:结构校验/审查/导演备忘录/套路提示
│   └── edge-test.ts        # 边界回归:纯逻辑覆盖引擎边界(终局守卫/null 元素/NaN 兜底/真相校验等,秒级不调 API)
└── src/
    ├── main.tsx            # 入口
    ├── App.tsx             # 阶段路由(lobby / scene-select / difficulty-select / playing / ended)
    ├── store.ts            # Zustand store:持有 GameSession,包装引擎调用(busy/error/回放/归档/游玩日志)
    ├── config.ts           # LLM 提供商配置(前端实时切换,localStorage)
    ├── archive.ts          # 结局归档(saves/cases/ 本地文件,经 /api/cases 读写)+ 防同质化
    ├── log.ts              # 游玩记录写入(调用 /api/log)
    ├── engine/             # ★ 引擎核心(纯逻辑,零 React 依赖,可独立测试)
    │   ├── types.ts        # 所有类型定义(Clue/Suspicion/GameState/ToolCall...)
    │   ├── state.ts        # 状态机入口:applyTool(查注册表)+ 硬规则/收尾检查
    │   ├── tool-def.ts     # 工具插件化类型(ToolDef: schema+executor+limit+元数据)
    │   ├── tools/          # 15 个工具插件(每个一个文件)+ index.ts 注册表 + shared.ts 共享函数
    │   ├── llm.ts          # LLM 封装:OpenAI 兼容流式 + Anthropic 转换 + 截断检测
    │   ├── prompt.ts       # 系统提示词(引擎骨架,不可改)+ 动态加载 config/system-prompt.md
    │   └── game.ts         # 回合控制器:消息组装/工具循环/历史裁剪/正文质量保障
    └── ui/                 # 界面组件
        ├── layout.tsx      # 背景氛围 + HUD(AP 条/负面影响/档案库/规则/API 按钮)+ 思考指示器
        ├── Lobby.tsx       # 游戏大厅(点击开始才请求场景,启动不自动生成)
        ├── SceneSelect.tsx # 场景选择(三卡片)
        ├── DifficultySelect.tsx  # 难度选择(可返回重选剧情)
        ├── MainPlay.tsx    # 主战场(描述区/状态栏/推理复盘区/关系图/回放/选中即发送)
        ├── StatusPanel.tsx # 档案侧栏(线索/疑点,紧凑列表+滚动收纳,完整显示不截断)
        ├── ReasoningPanel.tsx    # 内嵌推理复盘区(替代思维殿堂弹窗,0 AP,AP=0 高亮)
        ├── ClueGraph.tsx   # 线索关系索引(按关系分组的中文文本清单+未关联断链提示)
        ├── HistoryModal.tsx      # 剧情回放(全部历史正文,新内容在最下)
        ├── SceneImage.tsx        # 场景配图(生图)三态组件:成功图卡/加载占位/失败重试
        ├── ArchiveModal.tsx      # 结局档案库(已完结案件,含完整回放)
        ├── ApiSettings.tsx       # API 切换面板(提供商/模型/Key/地址,实时生效)
        ├── PromptEditor.tsx      # 游戏规则编辑器(读写 config/system-prompt.md)
        ├── Ending.tsx      # 结局结算
        ├── Icon.tsx        # 细线 SVG 图标库(统一视觉语言,替代散落 emoji)
        └── renderText.tsx  # AI 正文标记渲染器(💬/💭/🔍/⚠️/🎯/加粗/对话高亮)
```

## 四、引擎设计(核心)

### 4.1 游戏状态(GameState)

引擎维护的唯一数据源,包含:阶段(phase,含 lobby)、难度、AP(0-5)、负面影响(0-3)、线索列表(带分类图标)、疑点列表、线索关系、本轮选项、推理复盘状态、结局信息。**AI 只能通过工具调用修改,不能直接输出状态**。

### 4.2 工具协议(15 个工具,插件化)

> **插件化**:每个工具一个文件(`src/engine/tools/<name>.ts`)导出 `ToolDef`(schema + executor + 可选
> `limit/singleton/isOptionsTool/isSceneChange/truthOnly`),注册表 `tools/index.ts` 统一派生
> `TOOLS`(发给 LLM)/`EXECUTORS`(applyTool 查表)/`ROUND_LIMITS`(每回合上限)/`TOOL_BY_NAME`(元数据)。
> 新增工具 = 新建工具文件 + 在 `TOOL_DEFS` 注册,核心循环零改动。共享函数在 `tools/shared.ts`(只依赖 types,打破 import 循环)。

> AP 扣费已引擎化:玩家点击行动即自动扣除(选项按标注 cost、自由行动 1 点),
> AI 无需也不能调用扣费工具——「忘扣/多扣/乱扣」整类 bug 从架构上消除。

| 工具 | 作用 | 触发时机 |
|---|---|---|
| `set_scene_options` | 提供 3 个场景选项(自动重置游戏) | 开局/切换场景 |
| `start_game` | 确认难度进入游戏(幂等) | 开局 |
| `set_scene` | 更新场景名/简述 | 移动 |
| `award_ap` | 奖励行动点(🎯 关键发现,自动登记线索) | 关键突破 |
| `add_clue` | 登记线索(分类+是否关键) | 新发现 |
| `add_suspicion` | 登记疑点 | 新疑问 |
| `resolve_suspicion` | 解决疑点(按编号) | 疑点查明 |
| `add_link` | 建立线索关系(关系图数据源) | 逻辑关联 |
| `add_negative_impact` | 负面影响 +1(必须体现于剧情) | 鲁莽行为 |
| `set_options` | 提供 1-4 个行动选项(引擎自动追加固定选项) | 每轮必调 |
| `feedback_mind_palace` | 推理反馈(guide/correct/complete) | 假说提交 |
| `accuse` | 最终指控判定(胜利/失败) | 指认 |
| `add_easter_egg` | 旧案人物正文客串登记 🍀(不进线索) | 剧情彩蛋 |
| `add_scene_image` | 登记画面描述(生图提示词,limit≤1) | 切场景/进关键地点 |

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
3. **正文质量保障(多检测)**:任何一轮最终正文被判定不合格,引擎回弹一轮「只准输出正文、不给工具」的强制请求:
   - **空泛占位**:空、<60 字、「已生成回应完毕」「等待玩家下一步行动」等占位话(只拦极端糊弄;有效精炼正文按风格放行——字数不是质量标准,正文内容标准在 config 可编辑)
   - **总结-指导型**:「正文已在上一段呈现」「已登记你找到…」「接下来…由你决定」等机制总结代替叙事
   - **重复开头**:与上一回合正文公共前缀 ≥12 字(AI 复制旧文本糊弄)
   - **夹带选项列表**:正文含「选项:」或连续序号行(A./1./-)——选项只能由 set_options 生成
   - **生成截断**:`finish_reason=length`(推理思考挤占输出预算导致正文被硬截断)
   - **工具空转**:连续 2 轮「无正文+纯 set_options」提前结束;同回合重复 set_options 不再执行
4. **引擎兜底**:AP 由引擎自动扣除(确定性,无 spend_ap 工具);忘调 `set_options` 回弹强制补调;漏调 `start_game` 回弹补调(否则界面停留在难度选择)。
5. **max_tokens 128K**:thinking 与正文共享输出预算,8192 会被长思考占满截断(实测复现);现设 128K(opencodego/DeepSeek v4 实测支持,256K 也过,128K 是输出上限×超时窗口的平衡)——上限不是目标,按实际生成计费,设高不增加成本。请求超时 15 分钟与之匹配。

### 4.5 真相预生成(防中途改设定)

选完难度后、开局前,引擎先单独调用 AI 生成「案件真相」作为本局权威设定:

```
真相生成(save_case_outline 工具,强制结构)→ 引擎最小完整集校验
  → 独立审查官(第二视角,固定格式 PASS/FAIL)→ 修正轮
  → 每回合完整注入 system 尾部(导演备忘录,不压缩,不受历史裁剪影响)
  → 结局时才随档案落盘 saves/cases/(中途退出不留文件)
```

- **形态适配**:`caseType` 由 AI 自选(murder=凶案 / mystery=悬疑 / daily=日常轻推理)。
  校验是「最小完整集」:谜题+真相+证据(≥1)+角色(≥1)必填,数量零强制——
  日常轻推理一条关键证据、一个角色也成立;凶手/手法仅凶案形态必填
- **审查官**:独立第二次调用(非自评),按形态清单查动机/手法/证据链/误导,输出固定格式
  由引擎解析;FAIL 时意见回传修正轮(最多 2 次),修正后仅结构校验即接受
- **失败处理**:自动重试有上限;全部失败抛分类错误(网络/API/内容),
  错误栏显示原因 + 「🔄 重试」按钮重新走流程,**绝不静默降级开局**
- **防同质化**:真相生成请求注入「历史案件摘要」(结局时 AI 写的 summary,
  完整注入不截断,最多 10 条)——AI 知道玩过的诡计/人物/手法,生成时规避或变异
- **导演备忘录**:真相完整 JSON 格式化注入 system 尾部(每请求重建),纪律明确:
  未揭示真相严禁泄露、玩家发现须对应证据链、剧情推进遵循节点

### 4.6 历史管理

- 滑动窗口(最近 12 条),裁剪时**保证 tool 消息与其前导 assistant(tool_calls) 成对**,否则 API 报 400(已修复的坑)。
- 玩家动作在 runTurn 开始前提前提取(长工具回合裁剪历史后不会丢失回放动作)。
- 推理复盘/指控回合不注入选项协议(无需新选项)。

### 4.7 场景配图(生图)链路

全流程**只有一个 LLM(剧情 AI),没有并发子 AI 生成提示词**——生图 API(通义万相)只吃完整 prompt,不理解也不对话:

```
剧情 AI(唯一 LLM) 调 add_scene_image,写 scene_prompt=画面内容(氛围/光线/物证,30-80字)
   ↓ 引擎只存进 state.scenePrompt,不发起任何生图
回合结束(store 收尾): 拼 prompt = [玩家风格前缀] + [AI 画面描述](切场景 AI 漏调时兜底用场景名)
   ↓ POST /api/image(vite 代理,provider 可插拔:dashscope/pollinations)
通义万相 qwen-image 生图 → 下载转 base64 → 前端 canvas 压缩(最长边 1280 JPEG) → 图卡弹出
```

- **风格前缀前端可编辑**(外观设置「场景配图」输入框,存 localStorage):引擎统一拼在每张图前,剧情 AI 不需要看到它——AI 只负责画面内容,画风由引擎统一(避免 AI 重复抄写风格词导致浪费/风格漂移)
- **服务接入前端可配**(外观设置「生图服务」):通义万相(默认,key 留空回退 .env)/OpenAI 兼容自定义端点(需自带 key,SSRF 防护)/免费兜底,模型与端点可填——**换生图 AI 无需改代码**;**「测试连接」按钮**验证 key/端点(不发实际生图)
- **关键时配图**:触发条件从「切换场景」放宽到「新场景/关键地点/重要环境/重大发现时」(实证:AI 思维链「还在7号包厢内不算新场景,可以不加」→ 一局只 1 张图);`scene_prompt` 结构化【地点+光线+氛围+关键物证+视角】贴合正文细节,生图更精准
- **开关关闭时 AI 完全不知配图**:开关关 → 隐藏 `add_scene_image` 工具 + 协议引导句(占位符替换为空),AI 不白调工具、不浪费 token
- **去重**:按完整 prompt——同描述不重复生成;AI 新描述/切场景自动重新生成;失败图卡「点击重试」重发当前描述
- **限流与成本**:通义万相免费档 429 限流频繁、单张 30-100 秒,引擎自动重试一次,仍失败提示手动重试;原图可达 7MB,前端压缩防卡顿;生图与识图(deepseek-eyes)免费额度相互独立、不共享
- **图随案存**:本局所有场景图缓存在 store,结局归档时写入 `saves/cases/<案件>/images/`,档案库可回看图集

## 五、提示词配置(重要)

系统提示词分两部分:

| 部分 | 位置 | 能否编辑 |
|---|---|---|
| 引擎骨架(铁律/难度差异/工具协议/推理与指控流程) | `src/engine/prompt.ts` | ❌ 改坏会破坏游戏(难度档位与 UI/enum 绑定,加新难度需改代码) |
| 游戏风味规则(内容规则/NPC 行为/正文标准/文风/**GM 风格**) | **`config/system-prompt.md`** | ✅ **前端「📝 规则」按钮直接编辑,保存后下一回合即生效** |

> **GM 风格**:开局导语与全部正文的叙述口吻,在 config「# GM 风格」区块自由切换
> (内置轻小说/轻快可爱/严肃冷峻示例,整段替换即可)。风格是语气,引擎机制层不变。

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

# 自动试玩(真相预生成 + 观察 AI 行为)
$env:DEBUG_TOOLS="1"   # 可选:打印每轮工具调用
npx tsx scripts/playtest.ts

# 真相预生成单测(结构校验/审查/导演备忘录/套路提示)
npx tsx scripts/truth-test.ts

# 边界回归测试(纯逻辑,不调 API,秒级:终局守卫/null 元素/NaN 兜底/真相校验等)
npx tsx scripts/edge-test.ts

# ── 用 opencodego 套餐测试(默认,直连公共端点,OpenAI 兼容)──
# 端点 opencode.ai/zen/go(用户订阅的 opencodego 中转);模型用 LLM_MODEL 覆盖
$env:LLM_ENDPOINT="https://opencode.ai/zen/go/v1/chat/completions"
$env:DEEPSEEK_API_KEY="sk-xxx"   # opencodego 密钥(存 .env 的 OPENCODEGO_API_KEY)
$env:LLM_MODEL="deepseek-v4-flash"  # 默认 go 订阅的 v4flash;近期人多,503/Router.Unavailable 属正常,多重试几次即可
npx tsx scripts/playtest.ts

# ── 场景配图(生图)配置 ──
# .env 填 DASHSCOPE_API_KEY=sk-xxx(阿里云百炼/通义万相,与 deepseek-eyes 识图同平台)
# 可选环境变量:IMAGE_GEN_PROVIDER=dashscope(默认)|pollinations(免费兜底,中文支持不稳,仅体验)
#   IMAGE_GEN_MODEL=qwen-image-3.0-pro(DashScope 生图模型)
# 前端「外观设置 → 场景配图」开关打开即生效;无 key 时打开会提示「未配置」而非报错
# 注意:qwen-image 走 DashScope 原生 multimodal-generation 端点(compatible-mode 不支持);
# 免费档 429 限流频繁(实测 3/4 次限流)、单张 30-100 秒——引擎自动重试一次,仍失败图卡显示「点击重试」
```

API Key 放在 `.env`(`DEEPSEEK_API_KEY=sk-xxx`),由 Vite dev server 代理注入,前端代码零密钥、无 CORS 问题。前端「⚙️ API」面板可实时切换提供商(Key 存 localStorage,可为空时回退 .env 默认)。

游玩排查看 `logs/latest-game.jsonl`:每回合一行,含时间/阶段/回合/动作/工具调用名/AP/线索数/正文前 2000 字(回合级摘要;系统报错在 dev server 控制台)。
调试记录在 `logs/prompts/`:`latest.jsonl` = 每次 LLM 请求的全量上下文(精确复现 AI 看到的一切);`chat.jsonl` = 增量对话流(每条消息一次+思维链,像聊天记录,看 AI 思考轨迹)。排查「AI 为什么这么写」时把这两个文件交给开发者。
完结案件档案在 `saves/cases/<案件名>/case.json`(每案一个文件夹:摘要+回放+真相+images/ 场景图;前端档案库可导出 Markdown 全文或删除)。目录名 = 剧情名(自动清理非法字符),同名案件自动加 -2/-3 后缀;旧版平铺 `game-*.json` 会自动迁移为文件夹。

## 七、校准历程(重要经验,后续接手者必读)

试玩发现的问题与解法:

| 问题 | 解法 |
|---|---|
| AI 不登记线索/疑点(全写正文里) | 系统提示词 + 回合协议强调「正文写了必须 add_clue 登记」 |
| AI 正文敷衍(只回「请做出你的选择」) | 回合协议第 1 条「正文是玩家唯一看到的叙事」+ 占位文本检测回弹 |
| AI 正文写「(已生成回应完毕,等待玩家下一步行动)」 | `isPlaceholderText` 检测占位模式 + 强制重写(要求 NPC 原话/细节) |
| AI 正文写成「结果总结+下一步指导」(「正文已在上一段呈现/请继续调查/由你决定」)——真相注入后 AI 知道结果,信息收集类回合只交付结果不写叙事 | 占位检测扩总结-指导型模式;协议+导演备忘录纪律:必须描写调查过程(翻开/看到/听到/环境),即使结果已定也要让玩家经历发现过程 |
| AI 调 spend_ap 导致忘扣/多扣/乱扣(追问被扣两次、回弹轮多扣、开局误扣) | **根治:移除 spend_ap 工具,扣费引擎化**(点击即扣,选项按标注 cost、自由行动 1;防御代码三套全删,剩 8 行 autoChargeAp) |
| AP 耗尽中途误触发:回合内先扣到 0 又因 award_ap 恢复(1→0→2),弹窗已触发且不撤销 | AP 耗尽检查移到回合收尾(checkApExhausted,基于最终 AP) |
| AP 规则模糊:「自由行动 0 还是 1」由 AI 判定,追问类行为标准自相矛盾、判定不稳定 | 规则定死:自由行动一律 1 AP(引擎强制),仅提交推理 0 AP |
| AI 在开局重复调 save_case_outline(导演环节工具仍暴露在工具列表) | GAME_TOOLS 过滤:游戏回合不暴露导演工具 |
| 提交推理被引擎兜底扣 1 AP(实测 AP 1→0) | mindPalaceSubmit countTurn=true→false(推理不扣 AP、不计回合) |
| 推理 complete 后玩家要重新输入同一份真相再指认 | complete 后自动把推理文本预填进指控框,一键确认 |
| AI 推理验证对照真相导致剧透/否定自洽推理 | AI 知道真相(导演备忘录),判定时忍不住用真相否定玩家的自洽推理、直接说「凶手是X」 | 验证标准改「自洽性」:判断推理在已发现线索下是否说得通,不对照真相;自洽但错误的推理可通过(主人公确信是真相),真相由终局判定揭晓、后日谈说明 |
| AI 正文跳过过程直接给结果(「配电房之行结束,你手里多了一张纸条」) | 协议:正文必须以玩家行动开头转述过程(「你到了X之后…」),先过程后发现 |
| 凶手当面承认/人赃并获后,仍被引擎强制重复指认(AP 耗尽) | 协议第 6 条结案时机:真相已当面揭示时,正文描写后直接调 accuse 结算 |
| 无凶手的剧情(日常/谜案)复盘区却显示「指认凶手」 | 终局判定文案按 caseTruth.murderer 形态适配(有凶手=指认,无=揭示真相) |
| 规范 AI 字数(「常规≥150字」)反成累赘(AI 数不清字数,凑字数分心) | 改为内容标准(放 config 可编辑):开局/常规正文「应包含什么」,不规定字数 |
| 每次请求全量 dump 上下文,历史重复 N 次(一局 300KB) | 增量对话流 chat.jsonl:每条消息只记一次+思维链,无冗余(全量快照保留在 latest.jsonl 供精确复现) |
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
| 真相硬性要求「证据链≥3/NPC≥2/三阶段」会逼 AI 编造冗余内容 | 形态适配:caseType 自选,校验=最小完整集(数量零强制),日常轻推理一条证据也成立 |
| 防同质化只注入案件名,AI 不知道玩过的套路 | 注入「历史案件套路」(结局后提炼 review,诡计/核心人物/手法,优先于 summary) |
| 真相生成失败时玩家卡在选难度后 | 失败分类提示(网络/API/内容)+ 重试按钮重新走流程,绝不静默降级 |
| 思维链/正文「生成一点停一会」假流式 | 代理逐块转发 `reader.read()`/`res.write()`,禁止 `await text()` 缓冲 |
| 代理转发异常崩溃(ERR_HTTP_HEADERS_SENT) | `headersSent` 时只 `res.end()` 不再 setHeader |
| 弹窗被 sticky HUD 裁剪(只剩下半身,无法关闭) | HUD 加 sticky 后成为 positioned 祖先,fixed 弹窗相对 HUD 而非视口定位 | 弹窗组件(档案库/API/规则/回放/结局)createPortal 到 document.body |
| 真相生成后崩溃「undefined.join」 | AI 生成的 timeline 条目可能缺 keyBeats,最小完整集校验不管可选字段结构,导演备忘录构建时崩溃 | 双保险:save_case_outline 落盘前结构修补(sanitize)+ formatTruthMemo 容错 |
| AI 单回合 14 次工具调用(节奏超标) | 工具循环内反复纠结流程位置,协议约束未拦住 | 引擎 ROUND_LIMITS 硬限制:add_clue≤3/疑点≤2/解决≤2/关系≤4/奖励≤1,超限直接拒绝 |
| set_options 去重提示被 AI 误解 | 「请直接输出正文结束本回合」被理解成「以后都不用调工具」→ 空转 | 提示改为「本回合尚未结束,可继续调用其他工具或输出正文」 |
| 线索被 line-clamp 截断(核心信息丢失) | 侧栏窄,截断后玩家看不到完整线索文本 | 取消截断完整显示,固定高度侧栏滚动收纳 |
| 页面能上下滑动(内容略超一屏) | 开局内容约 970px vs 视口 900px;Lobby min-h 为已删的桌面层设计的残留 | 主界面改视口内自适应:整页固定高度+三栏内部滚动+底部贴底;Lobby min-h 改 60vh |
| 新内容标注瞬间消失(AI 输出完就没了) | clearTurnFlags 在回合结束清 isNew,玩家看状态栏时已被清 | 清除移到下一回合开始(store wrap),标注保持到玩家看完整轮 |
| 流式正文后段消失 | mergeBodyText「长内容取最长」把工具循环第二轮正文丢弃 | 改拼接优先:新内容一律拼接,仅 set_scene/重复时替换 |
| mystery 形态被强制要求凶手(AI 每次真相生成纠结) | validateTruth 对 murder/mystery 都要求 murderer,与设计意图(仅凶案必填)矛盾 | 放宽为仅 murder 必填;工具描述明确 mystery 可有/可无凶手 |
| HUD 圆角 | 贴顶全宽直角条 | rounded-xl 圆角浮动条(边框+阴影) |
| 壁纸透出但卡片透明度无变化 | 全局暗角层(75% 黑)压在壁纸之上,卡片透出的壁纸被压暗 75% | 有壁纸时移除暗角/氛围层,壁纸暗度完全由明暗滑块控制 |
| 正文整块出现、打字机组件「从未生效」 | llm.ts 的 onText 回调从未被 store 接入(只接了思维链),正文本无流式 | 直接接入 onText 真流式(streamText 字段),删除打字机组件——流式输入与打字机动画冲突 |
| 开局导语写成完整剧情开场(781 字,与选项卡片不相干) | SCENE_PROTOCOL 只约束工具调用,未约束正文写法,AI 自由发挥 | 协议补:导语仅 50-100 字氛围渲染,严禁展开剧情/人物/案件细节;口吻由 config「GM 风格」控制 |
| 场景卡(开局大卡/回合窄条)与 HUD 顶栏信息重复 | 新组件复述了 HUD 已有信息 | 删除场景卡组件,场景名/难度/回合由 HUD 统一承担(用户习惯界面) |
| AI 在终局回合后幻觉出 start_game,撤销胜负/重置 AP/结局不归档 | start_game 无 ended 守卫,工具循环也无终局门 | start_game 加 ended 守卫 + 工具循环终局守卫(剩余工具拒绝执行并补全 tool 消息防孤儿) |
| set_scene_options/set_options 数组内 null 元素 → TypeError 中断回合并残留残缺工具链 | JSON schema 对多数提供商非强校验,AI 可输出 [null,{...}] | 逐元素判空(o?.x);set_options cost 同样 NaN 兜底 |
| award_ap 传非数值 amount → AP 永久 NaN,耗尽机制失效 | clamp 对 NaN 不设防(Math.min(Math.max(NaN,1),max)=NaN) | Number.isFinite 兜底;AP 满时不显示「+0 行动点」 |
| 全局 max_tokens=131072 被非 DeepSeek 预设(gpt/kimi/glm/qwen)以 400 拒绝 | 128K 仅 DeepSeek 系实测支持,其他预设上限远低 | max_tokens 按 provider 钳制:DeepSeek 128K / 其他 16K |
| vite 代理上游超时(600s)< 前端(900s),长生成被代理掐断且 truncated 检测失效 | 代理超时先触发,流式被干净 EOF 掐断,finish_reason 丢失 | 代理超时统一 900s,与前端 REQUEST_TIMEOUT 一致 |
| 推理/指控回合 AI 反馈覆盖主正文(玩家在看的剧情文本消失) | finishTurn 无条件把 lastText 设为 AI 反馈/空 | finishTurn 加 preserveLastText:推理/指控回合保留上回合剧情正文 |
| 结局后「再来一局」可并发双开局(init 唯一不查 busy 的入口) | Ending 按钮无 disabled,busy 期间仍可触发 init | init 加 busy 防护;新局重建 session(清旧局消息防泄漏);切场景清 messages |
| LLM 代理信任客户端 X-Api-Base,无 key 时转发 .env 默认 key(SSRF/Key 泄露) | 本地恶意进程可把默认 key 转发到任意服务器 | 无显式 X-Api-Key 时强制默认 base(仅自带 key 才允许自定义 base) |
| 结局写盘失败仍标记「已归档」(刷新后档案凭空消失) | saveArchiveEntry 不检查 res.ok | 返回是否成功,失败不误标已归档(仍打开结局卡片) |
| 剧情彩蛋轻量版(注入真相生成)导致彩蛋人物污染案件结构 | 真相生成要填满 npcs/关键证据/误导,AI 会把彩蛋人物复用成证人/报案人/误导源 | 改为正文层:候选池注入游戏回合上下文,add_easter_egg 工具只登记 🍀 不进线索,真相结构不含彩蛋人物 |
| 生图接 compatible-mode images/generations 返回 404 | qwen-image 只支持 DashScope 原生 multimodal-generation 端点,OpenAI 兼容层对它是空壳 | 改原生端点 `/api/v1/services/aigc/multimodal-generation/generation`,请求用 `input.messages`(chat 式),响应取 `output.choices[0].message.content[0].image` |
| 生图免费档 429 限流频繁、单张 30-100 秒 | qwen-image 免费/试用档 RPM 极低,切场景生图常失败且慢 | 引擎自动重试一次(等 8 秒)+ 图卡失败态「点击重试」+ 前端压缩(原图 2752x1536 PNG 达 7MB,canvas 压到 1280 JPEG 防卡顿) |

**结论:DeepSeek 对 system 提示词的遵循是摇摆的,可靠做法是「协议注入 user 消息 + 引擎兜底 + 输出校验」,而不是把希望全押在提示词上。**

## 八、已实现功能

- ✅ 游戏大厅:启动不自动生成,点击开始才请求场景
- ✅ 完整开局流程:场景选择(3 卡片)→ 难度选择(可返回)→ 一次性开局(场景+难度)
- ✅ 回合制调查:选项/自由行动/0AP 追问判定/AP 奖励/引擎兜底扣费
- ✅ 线索/疑点系统:分类图标、关键线索、🔔 新增标记、疑点解决、线索关系图
- ✅ 推理复盘区(内嵌,替代思维殿堂弹窗):提交推理(0 AP)→ 主人公自然转述推理+辩证自洽性;验证标准=「推理在已发现线索下是否自洽」而非「与真相一致」(自洽但错误的推理可通过,真相由终局判定揭晓);AP=0 红色高亮开放指控
- ✅ 结局系统:真相大白/指认失败/AP 耗尽/社交失败 + 自动归档
- ✅ 结局档案库:本地文件 `saves/cases/<案件名>/` 单一数据源(每案一文件夹:case.json 含完整剧情回放+真相,images/ 含本局场景图),可导出 Markdown 全文、删除;开局注入历史案件防同质化;旧 localStorage 数据自动一次性迁移;旧平铺档案自动迁移为文件夹
- ✅ 剧情回放:全部历史正文,新内容在最下
- ✅ 正文渲染:💬 对话 / 💭 内心 / 🔍 观察 / ⚠️ 警告 / 🎯 关键发现 / **加粗** / 引号对话蓝色斜体
- ✅ 深度思考流式显示:所有阶段 AI 思考时全局 ThinkingIndicator(呼吸灯+渐变框)+ 增量输出
- ✅ 正文流式显示:AI 生成时正文逐字增量出现(store 接入 onText,完成后切换为引擎处理后的最终正文)
- ✅ GM 风格配置:config「# GM 风格」区块自由切换主持人口吻,影响导语与全部正文
- ✅ 界面打磨:档案纸质感正文区(纸纹/双线框/金线/首行缩进)、细线 SVG 图标库、
  选项/线索渐入动画、对话式选项按钮、思考指示器呼吸灯
- ✅ 三栏对话式布局:左档案侧栏(线索/疑点,滚动收纳)/中正文流(正文衔接选项→推理复盘)/
  右关系图抽屉(fixed 浮层不挤正文);HUD、侧栏 sticky 固定,滑动不消失
- ✅ 底部 Minecraft 式状态条:AP 格+负面影响裸条(无卡片包裹),与自由行动输入栏
  一起 sticky 贴底,像 DS 对话一样始终可见
- ✅ 线索关系索引:环形图(SVG 符号迷宫)替换为按关系类型分组的中文文本清单
  「线索A 关系 线索B」+「未关联线索」断链提示(调查方向)——Obra Dinn/逆转裁判式
  的索引而非答案地图
- ✅ 剧情回放左抽屉:与现有剧情/线索同屏对照,不再全屏遮挡;抽屉 toggle 开关
- ✅ 外观设置:壁纸库(多图上传/切换/删除,存 saves/wallpapers/,canvas 压缩原图+缩略图)+
  背景明暗滑块(0%=原图无损)+ 界面卡片透明度统一管理(surface 类读 CSS 变量,一处调处处变;
  弹窗与固定栏保留较高不透明度)
- ✅ 弹窗交互:外观/档案库/规则/API 弹窗统一 ModalFrame——打开弹性弹出、关闭丝滑收回(动画播完才卸载,
  父级受控 open)、点击卡片外关闭、半透明玻璃背景(bg-slate-900/60 + backdrop-blur-md 透壁纸,遮罩 bg-black/40);
  档案详情滑动浮现返回图标(absolute 不占流防抽搐);说明性辅助文案提亮(slate-300/400);外观卡片 max-w-2xl
- ✅ 主界面视口内自适应:整页固定高度,三栏内部滚动,底部输入区贴底——页面永不滚动
- ✅ 前端 API 切换:多提供商预设 + 自定义模型/Key/地址,实时生效
- ✅ 前端规则编辑器:读写 config/system-prompt.md(角色卡式体验)
- ✅ 游玩记录自动落盘:logs/latest-game.jsonl 每回合追加
- ✅ 硬规则:负面 3 次社交失败、AP=0 开放指控,引擎保证
- ✅ 正文质量保障:占位/总结-指导/重复开头/选项列表/截断检测 + 强制重写
- ✅ 正文内容标准(config 可编辑):开局/常规正文「应包含什么」,按风格自由调
- ✅ 终局判定形态适配:无凶手剧情显示「揭示真相」而非「指认凶手」
- ✅ 结局卡片化:结算后停留原界面可复盘,卡片可开合,不再硬切结局页
- ✅ 关键发现:🎯 自动登记进线索栏(金色高亮),通知不再混入正文区
- ✅ 调试记录:全量快照 latest.jsonl + 增量对话流 chat.jsonl(含思维链)
- ✅ 真相预生成:选难度后生成权威设定(形态适配/独立审查/失败重试按钮),
  每回合导演备忘录注入防漂移;结局时随档案落盘(中途退出不留文件)
- ✅ 案件档案:一局一个文件(摘要+完整回放+真相),档案库可对照复盘「真相 vs 发现」
- ✅ 桌面快捷启动:start-dev.bat(项目目录内,相对路径)
- ✅ 大厅二次元风格:半透明圆角玻璃卡 + 金线 + 淡樱粉弹动按钮(贴合二次元壁纸)+ 卡片入场动画
- ✅ 惯性滚动:lenis 平滑滚动扩展到正文区/侧栏线索疑点/关系图抽屉/剧情回放/档案库弹窗(详情+列表)/规则编辑区
  (滚轮带物理滑行,allowNestedScroll 避免嵌套抢滚;弹窗滚动区用 active 参数跟随条件渲染延迟挂载)
- ✅ 新线索闪烁:线索/疑点/关系出现时背景闪烁 3 次后停在常亮高亮
- ✅ 剧情彩蛋:历史案件人物注入游戏回合上下文,AI 可在正文中以「背景路人」客串(add_easter_egg 工具登记 🍀;只标记不进线索,不污染案件结构;约 50% 概率触发)
- ✅ 场景配图(生图):AI 在新场景/关键地点/重要环境/重大发现时调 `add_scene_image` 描写画面(引擎兜底用场景名),异步生成插画插在正文上方(生图服务接入面板可换 AI:通义万相默认/OpenAI 兼容端点/免费兜底;三态图卡=成功 16:9+◈AI绘+lightbox+弹入动画+悬停效果/加载墨滴占位/失败重试;按 prompt 去重防重复生成;外观设置「场景配图」开关默认关防烧额度;生图风格前缀前端可编辑;结局时图随案存到 `saves/cases/<案件>/images/`,档案库可回看图集)
- ✅ 透明度滑块范围 0-100%(可拉到全透明只剩壁纸);去掉正文区/回放底部水平滚动条

## 九、后续路线(按优先级)

1. **多 API 切换实测**:自定义 OpenAI 兼容端点已实测(opencodego 直连公共端点 `opencode.ai/zen/go`,`LLM_MODEL` 覆盖模型,见「运行与测试」);Anthropic(Claude)转换路径已写入 llm.ts、切换 UI 已就绪,仍待实测。
2. **工具插件化**:已完成(2026-08-04),新增工具无需改核心循环。
3. **案件批量预生成**:离线生成案件库,开局秒进、断网可玩、同一案件可重玩。← **下一步主攻**
4. **场景配图(生图)**:已完成(2026-08-05)——AI 调 `add_scene_image` 写画面 + 风格前缀前端可编辑 + 图随案存 + 弹窗动画/惯性滚动;`DASHSCOPE_API_KEY` 已配置、生图实测通过,**待实机玩一局确认体验**(AI 是否稳定调工具/图是否贴场景)。后续扩展:人物/物证配图、多风格切换(贴合壁纸/复古悬疑/水墨)。
5. **UI 剩余打磨**:音效、移动端适配(三栏布局/抽屉/流式正文/档案质感已交付)。

## 十、接手指南(给下一个 AI/开发者)

1. **先读本 README**,再读 `src/engine/` 五个文件(按 types → state → tools → llm → game 顺序),最后看 UI 与 store。
2. **改游戏机制**:改工具定义在 `tools/<name>.ts`(schema+executor+limit),改硬规则/流程在 `state.ts`/`game.ts`,规则描述在 `prompt.ts`/回合协议。
3. **新增工具**:新建 `src/engine/tools/<name>.ts` 导出 `ToolDef`(schema+executor+可选 limit/singleton/isOptionsTool/isSceneChange/truthOnly),在 `tools/index.ts` 的 `TOOL_DEFS` 注册即可。核心循环零改动,无需动 UI(UI 从状态数据渲染)。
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
