# AI 格式校验与修复层：设计方案（已实施）

> - 状态：**已实施（2026-11-19）。** 核心方案、提示词版本化、State-Sync 保留、全局 System 边界、过程面板附随修复均已确认并落地；实施记录见 §16。
> - 日期：2026-11-19
> - 范围：所有会产生模型输出的阶段（场景、真相、审查、修正、开场、回合、State-Sync、推理、裁决、后日谈）的格式契约、校验、修复、失败交互、过程记录与拓扑展示。

---

## 0. 结论先行

1. **只维护一份共享的 format-repair 提示词，不写九份重复提示词。**
2. 每个阶段仍然有自己的**格式契约、校验器、错误类型和保留字段**；修复 AI 接收的是：
   - 原阶段的 system / user 上下文；
   - 上次非法输出；
   - 当前阶段的校验错误；
   - 当前阶段允许的工具与 Schema；
   - 必须保留的字段清单。
3. 修复 AI 是**独立的一次模型调用**，但仍然只调用该阶段原有的六个工具之一，**绝不新增第七个工具**。
4. 默认自动修复 1 次；仍失败就报错，交给玩家选择：**再修复一次 / 重新生成这一阶段 / 取消或返回**。玩家想继续修复就可以一直点，不设硬性次数上限。
5. 全过程写进过程面板与 Journal：主调用、校验失败、修复调用、修复后校验、玩家选择都是独立条目，不覆盖、不静默。
6. 拓扑图把主流程与公共校验/修复路径合并成一张图，仍然在现有「设置 → 流程拓扑」里，不新开页面、不再用视图切换。
7. 实施时所有 AI 阶段一次性补齐，随后统一跑测试；不做半套上线。

---

## 1. 背景

### 1.1 直接触发案例

2026-11-19 的真实模型模拟中：

- 场景生成成功；
- 真相生成后审查 FAIL，进入 truth_revise；
- 模型返回了一份所有字段为空的蓝图；
- 程序正确拦截：caseType、caseName、protagonist 五个字段、locations 全部为空；
- 但 reviseBlueprint 直接抛错，generateBlueprint 立即中止，整局没有进入 opening。

结论：结构校验是对的，缺的是**把错误回给模型定向修复**，以及失败后的玩家选择。

### 1.2 当前各阶段缺口

| 阶段 | 当前校验 | 当前修复 | 缺口 |
|---|---|---|---|
| scene_generate | 3 个候选、字段、playerHook | 无，直接报错 | 无格式修复 |
| truth_generate | validateCaseBlueprint、风险带 | 现有生成重试，最多 3 次 | 无专门格式修复 |
| truth_review | 两行 PASS/FAIL 解析 | 无 | 解析失败直接报错 |
| truth_revise | validateCaseBlueprint | 无，直接中止 | 本次模拟暴露的缺口 |
| opening | start_game 调用、字段、reducer | 漏调工具补一次；正文兜底 | 无通用格式修复 |
| turn | 字段审计、State-Sync、applyTurnPatch | 一次补丁；补丁失败 fail-open；reducer 失败回滚 | 工具 JSON 本身非法时没有格式修复 |
| state_sync | 补丁 JSON/ID 校验 | 失败 fail-open | 补丁格式错误没有修复 |
| reasoning | mode/feedback 校验 | 无 | 直接报错 |
| accuse | submit_verdict 字段、applyVerdict 硬校验 | 无 | 直接报错 |
| accusation_rebound | submit_turn 回弹字段、Risk 一致性、consequenceType | 1 次 | 失败卡：再修 / 重新生成这次回弹 / 返回修改主张 |
| epilogue | 正文非空 | 玩家手动重新生成 | 无自动修复 |

---

## 2. 核心概念

### 2.1 格式错误与语义错误分开

- **格式错误**：JSON 不合法、缺必填字段、字段类型错、枚举非法、ID 不存在、候选数量不对、工具调用缺失、补丁结构不对、正文为空。
- **语义错误**：真相不成立、NPC 全知、误导不可证伪、玩家身份剧透、文风差、剧情节奏差。

格式修复层只处理前者；后者继续走 truth-review / truth-revise / 玩家重开，不交给格式修复 AI。

### 2.2 共享协议和阶段契约分开

- **共享**：一份 format-repair 提示词，定义「你是格式修复器，不是作者」「只改结构」「不改正文/真相/玩家输入」「只调用当前阶段工具一次」「无法修复输出 REPAIR_IMPOSSIBLE」。
- **分阶段**：每个阶段有自己的 validator、错误码、保留字段、允许工具、失败选项。阶段契约由代码和原阶段 system 提供，不复制九份提示词。

### 2.3 修复不是重写

- 修复 AI 可以补字段，但不能新增世界事实；
- 不能改写正文 body；
- 不能改写玩家原文；
- 不能改写已锁定真相；
- 修完蓝图后必须重新走 truth-review，不能直接锁定；
- 修完回合后必须重新走字段审计与 reducer，不能跳过硬校验。

### 2.4 同一批工具

修复调用仍然使用原阶段工具：

- 场景：set_scene_options
- 真相生成/修正：save_case_outline
- 开场：start_game
- 回合：submit_turn
- 推理：feedback_mind_palace
- 裁决：submit_verdict

