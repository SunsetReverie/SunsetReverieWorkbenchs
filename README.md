<div align="center">

<img src="apps/desktop/assets/icon.png" width="96" alt="SunsetReverieWorkbenchs 图标" />

# SunsetReverieWorkbenchs

**自托管的个人工作台 · 把日常工具收进同一个窗口**

<p>
  <img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" />
  <img src="https://img.shields.io/badge/Node-%E2%89%A522.5-339933?logo=node.js&amp;logoColor=white" alt="Node.js ≥ 22.5" />
  <img src="https://img.shields.io/badge/pnpm-%E2%89%A512-f9ad00?logo=pnpm&amp;logoColor=white" alt="pnpm ≥ 12" />
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-4b5563" alt="Windows / macOS / Linux" />
</p>

`Vue 3` · `Fastify` · `SQLite` · `Electron` · `Liquid Glass`

</div>

---

## 快速导航

- [界面预览](#界面预览)
- [为什么选它](#为什么选它)
- [功能一览](#功能一览)
- [快速开始](#快速开始)
- [三种使用形态](#三种使用形态)
- [桌面端](#桌面端)
- [命令速查](#命令速查)
- [目录结构](#目录结构)
- [文档导航](#文档导航)
- [贡献与许可](#贡献与许可)

## 界面预览

> [!NOTE]
> 截图来自隔离的本地演示环境，示例数据仅用于展示界面，不含真实个人信息。

| 亮色仪表盘                                          | 深色仪表盘                                         |
| --------------------------------------------------- | -------------------------------------------------- |
| ![亮色仪表盘](docs/screenshots/dashboard-light.png) | ![深色仪表盘](docs/screenshots/dashboard-dark.png) |

| 笔记文档                                | 工具箱                                |
| --------------------------------------- | ------------------------------------- |
| ![笔记文档](docs/screenshots/notes.png) | ![工具箱](docs/screenshots/tools.png) |

## 为什么选它

- **数据在自己手里**：默认只监听 `127.0.0.1`，数据库、附件与备份都留在 `data/`。
- **单一数据源**：多台设备访问同一个后端，不需要同步，也不会有冲突合并。
- **部署负担小**：SQLite 使用 Node 内置的 `node:sqlite`，没有 node-gyp 原生模块。
- **前后端同构纪律**：契约集中在 `packages/shared`，依赖方向由 ESLint 和测试机器校验。
- **桌面体验完整**：独立窗口、托盘、系统通知、窗口置顶，后台任务不依赖浏览器标签页。

> [!TIP]
> 想直接看怎么跑起来？跳到 [快速开始](#快速开始)。想发给别人用？看 [桌面端](#桌面端) 和 [文档导航](#文档导航)。

## 功能一览

| 模块       | 能力                                                         |
| ---------- | ------------------------------------------------------------ |
| 仪表盘     | 时钟与农历、迷你日历、今日待办、今日日程、快捷入口、专注统计 |
| 待办       | 到期状态、子任务、标签、排序与筛选                           |
| 笔记       | 文档编辑、目录、Markdown 导入导出                            |
| 收藏夹     | 链接与资料收藏                                               |
| 日程       | 日历视图、全天 / 时间段日程                                  |
| 万年历     | 公历、农历与节气                                             |
| 今日心情   | 每日心情记录                                                 |
| 文件管理   | 上传、预览、回收站                                           |
| 密码管理器 | 本地库保存，条目默认隐藏                                     |
| 番茄钟     | 计时、统计；桌面端可收进托盘继续运行                         |
| 通知中心   | 站内通知与桌面端系统通知                                     |
| 数据看板   | 使用情况统计                                                 |
| 工具箱     | JSON、正则、时间戳、Base64、UUID、二维码、PDF / 图片工具等   |
| AI 助手    | 可配置多家模型服务；Key 只存服务端                           |

## 快速开始

### 1. 准备环境

| 依赖 | 要求                                |
| ---- | ----------------------------------- |
| Node | **≥ 22.5**（推荐 24.x）             |
| pnpm | **≥ 12**（仓库固定 `pnpm@12.28.0`） |

```bash
node -v
pnpm -v
```

若本机还没有 pnpm，可用 Node 自带的 Corepack：

```bash
corepack enable
```

> [!WARNING]
> Node 低于 22.5 时没有 `node:sqlite`，后端会直接退出，这是刻意设计的启动检查。

### 2. 启动开发服务

```bash
pnpm install
pnpm dev
```

| 地址                    | 用途               |
| ----------------------- | ------------------ |
| <http://127.0.0.1:5173> | 前端开发服务       |
| <http://127.0.0.1:3000> | 后端服务           |
| `/api`                  | 由 Vite 代理到后端 |

首次打开会进入 `/setup`，填显示名称与密码创建本地账户。密码至少 8 位，且同时包含字母与数字。

### 3. 构建后只跑一个进程

```bash
pnpm build
pnpm start
```

打开 <http://127.0.0.1:3000>。此时后端直接托管 `apps/web/dist`，不需要前端 dev server。

### 4. 按需配置

默认配置适合本机使用。需要修改时：

```bash
cp .env.example .env
```

| 变量            | 默认值      | 说明                                         |
| --------------- | ----------- | -------------------------------------------- |
| `HOST`          | `127.0.0.1` | 本机使用保持默认；不要直接改成 `0.0.0.0`     |
| `PORT`          | `3000`      | 后端端口                                     |
| `DATA_DIR`      | `./data`    | 数据库、附件、备份目录                       |
| `COOKIE_SECURE` | `false`     | HTTPS 反代后设为 `true`                      |
| `TRUST_PROXY`   | `false`     | 反向代理后设为 `true`                        |
| `CORS_ORIGINS`  | 空          | 桌面端来源由服务端默认放行，这里只放额外来源 |
| `AI_API_KEY`    | 空          | AI 服务密钥，只保存在服务端                  |

> [!NOTE]
> `.env` 与 `data/` 均已在 `.gitignore` 中；`.env.example` 是可以提交的模板。

## 三种使用形态

| 形态            | 数据位置          | 适合场景                       |
| --------------- | ----------------- | ------------------------------ |
| 本地 Web 开发   | 本机 `data/`      | 改代码、调试                   |
| 单进程本地 Web  | 本机 `data/`      | 构建后只启动一个后端进程       |
| 服务器部署      | 服务器 `DATA_DIR` | 多设备访问同一份数据           |
| Electron 桌面端 | 本机或远程服务器  | 独立窗口、托盘、系统通知、置顶 |

桌面端的「本机」和「远程」两种形态数据彼此独立，不是同步关系；切换形态不会搬迁或删除已有数据。

## 桌面端

### 本地打包

```bash
# 当前平台
pnpm --filter @workbench/desktop pack

# 指定平台
pnpm --filter @workbench/desktop pack:win
pnpm --filter @workbench/desktop pack:mac

# 只生成解包目录，不出安装包
pnpm --filter @workbench/desktop pack:dir
```

产物在 `apps/desktop/release/`。项目零原生模块，打包时不需要 node-gyp；网络受限时可设置 `ELECTRON_MIRROR` 和 `ELECTRON_BUILDER_BINARIES_MIRROR`。

### CI 自动发布

推送 `v*` tag 时，`.github/workflows/desktop.yml` 会为 Windows、macOS、Linux 构建安装包，并自动创建 GitHub Release。

> [!NOTE]
> 当前安装包未做代码签名：macOS 首次打开需要右键「打开」，Windows 可能出现 SmartScreen 提示。请只从项目 Release 页面下载。

## 命令速查

在仓库根目录执行：

| 命令                                                      | 作用                                 |
| --------------------------------------------------------- | ------------------------------------ |
| `pnpm dev`                                                | 并行启动前端与后端开发服务           |
| `pnpm dev:web` / `pnpm dev:server`                        | 单独启动前端 / 后端                  |
| `pnpm build`                                              | 递归构建所有包，产出 `apps/web/dist` |
| `pnpm start`                                              | 启动后端并托管已构建前端             |
| `pnpm typecheck`                                          | 全仓类型检查                         |
| `pnpm lint`                                               | ESLint + Stylelint                   |
| `pnpm test`                                               | 全仓测试                             |
| `pnpm format`                                             | Prettier 格式化                      |
| `pnpm init-user`                                          | 服务端创建初始账户                   |
| `pnpm backup` / `pnpm restore`                            | 备份与恢复数据                       |
| `pnpm deploy:check` / `deploy:update` / `deploy:rollback` | 服务器部署检查、更新与回滚           |

完整校验：

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

## 目录结构

依赖方向保持单向：`web → ui/platform/core/shared`，`server → core/shared`；`core` 不依赖框架与 IO，`ui` 不依赖业务模块。ESLint 规则会把违规依赖拦下。

<details>
<summary>展开查看完整目录树</summary>

```text
.
├── apps/
│   ├── web/        # Vue 3 前端与路由、页面、API 封装
│   ├── server/     # Fastify 后端、数据库、迁移与运维脚本
│   └── desktop/    # Electron 壳、托盘、窗口与 preload
├── packages/
│   ├── shared/     # 前后端共享契约、常量与类型
│   ├── core/       # 纯逻辑，无框架无 IO
│   ├── platform/   # Web / Desktop 平台能力抽象
│   └── ui/         # Wb* 组件库、主题与样式令牌
├── DesignDrafts/   # 设计稿与中文设计文档
├── scripts/        # 仓库级审计脚本
└── .github/        # Issue / PR 模板与 GitHub Actions
```

</details>

## 文档导航

| 主题               | 文档                                                      |
| ------------------ | --------------------------------------------------------- |
| 工程规范与依赖方向 | [工程规范与交付](DesignDrafts/docs/工程规范与交付.md)     |
| 本机部署与分发     | [本地部署与分发](DesignDrafts/docs/本地部署与分发.md)     |
| 服务器部署         | [服务器部署](DesignDrafts/docs/服务器部署.md)             |
| 桌面端使用         | [桌面端使用指南](DesignDrafts/docs/桌面端使用指南.md)     |
| 组件库与主题       | [设计系统与组件库](DesignDrafts/docs/设计系统与组件库.md) |
| 新模块扩展清单     | [新增功能扩展清单](DesignDrafts/docs/新增功能扩展清单.md) |
| 接口               | [API 接口清单](DesignDrafts/docs/API接口清单.md)          |
| 数据库             | [数据库设计](DesignDrafts/docs/数据库设计.md)             |

> [!NOTE]
> `DesignDrafts/docs/` 中部分旧文档仍写着 pnpm 10.x；实际约束以根目录 `package.json` 为准（pnpm ≥ 12）。

## 安全边界

- 默认只监听 `127.0.0.1`，避免同一网络内其他人直接访问。
- 对外部署时建议同机反向代理终止 TLS，并保持 `HOST=127.0.0.1`。
- AI Key 只存服务端 `.env`，不会下发到浏览器。
- `data/`、`.env`、`node_modules/` 均不入库。
- 项目不内置自动更新与代码签名；升级和分发由使用者自行决定。

> [!WARNING]
> 不要把 `HOST` 直接改成 `0.0.0.0` 来“方便访问”。正确做法是用反向代理终止 TLS，并保持应用只监听本机。

## 贡献与许可

欢迎提 Issue 或 Pull Request。提交前请先读 [CONTRIBUTING.md](CONTRIBUTING.md)，并确保本地校验通过。安全问题不要公开提交 Issue，请按 [SECURITY.md](SECURITY.md) 的方式反馈。

<div align="center">

[MIT](LICENSE) © SunsetReverieWorkbenchs contributors

</div>
