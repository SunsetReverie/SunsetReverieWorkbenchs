# 贡献指南

感谢你愿意参与 SunsetReverieWorkbenchs。这是一个个人工作台项目，贡献的目标是让代码更容易维护，而不是增加抽象层。

## 开始前

- 环境：Node.js ≥ 22.5（推荐 24.x）、pnpm ≥ 12。
- 先读 [README.md](README.md) 和 [工程规范与交付](DesignDrafts/docs/工程规范与交付.md)。
- 如果你要新增模块，按 [新增功能扩展清单](DesignDrafts/docs/新增功能扩展清单.md) 的跨层顺序做，不要漏注册。

```bash
corepack enable
pnpm install
pnpm dev
```

## 开发纪律

- `packages/core` 保持纯逻辑：不依赖 Fastify、Drizzle、`node:sqlite`、Vue 或任何 IO。
- `packages/ui` 不依赖业务模块，也不直接调用接口。
- `apps/web` 不 import `apps/server`；共享类型走 `packages/shared`。
- 色值只在 `packages/ui/styles/theme-var.less` 定义，业务样式引用 CSS 变量。
- 不引入需要 node-gyp 的原生模块；需要新增依赖时先跑 `pnpm audit-native`。
- 不为“以后可能用”创建空表、空 store、空组件或通用抽象层。

这些纪律有 ESLint / 测试兜底，提交前请让它们全绿。

## 提交前校验

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

修复涉及桌面端打包逻辑时，再按实际平台验证打包；日常改动不需要每次都生成安装包。

## 提交与 Pull Request

- 一个 PR 只做一件事；标题直接说明改了什么。
- 描述里写清楚：背景、改动、验证命令、是否涉及数据结构或迁移。
- 关联 Issue（如有），例如 `Closes #123`。
- 不要提交以下内容：`data/`、`.env`、`node_modules/`、`dist/`、`release*`、调试截图、日志。
- 不要提交你的个人数据库、附件、备份或 API Key。
- 提交 PR 即表示你同意你的贡献按本仓库的 [MIT 许可证](LICENSE) 发布。

## 报告问题

优先用 Issue 模板：

- 缺陷报告：请写清版本、系统、复现步骤、期望行为与实际行为。
- 功能建议：请说明要解决的问题，而不只是想要的实现。

安全漏洞不要公开提交 Issue，按 [SECURITY.md](SECURITY.md) 的方式反馈。

## 行为准则

参与本项目即表示你接受 [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)。