truth_review、state_sync、epilogue 没有工具，按纯文本/JSON 修复。

**不新增第七个工具，也不放宽阶段白名单。**

---

## 3. 总体流程

~~~text
阶段模型调用
   │
   ▼
程序格式校验（阶段 validator）
   ├─ 通过 → 进入下一步（语义审查 / reducer / 下一阶段）
   └─ 失败
        │
        ▼
   自动格式修复调用（最多 1 次）
        │  输入：原 system/user + 非法输出 + 校验错误 + 保留字段
        │  输出：同一工具的合法完整对象，或 REPAIR_IMPOSSIBLE
        ▼
   再校验
        ├─ 通过 → 进入下一步
        └─ 失败 / 无法修复
             │
             ▼
        报错 + 玩家选择
        [再修复一次]
        [重新生成这一阶段]
        [取消 / 返回]
~~~

任何阶段都不自动无限循环：自动修复只 1 次，之后每次手动修复都必须由玩家明确点击；同一时间只允许一个修复请求，可随时取消，过程全程记录。玩家想一直修就可以一直修，不做硬性次数上限。

---

## 4. 共享修复提示词

### 4.1 为什么一份

- 九个阶段如果各写一份，规则会漂移，改一处要改九处；
- 真正不同的只是「当前阶段允许什么工具、输出什么结构、哪些字段必须保留、错误码是什么」；
- 这些差异可以由原阶段 system、工具 Schema、validator 错误和保留字段清单注入，不需要复制整套提示词。

如果未来某个阶段确实需要特殊修复规则，只加一个**阶段覆盖片段**，不复制整份。

### 4.2 输入

修复调用的消息由以下几部分组成：

1. 原阶段的 system（原输出契约、原阶段规则）；
2. 追加共享 format-repair 规则（作为 system 后缀，或独立 system 消息，按模型兼容性选择）；
3. 原阶段的 user 消息（场景、真相、玩家输入等）；
4. 上次非法输出（assistant 内容或工具参数）；
5. 一条 repair user 消息，包含：
   - stage；
   - validationErrors（code + 人话）；
   - preserveFields；
   - repairAttempt；
   - REPAIR_IMPOSSIBLE 约定。

不压缩原上下文，不改写玩家输入，不做摘要降级。

### 4.3 输出

- 有工具的阶段：只调用一次该阶段工具，提交完整合法对象；
- 无工具的阶段：只输出规定格式的纯文本/JSON；
- 无法在保持事实不变的前提下修复时：输出 REPAIR_IMPOSSIBLE，并说明缺什么；
- 不允许解释、Markdown、额外工具或正文。

### 4.4 提示词骨架

~~~text
你是格式修复器，不是作者。

只修复结构、字段类型、缺失必填项、非法引用和输出格式。
不得改写正文、故事、真相、玩家输入或已确认事实。
不得新增 NPC / 地点 / 证据 / 案件事实。
不得改变已锁定的真相。
只调用一次当前阶段允许的工具，提交完整合法对象。
无法在保持事实不变的前提下修复时，输出 REPAIR_IMPOSSIBLE，并说明缺什么。
不要解释，不要 Markdown，不要调用其他工具。
~~~

各阶段实际看到的工具 Schema 仍然是原阶段的 Schema，所以输出格式天然不同。

---

## 5. 阶段契约

### 5.1 总表

| 阶段 | 工具 | 校验器 | 修复输出 | 必须保留 |
|---|---|---|---|---|
| scene_generate | set_scene_options | 候选数量、字段、playerHook | 完整三候选 | 已有 caseName/sceneName/sceneDesc 尽量保留 |
| truth_generate | save_case_outline | validateCaseBlueprint、风险带 | 完整蓝图 | 场景、caseName、已定核心设定 |
| truth_review | 无 | 两行 PASS/FAIL 解析 | 两行纯文本 | 原审查结论，不重新判案 |
| truth_revise | save_case_outline | validateCaseBlueprint | 完整蓝图 | 原蓝图、审查意见、场景入口 |
| opening | start_game | 工具调用、字段、地点、reducer | 完整 start_game 参数 | 已写好的 body 尽量不改 |
| turn | submit_turn | 工具 JSON、字段审计、accessPath、reducer | 完整 submit_turn 参数 | 正文 body、玩家输入 |
| state_sync | 无（JSON） | 补丁字段、ID、riskDelta | 合法 JSON 补丁 | 原正文、playerInput |
| reasoning | feedback_mind_palace | mode 枚举、feedback 非空 | 完整参数 | 原 feedback 文本 |
| accuse | submit_verdict | 必填字段/枚举/证据 ID | 完整参数 | 玩家主张、已发现证据 |
| accusation_rebound | submit_turn（阶段专属） | 回弹字段、riskDelta 0..maxRisk + reason、consequenceType 与 Risk 一致、NPC 白名单 | 正文、合法增量 | 正文 body、裁决结果、玩家主张、当前 Risk |
| epilogue | 无 | 正文非空、无工具 JSON | 纯正文 | 结局摘要允许披露的事实 |

### 5.2 场景生成

