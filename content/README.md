# 玩家内容目录

这个目录是运行时内容源，不是程序代码。

- prompts/<promptId>/<version>.md：某个阶段的提示词版本文件。
- prompts/<promptId>/active.txt：当前启用的版本名。
- constraint-packs/<id>.json：场景约束包；场景生成读取当前选中的包。
- 新增/修改文件后刷新页面，前端会通过 /api/content 读取。
- 程序只在文件缺失时使用内置回退。
- 导入/导出仍然是标准 JSON / Markdown；玩家可以直接编辑这些文件。

版本管理边界：

- `content/prompts` 与 `content/constraint-packs` 是启动所需的内容，随仓库走，换机器后仍能按同一套提示词/约束开局。
- 案件、分支、Journal、游玩日志、截图属于本机运行时数据，不进入仓库（见根目录 `.gitignore`）。

约束包不决定 NPC 数量、证据数量或具体剧情；约束只提供创作边界。
