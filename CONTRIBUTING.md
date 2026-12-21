# 参与贡献

感谢你愿意改进 Mystery Engine。提交前请先读完 [README](README.md) 与 [AGENTS.md](AGENTS.md)，后者记录了当前架构边界与不可违反的不变量。

## 开发环境

- Node.js 22.12 或更高版本（推荐当前 22 LTS）、npm；桌面客户端打包面向 Windows。
- `npm install` 安装依赖；`npm run dev` 启动本地开发服务（默认 http://localhost:5173）。

## 提交前自检

```bash
npm run typecheck:all
npm test
npm run build
```

涉及真实模型或浏览器的回归脚本见 README 的「测试与验证」一节，需要自行配置兼容的模型端点和 API Key。

## 约定

- 不要提交 API Key、`.env`、存档、日志、截图、打包产物或个人提示词内容；仓库内只保留源码、基线内容、文档和测试。
- 一个 Pull Request 尽量聚焦一个主题，说明动机、改动范围与验证结果；修 bug 时优先补一条能复现它的测试。
- 新的玩法机制写入 `src/game/`；状态只能由 `state-reducer.ts` 修改，六工具契约、四层视图隔离、Risk 单向等硬边界不要绕过。
- 提示词改动需遵循 `AGENTS.md` 的同源约束并运行对应提示词测试；不要设置任意模型输出上限、自动摘要降级或上下文占比提示。
- 提交信息建议沿用现有风格（`fix:` / `feat:` / `docs:` / `refactor:` / `test:` + 中文简述）。

## 安全与隐私

请勿在 Issue、PR 或日志中粘贴真实 API Key、未打码的游戏存档或本机绝对路径。发现敏感信息请直接联系维护者处理，不要公开扩散。

## 许可

提交贡献即表示你同意以本项目的 [ISC License](LICENSE) 发布你的贡献。