- 校验：恰好 3 个候选、caseName/sceneName/sceneDesc/genreHint/playerHook 非空；hook 长度和剧透只是 warning。
- 修复：返回完整三候选，尽量保留已有的合法候选；不得改用旧工具。
- 修复后重新校验；通过后进入 scene-select。

### 5.3 真相生成

- 校验：validateCaseBlueprint + isRiskInBand。
- 修复：返回完整 CaseBlueprint，保留场景、caseName、已定核心设定。
- 修复后必须重新走 truth-review；不直接锁定。
- 如果修复输出仍不合法，进入玩家选择；玩家可再修、重新生成或返回。

### 5.4 真相审查

- 校验：输出必须能解析出「审查结论:PASS|FAIL」和「修改意见:」两行。
- 修复：只把原输出重排成两行，不允许重新判案，不允许改变 PASS/FAIL 结论。
- 如果原输出没有可辨认的结论，按 REPAIR_IMPOSSIBLE 处理，让玩家决定重跑审查。

### 5.5 真相修正

- 校验：validateCaseBlueprint。
- 修复：返回完整蓝图，保留原蓝图、审查意见和场景入口。
- 修复后重新走 truth-review。
- 这是本次模拟暴露的第一优先场景。

### 5.6 开场

- 校验：start_game 工具调用、body、options、证据 ID、地点、reducer。
- 修复：返回完整 start_game 参数，保留已写好的 body。
- 如果模型只写了正文没调工具：先走现有「补一次工具」逻辑；补调仍不合法再进格式修复。
- 修复失败：玩家选择再修、重写开场或返回难度选择。

### 5.7 回合

回合分四层，避免两个修复 AI 打架：

~~~text
submit_turn 工具/JSON 不合法
  → 格式修复（submit_turn，保留 body 和玩家输入）
  → 重新校验 JSON/字段

JSON 合法但正文与字段不一致
  → 现有 auditTurnSubmission
  → 现有 State-Sync 一次补丁（不是格式修复）
  → 补丁 JSON 不合法
      → 补丁格式修复（无工具，纯 JSON）
  → 合并 → applyTurnPatch reducer 硬校验
~~~

- 格式修复不改正文；
- State-Sync 只补缺漏字段；
- reducer 失败仍然事务回滚，不循环；
- 修复失败：玩家选择再修、重跑本回合（新分支/检查点）或取消。

### 5.7.1 为什么 State-Sync 不被 format-repair 直接替换

State-Sync 不是单纯的格式修复，它是**语义字段补全**：

- 它要读玩家原文和正文，判断「正文写了什么、玩家实际做了什么」；
- 它要检查 accessPath 的地点/NPC/前置门控，不能因为正文提到证据就解锁；
- 它要判断 riskDelta 是否由玩家行为触发，不能因为旁白气氛危险就加 Risk；
- 它要补 options，但不能重造剧情；
- 它允许补丁为空，失败时 fail-open，而不是让玩家卡死。

格式修复 AI 不知道这些语义门控；把 State-Sync 换成通用 format-repair，最危险的结果是「正文顺口提到线索 → 修复 AI 顺手补登证据」或「旁白写得紧张 → 顺手加 Risk」。

所以建议：

- **State-Sync 保留为独立的字段补全契约**；
- 它仍然属于“修复层”，共用统一的调用记录、错误展示、失败卡和拓扑视图；
- 当 State-Sync 的补丁 JSON 本身不合法时，才交给 format-repair 做纯结构修复；
- 两者是“语义补全”和“结构修复”的分工，不是互相替代。

如果未来要把它们收口成一个“修复框架”，也是两个 contract 共用一个 runner，而不是合并成一份提示词。

### 5.7.2 什么叫「语义」，具体例子

State-Sync 的输出确实是结构化 JSON，但**要不要填这个字段、填什么值**，是语义判断：

1. **证据该不该解锁**
   - 正文：「你翻遍柜台，登记本早被烧了，什么也没找到。」
   - 错误做法：看到「登记本」三个字，就给 `unlockedEvidenceIds` 补上 ev-1，错误消失。
   - State-Sync 的正确判断：accessPath.conditionText 是「检查柜台下的借书登记」，但正文明确写了「什么也没找到」，事实发现没有发生，**不得解锁**。
   - 反过来，正文写「第七行与第八行写反了」，玩家也确实检查了登记，才允许补 ev-1。

2. **Risk 该不该加**
   - 正文：「老周冷笑一声，屋里的空气一下子紧了。」
   - 错误做法：旁白很紧张，就补 `riskDelta: 1`。
   - State-Sync 的正确判断：玩家只是问话，没有触发 riskRules 里的「无据污蔑 / 暴力威胁 / 破坏现场」，而且属于 protectedActions，**不得加 Risk**。
   - 只有 playerInput 本身写了「抓住他衣领 / 掀翻柜台 / 砸门」这类玩家动作，才允许补 Risk。

3. **地点该不该换**
   - 正文：「老周转身走进后巷。」
   - 错误做法：看到「后巷」，就把玩家的 `sceneLocationId` 改成 loc-2。
   - State-Sync 的正确判断：移动的是 NPC，不是玩家；可以补 NPC 的 locationId，但玩家的地点不变。
   - 只有 playerInput 明确「我去后巷」，且 loc-1 与 loc-2 直连，才允许改玩家的 sceneLocationId。

