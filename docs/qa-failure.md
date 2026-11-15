# QA-D 故障注入与持久化报告

- 日期：2026-11-15
- 仓库：mystery-engine
- 基线：61ec743（工作区含未提交改动；本报告不修改功能代码）
- 环境：Windows / Node v22.23.2 / npm 10.9.8
- 模型：**未调用真实模型**。使用 ChatTransport 注入、fetch/SSE mock、假 localStorage；被测配置名为 qa-model（测试桩），不消耗 API。
- 命令入口：scripts/qa-failure-test.ts（新增 QA 回归）

## 结论

本轮聚焦故障注入与持久化，**产品代码路径未发现新的失败**：

- 超时 / 4xx / 网络失败：回合状态、消息、AP 完整回滚。
- 非法 JSON：坏 SSE 事件被跳过；坏工具参数不崩溃、不写状态。
- 重复 submit：同 turnId 幂等；引擎单回合只请求一次，不重复线索/AP/turnCount。
- 部分提交：后段校验失败时不提交任何前段字段。
- 日志失败：网络拒绝、HTTP 500 均不影响游戏调用方。
- 刷新恢复：LLM profiles、模型选择、routing、pipeline topology 可往返；损坏 routing 回退 selection。
- 档案：读取/保存/删除的 500、坏 JSON、网络拒绝均有安全兜底；档案文件在 dev server 重启后仍可读取，删除生效。
- 路由失效：无效 stage 覆盖回退 role；损坏 routing 回退 selection。

## 命令与结果

| 命令 | 结果 | 备注 |
|---|---|---|
| npx tsx scripts/qa-failure-test.ts | 通过：49 通过 / 0 失败 | 本轮 QA 主测试 |
| npm test | 通过：457 通过 / 0 失败 | pipeline 84、edge 60、schema-trace 35、domain 56、graph 5、turn 48、context 53、operator 67、QA 49 |
| npm run typecheck | 通过 | 生产 src |
| npm run typecheck:all | 失败（外部 scratch 文件） | scripts/_qa-ui.ts 有未闭合字符串；该文件不是本轮新增，也不是产品源码，见「失败与边界」 |
| npm run build | 通过 | 仅有既有 Vite config/chunk 体积/Node 模块外部化警告 |
| 档案持久化 smoke | 通过 | 临时档案 POST → GET → 重启 dev server → GET → DELETE → GET 不存在 |
| 缺失档案图片 smoke | 通过 | 请求不存在文件返回 { exists: false } |
| 坏 /api/log 请求 smoke | 通过：服务存活 | 坏 JSON 返回 500；随后 /api/cases 仍 200 |

## 故障矩阵

| ID | 场景 | 注入方式 | 期望 | 观察 | 结果 |
|---|---|---|---|---|---|
| QA-D-01 | LLM 超时 | transport 抛 The operation was aborted due to timeout | 玩家行动异常向上抛出；state/messages/AP 回滚 | 全部满足 | 通过 |
| QA-D-02 | LLM 4xx | transport 抛 LLM 请求失败 (400): bad request | 同上；错误可被 UI/调用方识别 | 全部满足 | 通过 |
| QA-D-03 | 网络拒绝 | transport 抛 fetch failed: ECONNREFUSED | 同上 | 全部满足 | 通过 |
| QA-D-04 | 真实 chatCompletion 4xx | mock fetch 返回 400 JSON | 抛出包含 400/bad request 的错误 | 错误文本匹配 | 通过 |
| QA-D-05 | 真实 chatCompletion 超时 | mock fetch 抛 timeout | 错误向上抛出 | 错误文本匹配 | 通过 |
| QA-D-06 | 非法 SSE JSON | SSE 中夹入 data: {这不是合法JSON} | 跳过坏事件，继续拼合法正文 | 结果为「前半后半」 | 通过 |
| QA-D-07 | 非法工具参数 | add_clue 收到空参数对象 | 返回 ok:false，不写状态 | state 与注入前一致 | 通过 |
| QA-D-08 | 重复 submit（executor） | 同一 turnId 连续两次 submit_turn | 第二次幂等成功、不重复线索/选项/turnCount | 只保留 1 条线索，反馈含「已提交过」 | 通过 |
| QA-D-09 | 重复 submit（引擎循环） | 同一 AI 响应返回两个 submit_turn | 只请求一次、只扣一次 AP、只登记一次 | calls=1、AP=4、clues=1 | 通过 |
| QA-D-10 | 部分提交 | 先带有效线索，再带无效 links | 整个 submit 失败，不留下线索/选项/证据 | 原 state 引用不变 | 通过 |
| QA-D-11 | 日志网络拒绝 | fetch 全抛 disk full | append/chat/trace/turn/clear 均不向调用方抛错 | 全部 resolve | 通过 |
| QA-D-12 | 日志 HTTP 500 | fetch 返回 500 | 同上 | 全部 resolve | 通过 |
| QA-D-13 | profiles 刷新恢复 | 写入内存 localStorage 后重新读取 | 档案、模型目录、selection 保留 | 1 profile / 2 models / qa-m2 | 通过 |
| QA-D-14 | routing 刷新恢复 | 写入 stage/role/params 后重新读取 | 配置保留 | roles.narrator=qa-m1 | 通过 |
| QA-D-15 | stage 覆盖无效 | stage 指向不存在的 model | 回退 role 的有效 model | 返回 role model | 通过 |
| QA-D-16 | routing 损坏 | localStorage 写入坏 JSON | 读取为空表，不阻塞游戏 | 空 roles/stages | 通过 |
| QA-D-17 | 损坏 routing 回退 | 坏 routing + 有效 selection | 回退 selection | 返回 selection model | 通过 |
| QA-D-18 | pipeline topology 刷新 | 保存停用节点后重新读取 | enabled 状态保留 | first node enabled=false | 通过 |
| QA-D-19 | 档案 GET 500 / 坏 JSON / 网络拒绝 | mock 对应响应 | 返回 [] | 三种情况均通过 | 通过 |
| QA-D-20 | 档案 POST 500 / 坏 JSON / 网络拒绝 | mock 对应响应 | 返回 null，不崩溃 | 三种情况均通过 | 通过 |
| QA-D-21 | 档案 DELETE 500 / 网络拒绝 | mock 对应响应 | 返回 false | 通过 | 通过 |
| QA-D-22 | 旧档案迁移坏 JSON | localStorage 放坏数据 | 不删除旧键，保留重试机会 | 旧键仍在 | 通过 |
| QA-D-23 | 档案文件刷新恢复 | 创建临时档案→重启服务→读取 | 文件仍存在 | GET after restart found=true | 通过 |
| QA-D-24 | 档案删除 | 删除临时档案后读取 | 不再出现 | GET after delete found=false | 通过 |
| QA-D-25 | 缺失档案图片 | 请求不存在文件 | { exists:false }，不 500 | exists=false | 通过 |
| QA-D-26 | 坏日志请求 | POST /api/log 非 JSON | 返回 500，服务继续可用 | 后续 API 200 | 通过 |

