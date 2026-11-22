# 玩家内容目录

这个目录是运行时内容源，不是程序代码。

- prompts/<promptId>/<version>.md：某个阶段的提示词版本文件。**只放你自己改过的版本**。
- prompts/<promptId>/active.txt：当前启用的版本名。
- 没有 `<promptId>/default.md` 时，该提示词的 default 版本直接用程序内置默认（随程序更新，永远是最新版）；这样修提示词才能对所有存档与已安装客户端生效。
- constraint-packs/<id>.json：场景约束包；场景生成读取当前选中的包。
- 新增/修改文件后刷新页面，前端会通过 /api/content 读取。
- 程序只在文件缺失时使用内置回退。
- 导入/导出仍然是标准 JSON / Markdown；玩家可以直接编辑这些文件。

版本管理边界：

- 仓库只跟踪**基线内容**：`content/constraint-packs/default.json` 与本文。程序自带的默认提示词在 `src/game/prompts/`，随代码走。
- `content/prompts/**`（版本文件与 `active.txt`）和自建约束包属于**本机内容**：已经在 `.gitignore` 里忽略，从设置面板导入/改名/切换版本都不会再出现在 git 里。
- 案件、分支、Journal、游玩日志、截图属于本机运行时数据，同样不进入仓库。
- 代价：这些文件**不受 git 保护**——换机器要自己拷 `content/`，`git clean -xdf` 会把它们一起删掉。要长期保留请自己备份（或改造成外置内容目录）。

约束包不决定 NPC 数量、证据数量或具体剧情；约束只提供创作边界。