4. **选项该不该给**
   - 正文结尾是老周拒绝回答。
   - 错误做法：补「老周主动坦白」「老周带你去找证据」这类没发生、也不符合人物态度的选项。
   - State-Sync 的正确判断：只补玩家下一步能做的动作，例如「换个问法」「出示已有证据」「先去别处找物证」。

通用 format-repair 看不到 accessPath、protectedActions、NPC 位置和 riskRules 的语义门控；它只看到「有一个 missing_unlocked_evidence 错误」。如果让它来补，最省事的做法就是顺着正文关键词把 ID 填上，于是就会发生上面四种误判。

### 5.8 State-Sync

- 校验：JSON 可解析、字段白名单、证据/NPC/地点 ID 存在、riskDelta 范围。
- 修复：只修 JSON 结构和字段，不重新读正文、不新增事实。
- 修复失败：fail-open 保留正文与中性选项，或让玩家选择重试；不能伪造证据解锁。

### 5.9 推理复盘

- 校验：mode 只能是 guide/correct/complete，feedback 非空。
- 修复：保留原 feedback 文本，只修 mode/格式。
- 失败：玩家选择重试或关闭。

### 5.10 终局裁决

- 校验：submit_verdict 必填字段、枚举、证据 ID；applyVerdict 硬集合校验。
- 修复：保留玩家主张与已发现证据，只修字段/ID/枚举；不得新增未发现证据。
- 失败：玩家选择重试、返回修改主张或取消。

### 5.11 后日谈

- 校验：正文非空、纯正文、无工具 JSON/状态栏。
- 修复：只重新生成正文，保留结局摘要允许披露的事实；不得新增人物/真相。
- 失败：玩家选择重新生成或使用结局摘要（沿用现有选项）。

---

## 6. 重试与玩家选择

### 6.1 自动修复

- 每个阶段每次非法输出默认自动修复 1 次；
- 每次修复调用都记录 repairAttempt；
- 自动修复不循环；自动那次失败后，必须由玩家点击「再修复一次」才会继续；
- 玩家手动修复不设硬性次数上限：想继续修就一直修；
- 每次手动修复都要显示这是第几次、会再调用一次模型；同一时间只跑一个修复请求；
- 玩家可以随时改为「重新生成这一阶段」或「取消/返回」；
- 连续失败时 UI 可以提示「可能换个模型/重新生成更划算」，但不强制阻止。

### 6.2 失败选项（统一）

修复失败后显示统一错误卡：

1. **再修复一次**
   - 继续带错误列表调用修复 AI；
   - 显示这是第几次、会再调用一次模型。
2. **重新生成这一阶段**
   - 场景：换一批；
   - 真相：重新生成；
   - 开场：重写开场（新分支）；
   - 回合：从上一检查点重跑（新分支）；
   - 推理/裁决：重新执行该阶段；
   - 后日谈：重新生成后日谈。
3. **取消 / 返回**
   - 未提交的回合回滚；
   - 真相未锁定时返回难度选择；
   - 已锁定的真相不允许格式修复，只能回退/重开。

### 6.3 已锁定真相

- 真相一旦锁定，不再修蓝图；
- 后续阶段只修自己的输出；
- 不允许用格式修复绕过真相不可变边界。

### 6.4 不静默

- 修复失败不可以使用「看起来差不多」的旧对象继续；
- 不可以静默改用兜底字段；
- 每次失败都显示错误和选择，玩家可选择取消。

---

## 7. 过程记录

### 7.1 过程面板

每个阶段按顺序出现：

1. 主调用；
2. 程序校验（通过/失败，错误码 + 人话）；
3. 格式修复调用（显示「格式修复」标签、模型、耗时、promptId）；
4. 修复后校验；
5. 玩家选择（再修/重新生成/取消）。

失败条目保留，不覆盖，不合并成一条。

### 7.2 Journal 字段

JournalCall 增加可选字段：

- kind: primary | format-repair；
- repairOfTurnId?: string；
- repairAttempt?: number；
- validationCodes?: string[]。

流程面板、复盘、AI 使用统计都可以据此区分主调用和修复调用。

### 7.3 错误类型

每个 validator 返回结构化错误：

~~~ts
interface FormatIssue {
  code: string          // 例：truth.missing_field
  field?: string        // 例：premise.protagonist.role
  message: string       // 人话
  hint?: string
}
~~~

阶段标签示例：

- 场景候选校验
- 蓝图结构校验
- 审查输出解析
- 修正蓝图结构校验
- 开场结构校验
- 行动字段完整性
- 补丁解析与字段校验
- 复盘字段校验
- 裁决字段校验
- 后日谈正文校验

错误码和标签按阶段不同，修复 AI 接收同一份 errors 数组。

### 7.4 统计

后续 AI 使用统计面板应按 kind 区分：

- 主调用次数 / 修复调用次数；
- 修复成功率；
- 每阶段修复率；
- 修复额外 token/成本。

---

## 8. 拓扑图：主流程与公共校验/修复路径合并

### 8.1 它是什么