## 覆盖说明

- 超时：使用 transport/fetch 故障注入模拟，未实际等待 15 分钟生产超时；生产路径的 AbortSignal.timeout(REQUEST_TIMEOUT) 仍是实际保护。
- 4xx：mock 400；未调用真实厂商 API。chatCompletion 的 ensureOk 文本与状态码行为已验证。
- 非法 JSON：覆盖 SSE 坏事件、非法工具参数对象；不覆盖模型返回整包非 JSON 响应（流式/非流式路径会按空响应或解析错误处理，未在本轮单独断言）。
- 重复 submit：覆盖同 turnId executor 幂等与引擎单批重复调用；跨回合复用旧 turnId 属于不同身份，不在幂等范围。
- 部分提交：覆盖 links 后段失败；set_scene 本身对空字符串不拒绝（现有语义，本轮未改）。
- 日志失败：src/log.ts 设计为 fail-open；HTTP 500 和网络拒绝都会静默，**没有重试队列/落盘补偿**，磁盘故障时日志可能丢失但不影响游戏。
- 刷新恢复：只验证配置/拓扑/档案持久化；**进行中的 GameState 不落盘**，浏览器刷新会回到大厅（新会话），这是当前设计边界，不是本轮回归。
- 路由失效：覆盖 stage/model 失效与损坏 routing；未覆盖所有 roles/stages 组合的穷举。
- 档案：验证 client-safe 兜底和 dev server 重启后的文件读取；未注入进程被杀于 writeFileSync 中间、磁盘满、权限拒绝、损坏图片解码等系统级故障。
- 真实模型：本轮未执行 smoke/win/playtest；这些依赖 LLM_ENDPOINT / API Key，不属于确定性 QA-D。

## 失败与边界

### 失败

- 产品故障路径：**0 个新增产品失败**。
- 工具链唯一失败：npm run typecheck:all 被未跟踪的 scripts/_qa-ui.ts 语法错误阻断（TS1002 未闭合字符串）。该文件不是本轮新增；npm run typecheck 与 npm run build 均通过。scripts/qa-failure-test.ts 可独立通过 tsx 运行，使用临时 tsconfig 单独 typecheck 也通过。

### 已知边界

1. **活动游戏会话不持久化**：刷新浏览器会重新 newSession，只有 LLM 配置、routing、pipeline topology、提示词/schema 覆盖、档案与日志落盘。这是产品当前设计，不是故障注入可修复项。
2. **日志 fail-open**：日志写入没有返回值/重试，无法在 UI 提示「本次 trace 未落盘」。
3. **档案写入非事务**：服务端 POST /api/cases 先 mkdir 再写 case.json；进程在写入中崩溃可能留下半成品或空目录，本轮未注入该时刻。
4. **坏旧档案迁移**：坏 JSON 会保留 mystery-archive 键，后续每次启动会再次尝试；不会丢原数据，但会反复失败。
5. **typecheck:all 受 scratch 文件污染**：工作区存在其他并行任务的 scripts/_qa-ui.ts；清理/移出 scratch 后应复跑。
6. **构建警告**：Vite 对无扩展名 import、Node fs 外部化、chunk >500KB 有警告；构建仍成功，不是本轮引入。

## 文件

本轮 QA 交付：

- 新增 scripts/qa-failure-test.ts（49 条确定性故障注入/持久化断言）
- 修改 package.json（加入 test:qa，并纳入 npm test）
- 新增 docs/qa-failure.md（本文件）

未修改功能代码。
