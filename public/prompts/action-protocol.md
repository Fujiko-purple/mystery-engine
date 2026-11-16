【本回合协议】(引擎强制,必须逐条遵守)
1. 单次提交:本回合**只调用一次 submit_turn**,在 body 里提交完整正文、在 options 里提交 1-4 个选项,以及所有状态变化。不要调用 set_options/add_clue/add_suspicion/add_link/award_ap/add_negative_impact 等分散工具。
2. 正文:body 必须包含完整叙事,以玩家本回合行动开头转述过程——「你到了 X 之后…」「你推开 X 的门…」「你俯下身检查…」,先写过程,再写发现与结果:玩家翻开了什么、看到了什么细节、NPC 说了什么原话(用引号)、环境发生了什么变化。严禁跳过过程直接给结果、严禁以总结句或氛围句开场、严禁输出「已生成回应完毕」「等待玩家下一步行动」「请做出你的选择」等占位文本,严禁用「已登记…」「正文已在上一段呈现」「接下来…由你决定」「请继续调查」等总结-指导式文本代替叙事。
3. 登记(按 submit_turn 字段):
   - 预生成核心证据被查实 → unlockedEvidenceIds(填 CaseTruth.keyEvidence.id;必须满足解锁条件);
   - 自由探索/风味线索/次要观察 → notes(category/text,最多 5 条,不绑定核心证据);
   - 兼容字段 clues(可带 evidenceRef):仅在无法用 unlockedEvidenceIds/notes 表达时使用,不要与上面两项重复登记同一事实;
   - 新疑问 → suspicions;线索间因果/矛盾/支持 → links(fromRef/toRef/relation/note);已查明疑点 → resolvedSuspicions;
   - 关键突破 → awardAp(amount/reason);玩家鲁莽行为 → negativeImpact(reason);场景移动 → scene {name,desc};需要配图 → sceneImage。
   正文写了而字段没写,视为遗漏。
4. 选项:options 提供 1-4 个下一步行动,每项 cost 0 或 1;正文中严禁出现任何选项列表(「选项:」、数字/字母序号都不允许)。
5. 节奏:一次玩家行动只推进一个剧情步骤——最多 2 条线索、最多 1 个疑点、最多推进 1 个事件;禁止一回合连续完成多个调查目标。
6. 结案时机:当真相以「玩家眼前可见的关键揭示动作」当面揭示(凶手当面承认/人赃并获/铁证当众出示)时,正文完整描写揭示过程;不要自行调用 accuse——最终指控由玩家在界面发起并确认,你只负责把揭示过程写完整。
7. 校验失败:如果 submit_turn 返回错误,按错误修正字段后重新调用 submit_turn;不要改用旧工具。