**不是新页面，也不是新的设置页签，更不是两张图。**

仍然在现有「设置 → 流程拓扑」里，只有一张图：

- 左侧：主流程整体放在一个圆角大框里，框内从上到下排布阶段与侧分支；
- 右侧：公共的「程序校验 → 格式修复 AI → 再校验 → 玩家选择」路径；框右侧引出一条「阶段输出」箭头进入程序格式校验；
- 模型阶段节点带一个小的「校验」徽标，表示它的输出会进入右侧公共路径；
- 程序 / 玩家阶段（选择卷宗、选择难度）用单独颜色，不带「校验」徽标，也不显示模型路由。

拓扑图是**静态架构图**，只说明路径存在；每次运行的具体修复调用、错误和玩家选择仍然记录在过程面板与 Journal 里，不会把历史画进拓扑图。

2026-11-19 重排：主流程改为单列主脊（节点间距 ≥56px）；裁决 → 回弹 → 后日谈各占独立纵向通道；win / 证据不足旁路走主脊右侧，回弹回环走最左侧，「risk 触顶」用最左独立通道；连线标签只放在节点之间的空白带，避免压住节点或互相重叠。

### 8.2 为什么共用一条路径

所有阶段的格式校验与修复共用同一份 format-repair 提示词和同一条执行器路径；如果给每个阶段都画一遍「校验 → 修复 → 再校验 → 玩家选择」，图会变成蜘蛛网。

所以：

- 主流程只画阶段和主路径；
- 右侧画一条公共校验/修复路径；
- 阶段节点用「校验」徽标声明它会进入这条路径，而不是从每个节点拉一条边；
- 这样既不会漏掉校验，也不会让主流程看不清。

### 8.3 节点与卡片

- 模型阶段：点开显示模型路由、提示词、工具契约，以及该阶段的校验器、保留字段、自动修复次数与失败出口。
- 程序 / 玩家阶段：点开只说明节点作用，不显示模型路由、提示词或工具。
- 格式修复 AI：点开显示 format_repair 的模型路由与共享提示词编辑器；修复调用仍沿用原阶段工具，不新增第七个工具。
- 校验器 / 再校验 / 通过 / 玩家选择：点开显示该节点的作用与边界，不单独调用模型。

---

## 9. 模块与类型

建议新增：

- src/game/engine/format-contracts.ts
  - 每阶段 adapter：validator、工具、保留字段、错误码映射。
- src/game/engine/format-repair.ts
  - runWithFormatRepair 通用执行器；
  - FormatIssue / FormatValidation / RepairContext / RepairOutcome 类型。
- src/game/prompts/format-repair.md
  - 共享修复提示词；
  - content/prompts/format-repair/default.md 同步；
  - prompts.generated.ts 由 sync 脚本生成。
- src/game/ui/RepairFailureDialog.tsx
  - 统一失败卡。
- src/game/ui/SettingsFlow 中把主流程与公共校验/修复路径合并为一张图。

现有 validator 不强行搬家：

- validateCaseBlueprint 继续在 blueprint-validation.ts；
- auditTurnSubmission / parseStateSyncResult 继续在 state-sync.ts；
- reducer 继续在 state-reducer.ts；
- 只在 format-contracts.ts 里做薄适配，避免大改。

### 9.1 执行器接口草案

~~~ts
interface StageFormatContract<Output> {
  stage: string
  tool?: ToolName
  validate: (output: unknown, context: unknown) => FormatValidation<Output>
  preserveFields: string[]
  autoRepairLimit: number   // 只限制自动修复次数；手动修复不限
  failureOptions: Array<'retry_repair' | 'regenerate' | 'cancel'>
}

interface FormatValidation<Output> {
  ok: boolean
  value?: Output
  issues: FormatIssue[]
}

interface RepairOutcome<Output> {
  status: 'valid' | 'repaired' | 'needs_player_choice'
  value?: Output
  issues: FormatIssue[]
}
~~~

### 9.2 事务边界

- 修复只发生在提交前；
- 修复失败不写 checkpoint；
- 回合失败仍然事务回滚；
- 真相锁定后不再调用格式修复；
- 修复调用本身也走现有 LLM 调用/Journal/过程记录，不绕过审计。

---

## 10. 提示词与治理

- 新增 1 份 format-repair 提示词，而不是 9 份；
- 修复调用 promptId = format-repair；stage 仍是原阶段；
- 修复提示词可在设置里版本化、覆盖；
- 不改变现有 12 份阶段提示词的职责；
- 修复提示词只负责「结构修复」，不负责「写故事」；
- 如果某阶段需要特殊规则，用阶段覆盖片段，不复制整份。

### 10.1 全局 System 的边界

如果“放进全局 System”指的是：

- **所有修复调用共用一份 format-repair system**：可以，这正是方案；
- **把 format-repair 塞进 engine-skeleton / gm-rules，让所有正常叙事调用都看到**：不建议。

正常叙事调用不应该看到「你是格式修复器」这类指令，否则：

- 浪费 token；
- 可能让模型在正常写作时过度关注格式、甚至主动“修复”不该动的字段；
- 污染固定 system 前缀和 Prompt Cache 的稳定性。

推荐做法：

- format-repair 只作为**修复调用**的 system，追加在原阶段 system 之后；
- 原阶段 system 仍然负责叙事/蓝图/审查契约；
- State-Sync 继续使用自己的 state-sync system，不并入 format-repair。

### 10.2 「设置页版本化覆盖」是什么意思

不是改代码，也不是改校验逻辑，而是和现有 12 份提示词一样，把 format-repair 当成一份可治理的文本：

- content/prompts/format-repair/default.md 是默认文本；
- 玩家在设置 → 提示词里可以新建/导入版本、改名、启用、删除；
- active.txt 指向当前启用版本；
- 运行时加载 active 版本，读取失败回退 prompts.generated.ts 的内置默认；
- 版本回退只是切 active.txt，不需要改代码。

因为只有一份共享修复提示词，改动它会同时影响所有阶段的修复行为；好处是只改一处，坏处是不能只为一个阶段改。需要阶段差异时，靠代码里的阶段契约、原阶段 system、保留字段和错误列表，而不是复制提示词。

---

## 11. 测试

### 11.1 单元测试

- 每个 validator：合法/非法输入；
- 错误码与字段路径；
- 保留字段不会被修复改写；
- REPAIR_IMPOSSIBLE 处理。

### 11.2 执行器测试

- 第一次非法 → 修复合法；
- 第一次非法 → 修复仍非法 → needs_player_choice；
- 自动修复只 1 次，手动修复可持续；
- 修复调用不会无限循环；
- 修复失败不写 checkpoint。

### 11.3 集成测试

每个阶段至少一条：

- 主模型返回非法 → 修复 AI 返回合法 → 流程继续；
- 修复 AI 也非法 → 玩家选择出现；
- 失败记录在过程面板；
- 真相修复后重新审查；
- 回合修复后仍走 reducer；
- 不新增第七个工具。

### 11.4 浏览器测试

- 过程面板出现「格式修复」条目；
- 修复失败弹窗三个选项；
- 再修复/重新生成/取消各自生效；
- 拓扑图主流程与公共校验/修复路径合并；
- 移动端可用；
- 失败记录刷新后仍保留。

### 11.5 回归

- 现有 typecheck / npm test / build；
- 现有 game-live-panels / stream / retry / theme；
- 真实模型至少在 truth 阶段跑一次非法→修复成功的样本。

---

## 12. 实施范围与顺序

按确认后的方案一次性补齐所有 AI 阶段：

1. 类型、contracts、通用执行器；
2. 共享 format-repair 提示词 + content 镜像 + generated；
3. 阶段接线：scene / truth / review / opening / turn / state-sync / reasoning / accuse / epilogue；
4. 失败卡与过程面板；
5. 校验修复拓扑视图；
6. 测试、文档、回归。

不在本轮做：

- 语义修复 AI（truth-review 已经负责语义）；
- 新的第七个工具；
- 自动改写已锁定真相；
- 上下文压缩/摘要；
- 自动无限重试。

验收：

- 每个阶段非法输出都能进入修复路径；
- 修复失败一定出现玩家选择；
- 全过程可展开、可复盘；
- 没有静默兜底；
- 现有 6 工具和阶段白名单不变；
- typecheck / test / build 全绿。

---

## 13. 风险与边界

1. **修复 AI 可能改写内容**：靠保留字段、validator、diff 审计和「修完重新审查」约束。
2. **修复增加成本**：只在失败时发生，默认 1 次自动，之后玩家决定；统计面板记录修复调用。
3. **模型可能一直修不好**：不无限循环，报错交玩家。
4. **文本阶段没有结构可修**：review 只重排结论，不重新判案；epilogue 空正文按重新生成处理。
5. **真相锁定后不修复**：不可变边界优先。
6. **修复提示词是一份，但阶段契约仍分开**：避免规则漂移，也避免九份重复。
7. **过程面板不能变成噪音**：修复条目默认折叠，失败默认展开；与现有主调用并列。

---

## 14. 决策状态

| 决策 | 状态 |
|---|---|
| 一份共享 format-repair 提示词，不写九份 | **已确认** |
| 修复 AI 是独立调用，但只使用原阶段工具 | **已确认** |
| 失败选项统一为「再修复 / 重新生成 / 取消·返回」 | **已确认** |
| 所有 AI 阶段一次性补齐，再统一测试 | **已确认** |
| 默认自动修复 1 次，之后交给玩家 | **已确认** |
| 拓扑把主流程与公共校验/修复路径合并为一张图 | **已确认并实施（2026-11-19）** |
| 玩家手动修复不设硬性次数上限，想修就继续修 | **已确认** |
| format-repair 只作为所有修复调用共用的 system，不塞进正常叙事 system | **已确认（2026-11-19）** |
| State-Sync 保留为独立字段补全契约，不并入 format-repair | **已确认（2026-11-19）** |
| format-repair 提示词允许设置页版本化覆盖 | **已确认** |
| 过程面板「工具调用」补字数并标注为模型输出 | **已确认并实施（2026-11-19）** |

三项边界已确认，按第 12 节顺序一次性实施完成；实测与偏差见 §16。

---

## 15. 附带修复：过程面板的「工具调用」轮次

### 15.1 确认存在的问题

过程面板现在把一次模型调用的内容拆成：

- 发送给模型（输入）
- 工具 Schema（输入）
- 模型思考
- 模型回复
- 工具调用

其中「工具调用」条目只显示工具名，没有字数；其他条目都有字数。这是显示不一致，确认需要修。

另一个问题是语义不清楚：

- 「工具调用」不是程序又调用了一次模型；
- 它是**同一次模型输出**里的结构化工具调用和参数；
- 对 start_game、submit_turn 这类阶段，正文可能写在工具参数的 body 里，所以「模型回复」和「工具调用」看起来像两轮，实际是同一轮输出的两个视图。

### 15.2 建议的显示方式

1. 「工具调用」改名为 **「工具调用（模型输出）」**；
2. 增加字数：
   ~~~text
   工具调用（模型输出）  submit_turn · 3480 字符
   ~~~
3. 在条目内加一句固定说明：
   ~~~text
   这是模型本轮输出的一部分：模型选择了 submit_turn，并给出结构化参数；
   不是程序另起一次模型调用。
   ~~~
4. 「模型回复」如果来自工具参数的 body，加注：
   ~~~text
   模型回复（正文，来自工具参数 body）· 672 字符
   ~~~
   如果来自 content，保持「模型回复 · 672 字符」。
5. 头部「输出 N 字符」仍表示一次调用的总输出；各条目字数是**分项展示**，不要求相加等于头部，避免把 body 和完整工具参数重复计算。
6. 运行中已有的「工具参数（生成中）」保持不变；结束后统一显示「工具调用（模型输出）」。

### 15.3 对格式修复层的影响

- 格式修复调用也使用同一套过程面板；
- 修复条目的「工具调用（模型输出）」同样显示字数；
- 修复失败/再修复/玩家选择仍按第 7 节记录；
- 不改变 Journal 数据，只改过程面板的展示和文案。

### 15.4 验收

- 有工具调用的阶段，工具调用条目显示字数；
- 玩家能从文案知道工具调用属于模型输出，不是额外一轮程序调用；
- body 来自工具参数时有明确标注；
- 过程面板/复盘/生成进度卡三处共用同一套展示；
- 移动端不溢出。

---

## 16. 实施记录（2026-11-19）

### 16.1 落地文件

- `src/game/engine/format-repair.ts`
  - `FormatIssue / FormatValidation / StageOutput / FormatRepairRequest / FormatRepairNeededError`；
  - `runWithFormatRepair`：主调用 → 校验 → 自动修复 → 再校验；
  - `buildFormatRepairMessages`：原阶段消息 + 共享修复 system + 非法输出 + 错误/保留字段；
  - `REPAIR_IMPOSSIBLE` 识别。
- `src/game/engine/format-contracts.ts`
  - 11 个阶段的 validator 与契约元数据；
  - 失败选项、自动修复次数、保留字段、重生成/取消文案；
  - 场景、蓝图、审查、开场、回合、State-Sync、复盘、裁决、后日谈。
- `src/game/prompts/format-repair.md` + `content/prompts/format-repair/default.md`
  - 共享修复 system；已进入提示词注册表、版本化覆盖与镜像校验。
- `src/game/ui/RepairFailureDialog.tsx`
  - 统一失败卡：错误列表、自动修复次数、三选项、再修复次数与代价提示。
- `src/game/ui/ProcessTraceDetails.tsx`
  - 「工具调用（模型输出）」补字数与说明；
  - 正文来自工具参数 body 时标注来源；
  - 分项字数不要求相加等于头部输出总数。
- `src/game/ui/SettingsPanels.tsx`
  - 流程拓扑合并为一张图：左侧主流程，右侧公共「程序校验 → 格式修复 AI → 再校验 → 玩家选择」路径；
  - 模型阶段带「校验」徽标，程序/玩家阶段用单独颜色且不显示模型路由；
  - 点阶段节点查看模型、提示词、工具与该校验器/保留字段/失败出口；点格式修复 AI 节点查看 format_repair 模型路由与共享提示词编辑器。
- `src/game/runtime/game-controller.ts`
  - 所有阶段接入 `runStageValidation`；
  - 手动再修复通过 `attachStageResume` 挂回原阶段续跑；
  - 修复仍用原阶段工具与 `promptId=format-repair`，不新增第七个工具。
- `src/game/store.ts`
  - `pendingRepair` 失败卡状态与 `retryFormatRepair / regenerateFormatRepair / cancelFormatRepair`；
  - 过程面板把修复调用记为独立「格式修复」条目；
  - 后日谈的取消映射为「使用结局摘要」。
- `src/game/governance/journal.ts` / `runtime/llm-client.ts`
  - JournalCall 增加 `kind / repairOfTurnId / repairAttempt / validationCodes`；
  - 修复调用与主调用分开归因，供过程面板与后续 AI 使用统计筛选。

### 16.2 阶段行为

| 阶段 | 主调用后校验 | 自动修复 | 修复失败 |
|---|---|---|---|
| scene_generate | 3 候选 / 五字段 / playerHook | 1 次 | 失败卡：再修 / 换一批 / 返回大厅 |
| truth_generate | validateCaseBlueprint + 风险带 | 1 次 | 失败卡：再修 / 重新生成真相 / 返回难度 |
| truth_review | 两行结论解析 | 1 次（只重排，不重判） | 失败卡：再修 / 重新审查 / 返回难度 |
| truth_revise | validateCaseBlueprint + 风险带 | 1 次 | 失败卡；修完必须重新审查，不直接锁定 |
| opening | start_game / body / options | 先工具补调，再格式修复 1 次 | 失败卡：再修 / 重写开场 / 返回难度 |
| turn | submit_turn / body | 1 次；正文强制保留原样 | 失败卡：再修 / 新分支重跑 / 取消本回合 |
| state_sync | 补丁 JSON / 白名单 / ID | 1 次 | fail-open：保留正文与中性选项，写警告与过程记录 |
| reasoning | mode 枚举 / feedback | 1 次 | 失败卡：再修 / 重新复盘 / 关闭 |
| accuse | 必填字段 / 枚举 / 证据数组 | 1 次 | 失败卡：再修 / 重新裁决 / 返回修改主张 |
| epilogue | 非空纯正文 | 1 次 | 失败卡：再修 / 重新生成后日谈 / 使用结局摘要 |

### 16.3 与原方案的实现偏差（均为边界内调整）

1. **执行器放进 engine，但不 import runtime**：`format-repair.ts` 通过注入的 `primary / callRepair` 调模型，保持 engine 纯逻辑；真正的 `callStage` 仍在 controller 接线。
2. **共享提示词只放不变量，错误列表由代码生成**：`format-repair.md` 是可版本化的共享 system；阶段、错误码、保留字段、第几次修复由 `buildFormatRepairMessages` 组成一条 repair user 消息。这样错误是数据，不是第二份提示词。
3. **truth_review 的「程序校验」只判格式**：能解析出 PASS/FAIL 即格式通过；PASS/FAIL 本身是语义结论，写在阶段结果 note 里，不再用红色失败伪装成格式错误。
4. **State-Sync 不弹失败卡**：按 §5.8 保留 fail-open；补丁 JSON 不合法才走格式修复，仍失败则警告 + 中性选项，绝不解锁证据。
5. **开场漏调工具先进「工具补调」**：Journal `kind=tool-repair`；补调仍不合法再进入共享格式修复；已有正文在提交时强制保留，修复模型不能改写。
6. **手动再修复不限次数**：每次点「再修复一次」都是一次新的、带 `repairAttempt` 的调用；若仍失败，新错误继承同一个续跑入口，不会把玩家卡死在一次失败上。
7. **审查修复不能改判**：审查输出的格式修复会记录第一次可解析的 PASS/FAIL 基线；修复后结论变化会被拒绝并生成 `truth_review.verdict_changed`，不允许借格式修复重新判案。
8. **失败卡是内存态**：刷新后失败卡与服务端已扣的调用不恢复；已发生的调用、校验、错误仍保留在 Journal / 过程面板，玩家可从最近操作重试或重新生成。

### 16.4 验证

- `npx tsx scripts/game-format-repair-test.ts`：69 条断言，覆盖 11 个 validator、执行器、10 个阶段的真实 controller 接线、手动再修复、失败不写 checkpoint、修复后仍走审查 / reducer、审查修复不能把 FAIL 改成 PASS。
- `npx tsx scripts/game-format-repair-store-test.ts`：19 条断言，覆盖自动修复成功不弹卡、自动修复失败弹卡、再修复成功、取消清空、过程面板修复条目。
- `npm run typecheck` / `npm run typecheck:all` / `npm test`（18 个脚本）/ `npm run build` 全部通过。
- 未做：真实模型下“故意返回非法结构 → 修复成功”的稳定样本；需要模型侧配合或故障注入，当前用测试替身覆盖。


### 16.5 §15 附随修复

已按 §15.2 落地：

- 「工具调用（模型输出）」+ `submit_turn · N 字符`；
- 条目内说明「这是模型本轮输出的一部分，不是程序另起一次模型调用」；
- 正文来自工具参数 body 时标题为「模型回复（正文，来自工具参数 body）」；
- 头部输出总数与分项字数分开，不要求相加。



### 16.6 UI 二次打磨（2026-11-19）

- 主流程拓扑改为从上到下的纵向主脊：准备 / 真相 / 游玩 / 收尾四类节点分区，侧分支固定在右侧列；PASS / FAIL / 修正后重审 / 漏字段 / 随时复盘 / risk 触顶全部使用圆角正交路径与胶囊标签（色点 + 底色），避免线条压住文字。提供「适应」一键全览。
- 合并后的单图使用统一视觉语言：主流程整体在大框内，模型阶段、程序/玩家阶段、校验/修复节点按类型区分颜色，边线按语义着色，虚线表示玩家触发或条件路径。
- 节点详情卡不再随画布缩放；卡片内滚动不再触发画布缩放（wheel 事件会先判断是否落在卡片内）。
- 提示词设置把「格式修复（共享）」从阶段协议中拆出，单独放在「共享修复」分组；State-Sync 页签增加说明：它是语义字段补全，不是格式修复，只有补丁 JSON 不合法时才调用 format-repair。
