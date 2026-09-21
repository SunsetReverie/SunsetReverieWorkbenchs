# 个人工作台 · 项目规划

> 状态：规划已确认 · 版本：v0.3 · 更新日期：2026-09
>
> 目标：一个运行在本机的个人一站式工作台（Web 优先，后期桌面端复用同一套代码）。

---

## 0. 修订说明

### 0.1 v0.1 → v0.2：技术选型与模块范围

v0.1 是「技术预研稿」，v0.2 与 `design/app.html` 十屏设计稿对齐，并按确认结果修订技术选型：

| 议题       | v0.1           | v0.2 起（已确认）                   | 原因                                                                  |
| ---------- | -------------- | ----------------------------------- | --------------------------------------------------------------------- |
| 后端框架   | NestJS 11      | **Fastify + Zod 手写分层**          | 个人单体项目，DI/装饰器收益低于样板成本；贴合既有手感                 |
| UI 组件库  | Element Plus   | **完全自研，零第三方组件库**        | 设计稿是 100% 定制玻璃拟态，第三方覆盖成本高于自研                    |
| 笔记编辑器 | Vditor         | **CodeMirror 6 + markdown-it 双栏** | Vditor 自带工具栏与主题体系，与玻璃拟态冲突且体积大                   |
| 数据看板   | 自定义图表工具 | **自动统计看板**                    | 设计稿定位为「效率回顾」，数据零录入；自定义图表工具工作量高出 3~5 倍 |
| ORM        | Prisma         | **Drizzle ORM + `node:sqlite`**     | Prisma 携带原生 query engine 二进制，破坏「纯 JS 依赖」原则           |
| 图表       | ECharts 5      | **移除依赖，全部自绘**              | 设计稿图表形态简单（CSS 柱状 / SVG 环形 / CSS 热力图）                |
| 认证哈希   | scrypt         | scrypt（维持）                      | 无原生依赖                                                            |
| 模块范围   | 6 个           | **10 屏 + 横切能力**                | 补入工具箱、番茄钟、设置                                              |

### 0.2 v0.2 → v0.3：对齐更完整的设计稿

设计稿已扩充到 **11 屏**（新增通知中心）并补入 **`mobile.html` 响应式布局稿**，同时从 `DesignDrafts-bf` 并入了一批经过实测的落地结论：

| 新增/修正                   | 内容                                                                                  | 落点                                                       |
| --------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **M11 通知中心**            | 设计稿第 11 屏，独立模块（此前完全遗漏）                                              | §4 M11                                                     |
| **M12 全局搜索 / 命令面板** | 从「横切能力」提升为独立模块（跳转类 + 检索类）                                       | §4 M12                                                     |
| **响应式五档**              | XS / SM / MD / LG / XL 全覆盖，含平板中间态；`data-bp` 属性                           | [`docs/响应式适配方案.md`](docs/响应式适配方案.md)         |
| **三层 token 体系**         | L1 原始值（Less）/ L2 语义（CSS 变量）/ L3 组件级                                     | §2.5                                                       |
| **玻璃「两个层级」**        | **材质档位**（元素自身，不可切换）× **全局浓度**（用户可切换）；新增 `off` 纯色降级档 | §2.5                                                       |
| **平台能力抽象层**          | `packages/platform`：通知 / 文件对话框 / 剪贴板 / 窗口托盘，Web 与桌面端双实现        | §3.3                                                       |
| **前后端契约共享**          | Zod schema 放 `packages/shared`，自研 `WbForm` 直接消费                               | §3.4                                                       |
| **配置中心**                | `settings` KV 表 + 带默认值的 Zod 注册表，`GET` 返回合并后的完整对象                  | §3.5                                                       |
| **落地陷阱清单**            | 背景层负层级陷阱、光斑四色参数、登录页玻璃球、像素比对方法等                          | [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md) |
| **工期修正**                | Phase 0 由 1.5 周上调为 **3~4 周**（自研组件库批 1 + 设计系统）                       | §5                                                         |

**细化文档索引**：

| 文档                                                       | 内容                                                                                               |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [`docs/数据库设计.md`](docs/数据库设计.md)                 | 全部表结构、索引、FTS5 全局搜索、迁移、备份、扩展说明                                              |
| [`docs/API接口清单.md`](docs/API接口清单.md)               | 全端点定义、统一响应、SSE 流式规范、AI 工具调用、错误码                                            |
| [`docs/AI助手使用指南.md`](docs/AI助手使用指南.md)         | AI 配置（档案/.env）、工具与确认机制、AI 记忆、语义检索                                            |
| [`docs/设计系统与组件库.md`](docs/设计系统与组件库.md)     | 三层 token、材质档位 × 全局浓度、组件批次与规范、编码红线                                          |
| [`docs/响应式适配方案.md`](docs/响应式适配方案.md)         | 五档断点、适配矩阵、响应式与自适应的划分、实现约束                                                 |
| [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md) | 实测踩坑结论、像素比对方法、设计稿落地检查单                                                       |
| [`docs/工程规范与交付.md`](docs/工程规范与交付.md)         | 目录结构、编码与提交规范、安全基线、测试、桌面端约束                                               |
| [`docs/桌面端使用指南.md`](docs/桌面端使用指南.md)         | 面向使用者：打包、安装（含未签名的处理）、两形态首启、托盘与后台计时、数据位置、切换形态、常见问题 |
| [`docs/本地部署与分发.md`](docs/本地部署与分发.md)         | 编译前端 → 打包（排除个人数据）→ 接收方安装启动的全流程                                            |
| [`docs/服务器部署.md`](docs/服务器部署.md)                 | 部署到服务器（多设备同一份数据）：反代 + HTTPS + systemd / 宝塔 / 1Panel                           |

---

## 1. 项目定位

- **形态**：个人使用的 Web 应用（初期 localhost 运行），后期打包为桌面应用。
- **核心价值**：把笔记、待办、收藏、文件、工具箱、番茄钟、数据统计、AI 助手聚合到一个界面，形成个人「数字桌面」。
- **视觉定位**：Liquid Glass（玻璃拟态）——玻璃材质三档 × 9 套配色 × 亮暗双主题，全站 token 驱动。
- **平台范围**：**桌面浏览器（主）→ 移动端浏览器 → 桌面应用**。三端共用同一套前端代码，不存在 `mobile/` 目录或第二套实现。
- **使用方式**：单用户 + 密码登录；数据全部留在本机，不出网（AI 除外，且仅发送对话内容）。

### 1.1 设计稿清单与责任划分

| 设计稿文件             | 内容                                                                         | 对应模块      |
| ---------------------- | ---------------------------------------------------------------------------- | ------------- |
| `design/index.html`    | 风格规范：色彩 / 玻璃材质三档 / 圆角 / 字体 / 基础组件 / 9 套配色            | §2.5 设计系统 |
| `design/login.html`    | 登录页（漂浮玻璃球 + 强玻璃卡片）                                            | M0            |
| `design/app.html`      | **桌面版**主界面 11 屏（含通知中心）                                         | M1~M12        |
| `design/mobile.html`   | **响应式布局稿**：五档断点说明 + 栅格塌陷规则 + 10 个画框（8 手机 + 2 平板） | §2.6          |
| `design/css/style.css` | 全部设计 token 与基础组件类（配色 / 玻璃档位的唯一来源）                     | §2.5          |
| `design/preview/`      | 无头渲染截图（快速评审用）                                                   | —             |

> **责任划分**：`design/` 是**视觉与交互的准绳**（具体到像素与动效），`PLAN.md` 是**工程与范围的准绳**（模块、优先级、数据与接口）。
> 两者冲突时，视觉以 `design/` 为准，范围与优先级以本文档为准。

**侧栏一级导航为 6 项**：仪表盘 / 待办 / 笔记 / 工具箱 / AI 助手 / 设置。
番茄钟为独立屏幕（由顶栏常驻胶囊进入）；收藏 / 文件 / 数据看板 / 通知中心从仪表盘快捷入口或顶栏进入
（设计稿中收藏/文件/看板虽标注为「规划中」，但页面已完整设计并实现 ——
仪表盘快捷入口 7 项现已全部接入对应路由，最近笔记 / 收藏精选两卡也已接入真实数据）。

## 2. 技术选型

### 2.1 前端（apps/web）

| 领域     | 选型                                                                               | 说明                                                                   |
| -------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 框架     | Vue 3.5+（Composition API + `<script setup>`）                                     | 全量 TS，禁用 Options API                                              |
| 语言     | TypeScript 5.x（strict）                                                           | 前后端统一类型                                                         |
| 构建     | **Vite 8**（Phase 0 实测版本）                                                     | 与 `@vitejs/plugin-vue` 6 配合已验证                                   |
| 样式     | **Less 4** + CSS 自定义属性                                                        | Less 负责结构与配方，CSS 变量负责运行时主题（§2.5）                    |
| 状态     | **Pinia 4**                                                                        | 按模块拆 store，禁止跨 store 直接调用                                  |
| 路由     | **Vue Router 5**                                                                   | 全局前置守卫做登录拦截                                                 |
| UI 组件  | **全自研 `@workbench/ui`**（`packages/ui`）+ 业务组件（`apps/web/src/components`） | 不引入任何第三方组件库                                                 |
| 图标     | **自绘内联 SVG 图标集** `WbIcon`                                                   | 不引图标字体（避免 FOUC、无法跟随 `currentColor` 与主题）；约 40~60 个 |
| 笔记编辑 | **CodeMirror 6 + markdown-it**                                                     | 左编辑右预览，滚动同步；只读渲染器 `WbMarkdown` 供 AI 消息与预览复用   |
| HTTP     | Axios                                                                              | 统一封装 + 拦截器；Vite dev proxy 转发后端                             |
| 校验     | **Zod**（`packages/shared`）                                                       | 前后端共享同一份 schema；自研 `WbForm` 直接消费（§3.4）                |
| 日期处理 | 原生 `Intl` + 自研轻量工具                                                         | 需求简单，不引入 dayjs                                                 |
| 测试     | Vitest + @vue/test-utils                                                           | 工具函数、store、关键组件的交互与可访问性                              |

> **图表不引依赖**：设计稿的图表形态固定（CSS 柱状 / SVG 环形 / CSS 热力图 / 横条），全部自绘，见 `docs/设计系统与组件库.md` §4.3。
> **组件库的范围纪律**：CodeMirror 6 属「编辑器内核」而非 UI 组件库，与「零第三方组件库」不冲突。
>
> **不引入自动引入插件**（Phase 0 调整）：组件与 API 一律**显式 import**，
> 不使用 `unplugin-auto-import` / `unplugin-vue-components`。
> 理由：显式 import 更利于 strict TS 的类型推导与依赖追踪，也让「这个组件被谁用了」可以直接搜索到；
> 自动引入省下的少量书写量，不值得换一层隐式魔法。
>
> **TypeScript 只能用 5.x**：`typescript-eslint@8` 的 peer 范围是 `>=4.8.4 <6.1.0`，而 npm latest 已是 7.x。
> 升级 TS 必须等 typescript-eslint 跟进，否则 lint 直接不可用。

### 2.2 后端（apps/server）

| 领域     | 选型                                                                                                                  | 说明                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 运行时   | **Node 24**（本机 v24.12.0 已满足）                                                                                   | 要求 `>=22.5`，因需使用内置 `node:sqlite`                                         |
| 框架     | **Fastify 5**                                                                                                         | 高性能、插件体系轻、原生 TS 支持好                                                |
| 参数校验 | **Zod** + `fastify-type-provider-zod`                                                                                 | schema 即类型，同时驱动运行时校验与 TS 类型推导                                   |
| 分层     | `routes / services / repositories` 手写三层                                                                           | 不引入 DI 容器，用工厂函数注入依赖                                                |
| ORM      | **Drizzle ORM `1.0.0-rc.4`**（`drizzle-orm/node-sqlite`）                                                             | 零原生依赖；schema 为 TS 声明式。**精确锁定版本**（不写 `^`），理由见下方风险提示 |
| 数据库   | SQLite via **`node:sqlite`**（`DatabaseSync`）                                                                        | Node/Electron 内置模块，无 native addon                                           |
| 密码哈希 | Node 内置 `crypto.scrypt` + 随机盐                                                                                    | 无原生依赖                                                                        |
| 会话     | 随机 token，库内只存 `sha256`；浏览器走 httpOnly + SameSite=Lax Cookie，桌面端走 `Authorization: Bearer`（见 §3.6.2） | 单用户简单防护，比 JWT 更省心；双通道是为跨源场景（桌面端连远程）准备的           |
| AI 流式  | SSE（Server-Sent Events）                                                                                             | 对话流式输出，支持客户端中断                                                      |
| 定时任务 | Fastify 插件 + `node-cron`（或 `setInterval` 封装）                                                                   | 到期提醒扫描、自动备份（§4 M11）                                                  |
| 日志     | pino（Fastify 内置）                                                                                                  | 结构化输出，按天轮转保留 14 天                                                    |
| 测试     | Vitest + Fastify `inject()`                                                                                           | 服务层单元 + 路由集成                                                             |

> **数据层风险提示（Phase 0 已实测，结论比预估更明确）**
>
> 实测结果：**`node-sqlite` 驱动只存在于 Drizzle v1.0（当前 `1.0.0-rc.4`）**。
> 稳定版 `drizzle-orm@0.45.2` 的 `exports` 里有 `better-sqlite3` / `bun-sqlite` / `expo` / `op` / `libsql` / `durable` / `sqlite-proxy`，
> **唯独没有 `./node-sqlite`**。也就是说：想要「零原生依赖 + 类型安全 ORM」这两点同时成立，只能用 RC 版本。
>
> 三个选项的取舍：
>
> | 方案                                 | 原生依赖 | 稳定性 | 结论                                                             |
> | ------------------------------------ | -------- | ------ | ---------------------------------------------------------------- |
> | Drizzle `1.0.0-rc.4` + `node:sqlite` | 无       | RC     | **采用**，精确锁定版本                                           |
> | Drizzle `0.45.2` + `better-sqlite3`  | **有**   | 稳定   | 否决 —— 破坏「无原生依赖」硬约束，Electron 需 `electron-rebuild` |
> | 不用 ORM，`node:sqlite` + 手写 SQL   | 无       | 稳定   | 随时可退的降级路径（见下）                                       |
>
> **锁定策略**：`package.json` 里写精确版本 `1.0.0-rc.4`（不带 `^`），
> 避免自动升到 rc.5 时被破坏性变更击中。升级必须显式、且先跑通全量测试。
>
> **对冲已落地**：数据库连接与全部 SQL 收口在 `repositories/` 目录，
> `src/db/client.ts` 是唯一创建连接的地方。若要降级到「手写 SQL」，业务代码零改动。
>
> **另需知悉**：Node 24.12 下 `node:sqlite` 仍会打印 `ExperimentalWarning`（功能可用，无需实验标志）。
> 这是 Node 侧的状态，与 Drizzle 无关；不要用 `--no-warnings` 全局屏蔽（会一并掩盖真实告警）。
>
> **RC 的第二个 API 差异（已实测）**：v1.0 的 `DrizzleSQLiteConfig` 定义是
> `Omit<DrizzleConfig<..., TRelations>, 'schema'>` —— **`schema` 被显式排除**，
> 照官方文档写 `drizzle({ client, schema })` 会直接类型报错。
> 本项目不使用关系查询 API（`db.query.*`），因此直接传表对象即可：
> `db.select().from(users)`，类型同样完整。见 `src/db/index.ts` 的注释。
>
> **✅ 真实读写验证已通过**（`pnpm --filter @workbench/server verify-data-layer`）：
> 插入 / 唯一约束 / 查询 / 可空字段 / 更新 / `count(*)` / 布尔模式 / 外键级联删除 / JSON 往返 —— 全部正确，
> 其中 `count(*)` 约 0.33ms、插入约 3.71ms。**结论：这条组合可以放心使用。**

### 2.3 数据存储

- **主库**：SQLite 单文件，开发期 `data/app.db`；桌面端为 `<userData>/workbench/app.db`（**绝不能落在 asar 或 `resources` 内**，那里只读）。
- **文件**：本地磁盘 `data/uploads/`（按 `YYYY/MM` 分目录）+ 元数据入 SQLite。
- **备份**：`VACUUM INTO` 快照 + `uploads/` 打包为 zip，保留最近 10 份。
  > ⚠️ WAL 模式下**不能直接复制 `.db` 文件**（会漏掉 `-wal` 中未落盘的数据），必须用 SQLite 官方在线备份能力。
- **PRAGMA**：`journal_mode=WAL`、`foreign_keys=ON`、`busy_timeout=5000`、`synchronous=NORMAL`。
- **全文搜索**：SQLite FTS5 统一索引表（跨笔记/待办/收藏/文件），中文采用应用层逐字切分方案。

### 2.4 工程组织（monorepo）

使用 **pnpm workspace**（本机 pnpm 10.33.2），核心逻辑与传输层解耦，为桌面端铺路：

```
workbench/
├─ pnpm-workspace.yaml
├─ package.json                     # 根：统一脚本、共享 devDependencies、engines
├─ tsconfig.base.json
├─ .env.example
├─ apps/
│  ├─ web/                          # Vue3 前端
│  ├─ server/                       # Fastify 后端
│  └─ desktop/                      # 【Phase 10】Electron 壳
├─ packages/
│  ├─ shared/                       # 前后端共享：Zod schema / TS 类型 / 常量 / API 路径
│  ├─ core/                         # 纯领域逻辑（零框架、零 IO）
│  ├─ ui/                           # 自研组件库 + 设计系统（tokens / 主题 / 基础组件）
│  └─ platform/                     # 平台能力抽象层（接口 + web/desktop 双实现）
├─ docs/                            # 文档
├─ scripts/                         # 备份、恢复、打包等脚本
└─ data/                            # 运行期数据（.gitignore）
```

**包依赖方向（单向，禁止反向引用）**：

```
apps/web     → ui, shared, platform, core
apps/server  → shared, core
apps/desktop → 仅加载 web 构建产物，并注入 platform 的 desktop 实现
platform     → shared
core         → shared
ui           → shared（仅类型）/ 不依赖任何业务模块
```

> 用 ESLint 的 `no-restricted-imports` 强制约束方向，尤其**禁止 `core` 依赖 Fastify / Drizzle / Vue**、**禁止 `ui` 依赖 `core` / `platform`**。
> 这是「桌面端可复用」与「组件库可独立演进」的前提，靠自觉一定会破。

### 2.5 设计系统：三层 token 与样式分工

设计稿的全部 token 在 `design/css/style.css`。实现侧**自建一套三层 token**：

| 层            | 内容                                                                                 | 载体                                       | 运行时可切换  |
| ------------- | ------------------------------------------------------------------------------------ | ------------------------------------------ | ------------- |
| **L1 原始值** | 色阶、字号、圆角、间距、断点、时长、`z-index`                                        | Less 变量（`tokens.less`）                 | ❌ 编译期常量 |
| **L2 语义**   | `--wb-color-text-1/2/3`、`--wb-color-primary`、`--wb-glass-blur`、`--wb-radius-lg` … | **CSS 变量**（`theme-var.less`，亮暗两套） | ✅            |
| **L3 组件级** | `--wb-button-bg`、`--wb-card-border` …                                               | CSS 变量，默认取 L2                        | ✅            |

**为什么必须分层**：Less 变量是编译期常量，编译后值已内联进 CSS，**运行时改不了**。
而设计稿要求「9 套配色 × 亮暗双主题 × 4 档玻璃浓度」实时切换（设置页有实时预览）。
因此 **Less 只做结构与配方（mixin、圆角、布局、断点），可切换的视觉值一律走 CSS 变量 + `data-*` 属性**。

**属性驱动**（四个属性组合，全部写进 `<html>`）：

```html
<html data-theme="dark" data-accent="ocean" data-glass="standard" data-bp="lg"></html>
```

**玻璃有两个层级，不要混为一谈**（这是本设计系统最容易搞错的地方）：

| 概念         | 取值                                                        | 可切换        | 由谁决定                                                                  | 落点                            |
| ------------ | ----------------------------------------------------------- | ------------- | ------------------------------------------------------------------------- | ------------------------------- |
| **材质档位** | 强 / 标准 / 轻（规范页 30 / 24 / 14px）                     | ❌            | 元素自身语义：弹窗/登录卡/浮层用强，卡片/侧栏/顶栏用标准，输入框/标签用轻 | 组件的 **`material` prop**      |
| **全局浓度** | 默认 26px / `light` 15px / `rich` 36px / **`off` 纯色降级** | ✅ 用户可切换 | 设置页 → `data-glass` 属性                                                | 全局 CSS 变量 `--wb-glass-blur` |

> `off` 档**必须彻底移除 `backdrop-filter`**，而不是把 blur 设为 0 —— 后者仍会创建合成层，照样掉帧。
> 材质档位与全局浓度的具体换算公式（含设计稿数值对齐与校准方式）见 [`docs/设计系统与组件库.md`](docs/设计系统与组件库.md) §2.5。

**其它硬性约束**：

1. **属性驱动，且每套配色的必填变量全部无条件写入**（哪怕写 `none` / `transparent`）。
   否则从 A 配色切到 B 配色时，A 独有而 B 未覆盖的变量会**残留**，这类问题极难排查。写入逻辑只有 `apply-theme.ts` 一处，组件与页面不允许直接改 `document.documentElement`。
2. **首屏防闪烁（FOUC）**：主题偏好必须在 HTML 内联脚本中同步读取并写入 `<html>`，早于任何样式与组件渲染。
   **`data-accent` / `data-glass` 同样要前置**，否则会先出现默认配色再跳变。内联脚本实现见 [`docs/设计系统与组件库.md`](docs/设计系统与组件库.md) §3.2。
3. **素底三套配色**（石墨 / 靛蓝 / 蜜橙）的处理是「**隐藏光斑 + 背景层换纯色**」，不是把背景层变透明 —— 后者会连页面渐变一起抹掉，只剩浏览器白底。是否素底由 `ACCENT_PRESETS[].aurora` 一个字段决定，**不要在 Less 里再列一份配色名单**。
4. **设计稿已处理 `prefers-reduced-motion` 降级**，实现侧在 `reset.less` 保留同一套全局降级规则。

### 2.6 响应式策略（概要）

目标是**五档断点全覆盖**，不是「桌面 + 手机」两档 —— 小屏手机与**平板中间态**都要有明确布局，否则 768~1023px 这一段会无处安放。

| 令牌       | min-width | 设备档                     | 基准机型                        |
| ---------- | --------- | -------------------------- | ------------------------------- |
| _（默认）_ | < 640px   | **XS** 小屏手机            | 安卓 360×640、iPhone SE 375×667 |
| `@bp-sm`   | ≥ 640px   | **SM** 手机（含横置）      | iPhone 14 Pro 390×844           |
| `@bp-md`   | ≥ 768px   | **MD** 平板竖屏            | iPad 768×1024                   |
| `@bp-lg`   | ≥ 1024px  | **LG** 平板横屏 / 小笔记本 | iPad 横屏 1024×768              |
| `@bp-xl`   | ≥ 1280px  | **XL** 标准桌面            | 设计稿原稿宽度                  |

**核心策略：能力下沉到组件，页面保持干净。**

| 类型       | 含义                           | 本项目例子                                                                                         | 实现手段                                                                                 |
| ---------- | ------------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **响应式** | 同一套 DOM，布局随宽度连续变化 | 栅格塌陷 12 列 → 1 列、内边距、字号                                                                | 纯 CSS：媒体查询 + 断点 mixin                                                            |
| **自适应** | 同一套代码，结构离散切换       | 侧栏三态（完整/折叠 56px/抽屉）、表格 ↔ 卡片列表、设置页左导航 ↔ `WbSelect`、顶栏胶囊 ↔ 底部常驻条 | **优先做进组件**（`WbNav` / `WbTable` / `WbSegmented`）；组件无法覆盖时才在页面用 `v-if` |

> **这是自研组件库最大的收益点**：`WbTable` 可以直接实现「宽屏渲染 `<table>`、窄屏渲染卡片列表」，页面侧只有一句 `<WbTable :columns :data />`。
> 用第三方组件库时 `<table>` 的 DOM 改不动，页面只能按档位渲染两套结构。

**两条硬约束**：

1. **断点必须引用 Less 变量**（`@bp-*`），不要硬编码 `768px`；Less 侧的值由 `packages/ui/src/theme/breakpoints.ts` 生成/校验，保证与 TS 同源。
2. **一律移动优先**（`min-width` 向上叠加），样式的默认值面向 XS。**不要混用 `max-width` 的桌面优先写法** —— 两种策略混在一起会让断点重叠区的样式互相打架。

> 完整的五档适配矩阵（侧栏 / 栅格 / 待办 / 笔记 / 番茄钟 / 设置 / 工具箱 / 触控目标 / 玻璃浓度共 15 行）、
> 平板档与小屏档的关键点、`useBreakpoint()` 的实现约束，见 [`docs/响应式适配方案.md`](docs/响应式适配方案.md)。

## 3. 架构设计

### 3.1 分层

**后端**：

```
传输层 (Fastify routes + Zod schema，HTTP / SSE)
   ↓ 调用（只传 DTO，不传 Request/Reply）
服务层 (services：笔记/待办/收藏/文件/工具箱统计/番茄钟/看板/通知/AI)
   ↓ 调用（纯函数，无 IO）
核心层 packages/core（领域规则：优先级排序、番茄轮次流转、统计聚合、逾期判定）
   ↓ 通过仓储接口读写
数据层 (repositories：Drizzle + node:sqlite) + 文件系统 (data/uploads)
```

**前端**：

```
视图层 (apps/web 屏幕与业务组件)
   ↓ 使用
组件层 (packages/ui 自研基础组件 + 设计系统，无业务语义)
   ↓
状态层 (Pinia：用户 / 主题 / 布局 / 番茄钟 / 通知)
   ↓ 调用
数据访问层 (apps/web/src/api，经 platform 与 shared 的类型约束)
   ↓
HTTP → 后端 /api/v1     （Web 与桌面端都走这条，保持单一数据源）
```

- **核心思想**：`services` 只依赖 `core` 的纯逻辑与 `repositories` 的接口，不依赖 HTTP / DB 细节，桌面端可直接复用整条链路。
- **ORM 对冲**：数据访问通过仓储接口暴露，服务层只依赖接口、不直接依赖 Drizzle。实现层**不向业务层泄漏 ORM 专有类型**，也不使用原始 SQL 逃生舱（确需时集中在 repositories 内并注释原因）。
  → 若 §2.2 的「数据层可替换性验证」结论要求更换驱动，改动仅局限在 repository 实现层。
- **横切关注点**：鉴权（Fastify preHandler 钩子）、错误处理（全局 `setErrorHandler`）、日志、请求校验均由插件实现，不侵入业务层。

> **设计取舍**：桌面端**不引入**「直连本地 SQLite」的第二套数据源。
> 方案 A（Electron 内置本地服务）下前后端零改动，收益最大、风险最低；双数据源会带来同步与迁移的一致性灾难。
> 因此 `platform` 层只负责「非数据类」的平台能力（窗口、通知、文件对话框、托盘等），**不承担数据访问**。

### 3.2 API 约定

- RESTful，统一前缀 `/api/v1`。
- 响应结构 `{ code, data, message }`，`code = 0` 表示成功；HTTP 状态码语义化。
- 分页统一 `?page=1&pageSize=20`，返回 `{ list, total, page, pageSize }`。
- 并发更新用 `updated_at` 做乐观锁（携带 `expectedUpdatedAt`，不一致返回 409）。
- 完整端点见 [`docs/API接口清单.md`](docs/API接口清单.md)。

### 3.3 平台能力抽象层（packages/platform）

Web 与桌面端的差异**不在数据层，而在系统能力**。设计稿里已出现多个依赖平台能力的场景
（番茄钟结束提醒、待办到期通知、文件上传、导出笔记、设置页的通知开关），必须在 Phase 0 就定义好接口，否则后期会散落在各组件里难以回收。

```ts
/**
 * 平台能力适配器。
 * Web 端实现走浏览器 API；桌面端实现走 Electron IPC（renderer 侧通过 preload 暴露的方法）。
 */
export interface PlatformAdapter {
  /** 运行环境标识 */
  readonly kind: 'web' | 'desktop';

  /** 系统通知（番茄钟结束、待办到期） */
  notify(payload: { title: string; body: string; silent?: boolean }): Promise<void>;
  /** 申请/查询通知权限；桌面端恒为 granted */
  requestNotifyPermission(): Promise<'granted' | 'denied' | 'default'>;

  /** 文件选择：Web 用 input[type=file]，桌面端用原生对话框（可拿到真实路径） */
  pickFile(options?: { multiple?: boolean; accept?: string }): Promise<PickedFile[]>;
  /** 保存文件到本地（导出笔记、下载备份包） */
  saveFile(options: {
    name: string;
    data: Blob | string;
  }): Promise<{ canceled: boolean; path?: string }>;

  /** 剪贴板 */
  clipboard: { read(): Promise<string>; write(text: string): Promise<void> };

  /** 窗口控制：桌面端生效，Web 端为 no-op */
  window: {
    available: boolean;
    setAlwaysOnTop(on: boolean): Promise<void>;
    minimizeToTray(): Promise<void>;
    /** 托盘角标：待办未完成数 / 番茄钟剩余 */
    setTrayBadge(count: number): Promise<void>;
  };

  /** 开机自启（仅桌面端） */
  setAutoLaunch?(enabled: boolean): Promise<void>;

  /** 本地日志落盘（桌面端写到 userData/logs，便于排查） */
  writeLog?(entry: { level: string; message: string; meta?: unknown }): Promise<void>;
}
```

| 能力       | Web 实现                                             | 桌面端实现                               |
| ---------- | ---------------------------------------------------- | ---------------------------------------- |
| `notify`   | Notification API（需权限，页面后台时可能被节流）     | Electron `new Notification()`，稳定可靠  |
| `pickFile` | `input[type=file]`（拿不到真实路径，得到 File 对象） | `dialog.showOpenDialog`（可拿路径）      |
| `saveFile` | `<a download>` 触发下载                              | `dialog.showSaveDialog` + `fs.writeFile` |
| `window`   | `available: false`，全部 no-op                       | BrowserWindow API + Tray                 |
| `writeLog` | 开发期 console；生产走 `POST /api/v1/logs`           | 直接落盘                                 |

**落地要求**：

- 组件层与业务层**永远不要**直接调用 `window.Notification` / `input[type=file]` / `electron`，一律经 `usePlatform()` 取适配器。
- 提供 `MockPlatform` 供 Vitest 使用，避免测试里 mock 一堆浏览器 API。

### 3.4 前后端契约与校验

**问题**：DTO 若在服务端与前端各写一遍，必然漂移。

**方案**：统一用 **Zod** 定义 schema，放在 `packages/shared/src/contracts/`，前后端同时消费。

```ts
// packages/shared/src/contracts/todo.ts
import { z } from 'zod';

/** 待办优先级 */
export const TodoPriority = z.enum(['low', 'mid', 'high']);

/** 创建待办的入参 */
export const CreateTodoInput = z.object({
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional(),
  priority: TodoPriority.default('mid'),
  dueAt: z.number().int().optional(), // Unix 毫秒，与数据库约定一致
  tagIds: z.array(z.string()).default([]),
});

/** 前端可直接推导类型，无需重复声明 */
export type CreateTodoInput = z.infer<typeof CreateTodoInput>;
```

- 后端用 `fastify-type-provider-zod` 自动校验入参并将 TS 类型推导到 route handler。
- 前端复用同一份 schema 做表单校验 —— **自研 `WbForm` 直接接受 Zod schema**，把错误信息映射到 `WbFormItem` 的提示位，提示文案与触发时机全站一致。
- 响应类型同样由 schema 推导，保证 `data` 结构前后端一致。

### 3.5 配置中心（设置项存储）

设计稿的设置页有**六个分区**（外观 / 账户与安全 / AI 助手 / 通知 / 数据与备份 / 关于）。
这些配置**低频变更、键值结构、需跨端同步**，不适合为每项建表。

方案：一张通用 KV 表 + 一份带默认值的 Zod 注册表。

```ts
// packages/shared/src/contracts/settings.ts
export const SettingsSchema = z.object({
  'appearance.theme': z.enum(['light', 'dark', 'auto']).default('auto'),
  'appearance.accent': z
    .enum(['aurora', 'sunset', 'mint', 'ocean', 'rose', 'forest', 'graphite', 'indigo', 'amber'])
    .default('aurora'),
  'appearance.glassLevel': z.enum(['light', 'standard', 'rich', 'off']).default('standard'),
  'appearance.sidebarWidth': z.number().int().min(180).max(360).default(236),

  'notify.todoDue': z.boolean().default(true),
  'notify.pomodoroEnd': z.boolean().default(true),
  'notify.dailyDigest': z.boolean().default(false),

  'ai.provider': z.enum(AI_PROVIDER_KEYS).default('deepseek'), // deepseek | volcengine | bailian | qianfan | hunyuan | moonshot | zhipu | openai | custom
  'ai.model': z.string().default('deepseek-chat'),
  'ai.temperature': z.number().min(0).max(2).default(0.7),

  'backup.autoEnabled': z.boolean().default(true),
  'backup.intervalHours': z.number().int().min(1).max(168).default(24),
  'backup.keepCount': z.number().int().min(1).max(30).default(10),
});
```

- 接口：`GET /settings`（返回**合并默认值后的完整对象**）、`PATCH /settings`（局部更新）。
- **AI Key 不入此表**，只存服务端 `.env`。若将来要支持界面配置，必须先加密后入库（密钥不与密文同库），且 `GET` 只返回掩码。
- 前端 `settingsStore` 负责把 `appearance.*` 同步写入 `<html>` 的 `data-*` 属性并即时持久化；**写入逻辑只有 `apply-theme.ts` 一处**。

### 3.6 桌面端演进方案：三种运行形态（含连接远程服务）

桌面端不止一种用法。三者的差别在**数据放在哪**，而数据源始终只有一个：

| 形态                 | 数据位置                       | 服务在哪                            | 适用                 |
| -------------------- | ------------------------------ | ----------------------------------- | -------------------- |
| 浏览器 · 本机/服务器 | 浏览器所连后端的 `DATA_DIR`    | 本机或服务器                        | 已在用               |
| 桌面 · 本地服务      | `<userData>/workbench`（本机） | Electron 内置，`127.0.0.1:动态端口` | 单人单机、离线可用   |
| 桌面 · 远程服务      | 服务器的 `DATA_DIR`            | 远程域名（HTTPS）                   | **多设备同一份数据** |

**关键取舍**：三种形态**都不引入第二套数据源**（§3.1 的原则不变）。
「桌面 · 远程服务」是把**唯一数据源放到服务器**，而不是「本地库 + 云端同步」——
因此不需要同步协议，也不存在冲突合并。

#### 3.6.1 决策一：请求基址可注入

前端所有请求都过 `api/client.ts` 的**单个 axios 实例**（AI 的 SSE 是唯一例外，见 3.6.2），
所以基址只需在一处解析：

| 形态                   | 基址                                               |
| ---------------------- | -------------------------------------------------- |
| 浏览器（后端托管前端） | 空 → 保持相对路径 `/api/v1`（同源）                |
| 桌面 · 本地服务        | `http://127.0.0.1:<动态端口>`（preload 注入）      |
| 桌面 · 远程服务        | 用户配置的地址，如 `https://workbench.example.com` |

约束：**组件与业务层永不拼绝对地址**，一律经 `api`（或 `resolveApiOrigin()`）取基址。

#### 3.6.2 决策二：认证双通道 —— Web 用 Cookie，桌面端用 Bearer

**结论**：Web 端保持 httpOnly + `SameSite=Lax` Cookie（现状不变）；
桌面端改用 `Authorization: Bearer <token>`；后端 `requireAuth` 同时接受两者。

理由：

1. **跨源 Cookie 的代价远高于 Bearer**。桌面端加载本地打包资源、请求远程域名 ⇒ 跨源。
   Cookie 方案要同时满足：`SameSite=None`（且必须 `Secure`）、CORS 携带凭证
   （`Allow-Credentials` + 精确 origin）、以及 Electron 的三方 Cookie 策略 ——
   三处任一失效都表现为「登录成功但下一页又回登录页」，极难排查。
   Bearer 只需 CORS 允许 `Authorization` 头，**不需要 `Allow-Credentials`**。
2. **本项目的 SSE 已经用 `fetch` 读流实现**（`stores/ai.ts` 的注释记录了原因：
   `EventSource` 不能自定义请求头、不能带 JSON body、无法主动中断）
   ⇒ 给流式请求加 `Authorization` 头是**零成本**。
   若当初用的是 `EventSource`，这一条会直接变成硬障碍 —— 这是本次能选 Bearer 的决定性前提。
3. **桌面端有更合适的凭据保管处**：token 可存 Electron `safeStorage`（系统密钥链加密），
   而跨源 Cookie 由 Chromium 的 Cookie 存储掌控，加密与清除都不在我们手里。
4. **Web 端不因此变弱**：同源 + `SameSite=Lax` 已足够，并保留 httpOnly 对 XSS 的防护。

必须接受的代价与缓解：

- **渲染进程会持有 token**（内存中 + 由 preload 从 safeStorage 注入）。
  渲染进程若被注入脚本即可读走。缓解：桌面端**只加载本地打包资源**（不加载任何远程内容）+ 严格 CSP。
  刻意**不**采用「所有请求经主进程 IPC 代发」：那会让 SSE 流式改造复杂化，收益不抵成本。
- 登录响应需为桌面端返回 token。现状是「响应体绝不返回 token」（防 XSS 泄露），
  因此该行为**按客户端显式开启**：请求头 `X-Client: desktop` 时才返回，Web 端维持不变。
- 会话模型完全复用：仍是 `sessions` 表 + 库内只存 `sha256(token)`；
  同一个 token 既能下发为 Cookie（Web），也能返回给桌面端（Bearer）。

#### 3.6.3 决策三：CORS 按需开启

新增 `CORS_ORIGINS`（逗号分隔，**默认空 = 不启用 CORS**）。
只有「桌面 · 远程服务」需要它，且 origin 用 Electron 自定义协议（`app://`）而不是 `file://` ——
后者的 Origin 是 `null`，无法用白名单精确放行。浏览器形态同源，永远不需要 CORS。

#### 3.6.4 决策四：模式切换 = 换数据源，不是同步

本地模式与远程模式各持一份数据、互不感知。因此：

- 界面必须**常显当前连接**（设置页 + 顶栏），否则用户会以为「数据没同步过来」；
- 切换模式时给明确确认（这既不是迁移也不是合并）；
- 首次启动向导二选一：「本机使用（内置服务）」/「连接远程服务器」。

#### 3.6.5 决策五：远程模式下的能力退化

`pickFile` / `saveFile` 在本地模式能拿到真实路径，但远程模式下服务端触摸不到本机文件：

- 上传：仍走 multipart，不受影响；
- 保存文件：不能写远程路径，改为「先下载到本地再落盘」；
- 托盘、系统通知、窗口控制与数据源无关，仍然完整。

即远程模式的能力谱 ≈ 「桌面窗口外壳 + Web 适配器能力」，这是可接受的降级。

#### 3.6.6 进程模型（沿用原方案）

- **本地服务模式**：`child_process.fork`（`ELECTRON_RUN_AS_NODE`）起内置服务
  （**不跑在主进程**：`DatabaseSync` 是同步 API，大查询会卡住窗口），`port: 0` 动态分配，
  `DATA_DIR` 注入 `<userData>/workbench`。**不用 `utilityProcess`**：Windows 上它运行在受限的
  应用容器里，服务监听的**回环端口被系统网络隔离静默丢弃** —— 服务日志一切正常却谁都连不上
  （TCP 超时而非连接被拒）；普通 Node 进程没有这层隔离，两端行为一致；
- **远程服务模式**：**不起内置服务**，窗口指向内置前端资源，请求发往远程；
- 两种模式都**必须用 `http://` 或自定义协议加载，不能用 `file://`**
  （`file://` 下 Origin 为 `null`，Cookie 与部分 Web API 不可用）。
- 依赖树仍须**无原生模块**（scrypt / `node:sqlite` 的选择就是为此，详见 §6 风险），
  Electron 内置 Node `>= 22.5` 并在 CI 断言。

> 备选打包路线（不主推）：Tauri + Node sidecar —— 安装包更小，但需 Rust 工具链、打包更复杂。
> 按「纯 JS 依赖 + 解耦核心层 + platform 抽象层 + 数据目录可注入」开发，两条路线都留有余地。

#### 3.6.7 落地顺序（Phase 10 拆解）

| 步骤 | 内容                                                                 | 依赖             |
| ---- | -------------------------------------------------------------------- | ---------------- |
| 10a  | 前端基址可注入（`resolveApiOrigin()`），Web 行为不变                 | 无 —— **可先做** |
| 10b  | 后端 Bearer 双通道 + `X-Client: desktop` 返回 token + `CORS_ORIGINS` | 10a              |
| 10c  | 桌面壳 · **远程模式**（无内置服务，最简形态）                        | 10b              |
| 10d  | 桌面壳 · **本地服务模式** + 首次启动向导（二选一）                   | 10c              |

> 10a 与 10b 的价值不止于桌面端：前者让前端能连任意后端，后者让「非浏览器客户端」成为可能。
> **10a~10f 全部完成**（实现要点与实测见 §8.3）—— 桌面端至此可打包分发给他人。
> 详细约束清单见 [`docs/工程规范与交付.md`](docs/工程规范与交付.md) 第 6 节。

## 4. 功能模块规划

优先级：**P0 必做** / **P1 重要** / **P2 增强**。模块编号与设计稿屏幕对应。

### 4.0 模块总表

| 编号 | 模块                | 设计稿状态         | 优先级 | 备注                              |
| ---- | ------------------- | ------------------ | ------ | --------------------------------- |
| M0   | 基础框架            | 登录页 + 布局      | **P0** | 含自研组件库批 1 与 platform 接入 |
| M1   | 仪表盘              | 完整               | **P0** |                                   |
| M2   | 待办                | 完整               | **P0** | 最早闭环                          |
| M6   | 工具箱              | 完整（8 工具）     | **P0** | 纯前端、最快见效                  |
| M3   | 笔记                | 完整               | P1     |                                   |
| M7   | 番茄钟              | 完整               | P1     |                                   |
| M10  | 设置中心            | 完整（6 分区）     | P1     | 承载配置中心                      |
| M4   | 收藏                | 完整（导航已列入） | P1     |                                   |
| M5   | 文件管理            | 完整（导航已列入） | P1     |                                   |
| M8   | 数据看板            | 完整（导航已列入） | P1     | 自动统计                          |
| M9   | AI 助手             | 完整（2.0）        | P2     | 实现成本最高                      |
| M11  | 通知中心            | 完整（导航已列入） | P2     |                                   |
| M12  | 全局搜索 / 命令面板 | 顶栏 ⌘K            | P2     |                                   |

### M0 基础框架（P0）

- 单用户登录：密码（scrypt 哈希）+ httpOnly session cookie + 路由守卫。
- 整体布局：左侧导航 + 顶栏 + 内容区；响应式骨架。
- **设计系统与组件库落地**：① 建立 **L1/L2/L3 token 体系**（§2.5）；② 实现**批 1 基础组件**；③ 建立**响应式栅格工具类与 `useBreakpoint()`**（§2.6）；④ 建好 `/dev/ui` 组件预览页。
  这是所有后续模块的前置依赖，**必须先做，且不可后补**（后补等于全部页面返工）。
- **主题系统**：亮暗（含跟随系统）+ 9 套配色 + 4 档玻璃浓度，运行时切换并持久化；首屏防闪烁内联脚本。
- 全局状态（Pinia）：用户、主题、布局。
- **平台适配层接入**：`packages/platform` 接口定义 + `WebAdapter` 实现 + `MockPlatform`。
- **工程约束**：ESLint 依赖方向规则、token 纪律规则（禁止裸色值）、日志与错误处理骨架。
- 数据模型：`users`、`sessions`、`settings`。

### M1 仪表盘（P0）

- 欢迎 Hero：问候语（按时段变化）+ 今日待办/临近截止数量 + 快捷操作。
- 时钟 + 月历：实时时钟、翻月、今日高亮、有日程的日期打点。
- 今日待办卡片：Top 4 条 + 完成进度；最近笔记 3 条 + 置顶标记；收藏精选 4 条。
- 本周专注卡片：7 日柱状图 + 总时长 + 环比。
- 快捷入口：8 宫格（写笔记 / 收藏夹 / 文件 / 数据看板 / 问 AI / 工具箱 / 番茄钟 / …）。
- 数据模型：`dashboard_widgets`（先建表以承接后期拖拽排序）。
- API：`GET /dashboard/summary`（一次请求聚合全部卡片数据，避免瀑布式请求）。

### M2 待办（P0，最早闭环）

- 任务字段：标题、描述、优先级（高/中/低）、标签、截止时间、状态（未开始/进行中/已完成）、子任务、完成时间。
- 视图：列表（初期）→ 看板（后期按状态分列）。
- 筛选：全部 / 今天 / 重要 / 进行中 / 已完成；按优先级、标签、到期排序；关键词搜索。
- 侧栏统计：今日进度环形图、状态计数、标签云（带计数）。
- 逾期与临近截止的视觉标记（逾期红、今天橙）。
- 数据模型：`todos`、`tags`、`todo_tags`。
- API：`/todos` CRUD + `/todos/:id/toggle` + `/todos/reorder` + `/todos/stats`。
- 关联：仪表盘「今日待办」、M11 到期提醒、M7 番茄钟的「关联任务」、M8 看板的完成率指标。

### M3 笔记（P1）

- Markdown 双栏编辑：CodeMirror 6（左）+ markdown-it 渲染（右），滚动同步。
- 目录树（`note_folders` 层级）+ 标签；自动保存（防抖 800ms，必要时同时提供手动保存）。
- 阅读视图（设计稿形态）：标签行 + 标题 + 正文，支持 GFM 表格 / 代码高亮 / 引用。
- 全文搜索（走统一 FTS5 索引）。
- 导入 / 导出 `.md`（导出走 `platform.saveFile`）。
- 数据模型：`notes`、`note_folders`、`tags`、`note_tags`、`note_file_refs`。
- API：`/notes` CRUD + `/notes/:id/pin` + `/notes/import` + `/notes/:id/export`。
- **图片上传**必须接后端 `/api/v1/files` 并返回可访问 URL，**不要用 base64 内嵌**（会迅速撑爆数据库）；需支持拖拽与粘贴上传。

### M4 收藏（P1）

- URL 收藏：标题、链接、描述摘要、分类、标签、favicon、星标。
- 后端抓取元数据（`<title>` / `og:description` / favicon），存库避免前端跨域；需设超时与失败降级（允许手动填写）。
- 卡片网格视图 + 分类筛选 + 搜索。
- 数据模型：`bookmarks`、`bookmark_categories`、`bookmark_tags`。
- API：`/bookmarks` CRUD + `/:id/fetch-meta` + `/:id/star`。

### M5 文件管理（P1）

- 上传（多文件、拖拽、进度）、重命名、删除（软删除 + 回收站）、下载。
- 预览：图片、PDF、纯文本；其余类型走系统下载。
- 分类与星标、快捷文件夹、存储概览（按类型占比条）。
- 数据模型：`files`、`file_folders`。
- API：`/files`（multipart 上传）+ `/files/:id/raw`（带鉴权的静态读取，含路径穿越校验）。

### M6 工具箱（P0，纯前端零后端）

设计稿给出 8 个工具，后续按规划补齐到 **17 个**，支持分类筛选与搜索。**这是最快见效、最适合验证设计系统与自研组件的模块**。

| 工具       | 功能要点                                    |
| ---------- | ------------------------------------------- |
| JSON       | 格式化 / 压缩 / 校验，带错误定位            |
| 正则       | 正则测试 + 匹配高亮 + 替换预览              |
| Base64     | 编解码，支持 URL Safe，正确处理中文与二进制 |
| 时间戳     | 时间戳 ↔ 日期互转，多时区，常用格式一键复制 |
| UUID       | 批量生成（v4/v7）、去连字符、大小写切换     |
| 字数       | 中英文字数 / 行数 / 段落统计                |
| 颜色       | HEX / RGB / HSL 互转 + 色板生成             |
| 单位       | 长度 / 重量 / 温度换算                      |
| PDF 整理   | 合并多个 PDF · 提取 / 删除指定页            |
| 图片转 PDF | 多图合成 · 跟随图片尺寸 / A4 居中           |
| PDF 转图片 | 逐页导出 PNG / JPG · 页码与 DPI 可选        |
| 图片压缩   | 质量 / 最大边长可调 · 批量 zip 下载         |

- **架构要点**：工具采用**注册制**，每个工具是独立目录（`tools/<id>/index.ts` 导出 `{ id, name, category, keywords, component, icon }`），工具箱页面扫描注册表渲染卡片。**新增工具 = 新增一个目录，主逻辑零改动。**
- **实现优先纯函数**：所有转换逻辑写在 `packages/core/src/tools/`，纯 TS、可单测，UI 只负责展示（这是 `core` 包「零框架依赖」的最佳样板）。
- **第二批（已实现）**：Cron 表达式解析、二维码生成、文本 Diff 对比、Markdown 导出图片、HTTP 状态码速查。
  其中 **HTTP 状态码表（含排查提示）与 Cron 解析/下次执行推算仍在 core**（零依赖纯函数，core 新增 20 项测试）；
  二维码（`uqr`）、文本 Diff（`diff`）、Cron 中文描述（`cronstrue`，按需引入单个 locale）、Markdown 转图（`html-to-image`）
  是第三方库，**只装在 web**——core 的零依赖约束不为它们破例。
- **第三批（已实现）**：PDF 整理、图片转 PDF、PDF 转图片。
  PDF 的**决策逻辑**（页范围解析 `1-3,5`、删页补集、每 N 页分组、输出命名、页面几何与 14400pt 上限、DPI→渲染倍率）在 core（新增 26 项测试）；
  PDF 读写用 `@cantoo/pdf-lib`（`pdf-lib` 的活跃社区 fork，API 兼容），**只装 web 且组件内动态 `import()`**——
  库约 100KB gzip，首屏与工具箱页面都不加载它，用户第一次真正用到（选中文件 / 点生成）时才下载对应 chunk。
  文件类型校验复用 core 的 `sniffKind`（以文件头为准，不信任扩展名）；JPEG 直嵌 `embedJpg`（失败落 canvas 重编码 PNG 兜底），
  PNG / WebP / GIF 统一经 canvas 转 PNG 后嵌入。
  **PDF 转图片**的渲染用 `pdfjs-dist`（Mozilla pdf.js，纯 JS，worker 随 Vite 切成独立 asset）：
  页面渲染走 `render({ canvas, viewport })`（6.x 推荐，默认白底，规避 JPG 无 alpha 变黑）；
  `getDocument({ data })` 会把 buffer transfer 给 worker（detach），故每次导出都从 File 重新读字节；
  逐页串行渲染（300 DPI 的 A4 单页 canvas 即 30MB+，并发会打爆内存）；
  多页输出打包 zip（`jszip`）——逐页触发十几次浏览器下载会撞「多文件下载」权限询问。
- **第四批（已实现）**：图片压缩。
  **零新依赖**：浏览器原生 `canvas.toBlob(mime, quality)` 就是各格式编码器的官方入口，
  不为极限压缩率拖 imagemin 系的 wasm。
  决策逻辑在 core（`tools/image.ts`，新增 10 项测试）：等比缩放 `fitIntoLimit`（**只缩不放**——
  放大小图只会更大更糊）、压缩收益 `savedPercent`（可为负，截断了调用方就看不到真实负收益）、
  输出命名 `buildCompressedImageName`（`photo-min.webp`）、「跟随原格式」决策 `autoOutputMime`
  （canvas 编不了 GIF，回退 JPEG 取首帧）。
  组件侧：选择时只读 256KB 文件头（`sniffKind` 验真 + `imageSize` 解析尺寸，不解码像素），
  解码（`createImageBitmap` + `imageOrientation: 'from-image'` 防 EXIF 躺倒）推迟到点压缩才发生，
  逐张串行并即时 `close()`；`toBlob` 对不支持的 mime 会静默回退 PNG，靠 `blob.type` 识别假成功；
  压缩后更大时保留原文件并标注「原样保留」；多张打包 zip（重名加序号）。
- 数据模型：无需持久化（可选记录「最近使用」到 `settings`）。

### M7 番茄钟（P1）

- 计时环（SVG 渐变进度）、阶段标签、轮次圆点、关联任务选择。
- 阶段流转：专注 25/45/60 分 → 短休息 → 每 4 个番茄长休息；支持自动开始下一轮。
- **全局状态**：倒计时不随屏幕切换重置；顶栏常驻胶囊（呼吸圆点 + 剩余时间），点击返回番茄钟屏。
- 完成提示音 + 系统通知（经 `platform.notify`）。
- 今日统计（完成番茄数 / 专注时长 / 完成率）、今日记录、连续专注天数。
- 与待办联动：专注会话可关联 `todo_id`；结束后可选自动标记任务完成。
- **跨平台行为差异**：Web 端**标签页关闭即中止计时**（浏览器限制，不可承诺后台运行），需用 `visibilitychange` + 时间戳基准做**补偿计算**；桌面端通过托盘常驻实现真正后台运行（`platform.window.minimizeToTray`）。
- **计时实现要点**：不要用 `setInterval` 累加，而是记录 `startedAt` 与 `duration`，每次 tick 用 `Date.now()` **反算**剩余时间 —— 这样即使定时器被节流也不会累积误差。页面刷新后从 `settings.pomodoro.runningSession` 恢复。
- 数据模型：`pomodoro_sessions`。
- API：`/pomodoro/sessions` 读写 + `/pomodoro/stats`。

### M8 数据看板（P1，自动统计）

- 顶部统计卡：专注时长、完成待办、新增笔记、连续专注天数（含环比）。
- 每日专注时长柱状图（最近 7 天，支持周/月/年切换）。
- 待办完成率环形图（含准时完成 / 已逾期 / 进行中明细）。
- 时间分布（按标签分类的横向条）。
- 专注热力图（最近 14 周，5 级色阶随强调色联动）。
- 导出 CSV。
- **数据来源**：`pomodoro_sessions`、`todos`、`notes` 的聚合，零录入。
- API：`/stats/overview`、`/stats/focus-daily`、`/stats/todo-completion`、`/stats/time-distribution`、`/stats/focus-heatmap`、`/stats/export.csv`。

> 聚合算法放在 `packages/core/src/stats/`（纯函数，输入原始记录数组，输出图表数据），可单测、可复用于桌面端。

#### 关于「自定义图表工具」的最终决定（2026-09 确认）

v0.1 的 M5 规划过「自定义图表工具」（数据集管理 + CSV 导入 + 可编辑表格 + 图表配置器），它与设计稿的「效率回顾」是**同名不同物**。经确认：**v1 不做自定义图表**。

理由：工作量 3~5 周（约占项目 1/4），且与「移除 ECharts、图表全自绘」的决策叠加后，通用图表引擎需要自写坐标轴、刻度取整、标签避让、tooltip 定位，成本再翻倍；而手动录入的留存率取决于录入成本，多列表格形态大概率会在两周内被弃用。

**扩展点策略：几乎不需要刻意预留**

后续若要补上，绝大多数改动都是**零成本的纯增量**：

| 扩展项                                     | 为何零成本                                                  |
| ------------------------------------------ | ----------------------------------------------------------- |
| 新增数据表（`datasets` / `chart_data` 等） | SQLite 加表是纯增量操作，不影响现有表，也无需迁移现有数据   |
| 新增路由与导航项                           | 路由天然可加；侧栏拆成「效率回顾」+「我的看板」即可         |
| 新增 API 端点                              | 与现有 `/stats/*` 并列，互不干扰                            |
| 聚合逻辑                                   | 放进已有的 `packages/core/src/stats/`，与现有聚合纯函数并列 |

**唯一需要现在做对的一处"预留"**：图表组件的 props 采用**通用数据形状**（`{ label, value }[]`、`{ date, level }[]`），而不是绑定业务语义。详见 [`docs/设计系统与组件库.md`](docs/设计系统与组件库.md) §4.3。

> **反面提醒**：不要为了「预留」而创建空的 `datasets` / `charts` 表，或提前写一套通用图表抽象层。
> 未使用的表与过度抽象是净负债。

### M9 AI 助手（P2）

- 左栏：会话历史（今天/昨天/更早分组 + 搜索 + 新建对话）；右栏：对话面板（独立底色、隐藏滚动条）。
- SSE 流式输出，支持中断生成、重新生成、清空、导出对话。
- 快捷指令 chips：总结本周待办 / 根据笔记生成周报 / 搜索笔记 / 创建待办。
- **工具调用（function calling）**：让 AI 能真正操作本地数据，工具清单与写操作二次确认机制见 [`docs/API接口清单.md`](docs/API接口清单.md) 第 5 节。
- 后端代理 LLM API（DeepSeek / 火山引擎 / 阿里云百炼 / 百度千帆 / 腾讯混元 / Kimi / 智谱 GLM / OpenAI 兼容 / 自定义），**Key 只放服务端 `.env`**，前端永不暴露明文。
- 消息渲染复用自研 `WbMarkdown`（只读，含代码高亮），**不要为 AI 消息再引一套渲染器**。
- 后期增强：基于自己笔记的 RAG 检索问答（**需单独评估**：向量检索若采用 `sqlite-vec`，属原生扩展 `.dylib/.so`，与「无原生依赖」原则冲突并影响 Electron 打包；个人规模可用 embedding BLOB + JS 内暴力余弦相似度替代，见 [`docs/数据库设计.md`](docs/数据库设计.md) §8.3）。**【已落地，2026-09】**：`entity_embeddings` 表 + JS 暴力余弦 + RRF 混合检索，`search_notes` 工具已升级为「关键词 + 语义」混合；另落地 `ai_memories`（AI 记忆，全量注入系统提示词，模型经 save/delete_memory 维护）。
- 数据模型：`chat_sessions`、`chat_messages`、`tool_invocations`。
- API：`/ai/sessions` CRUD + `/ai/chat`（SSE）+ `/ai/tools/invocations/:id/confirm`。

### M10 设置中心（P1）

六个分区（与设计稿一致），落地时对应配置中心的读写（§3.5）：

| 分区       | 内容                                                                   | 依赖                   |
| ---------- | ---------------------------------------------------------------------- | ---------------------- |
| 外观       | 主题（浅色/深色/跟随系统）、9 套强调色、玻璃浓度（含 `off`）、侧栏宽度 | §2.5 设计系统          |
| 账户与安全 | 修改密码、自动锁定、登录有效期、退出登录                               | M0                     |
| AI 助手    | 服务商 / 模型 / 温度；Key 状态（只读掩码）；流式开关                   | M9                     |
| 通知       | 待办到期提醒、提前量、逾期催办、番茄钟结束提醒、提示音；通知权限申请   | §3.3 `platform.notify` |
| 数据与备份 | 立即备份、定时备份、保留份数、导出 JSON、恢复（危险区 + 二次确认）     | §2.3                   |
| 关于       | 版本号、数据量统计、检查更新、文档链接                                 | —                      |

- 支持 `?panel=data` 直达分区。
- **玻璃浓度控件放在这里**（不在顶栏）。
- API：`GET/PATCH /settings`、`/system/backup`、`/system/backup/list`、`/system/restore`、`/system/export`、`/system/info`。

> **登录页「忘记密码？」需调整**：单用户模式且未绑定邮箱，不存在找回途径。
> 处理方式：改为「重置密码」文案 + 本地重置指引（`pnpm reset-password`），避免出现死链接。

### M11 通知中心（P2）

- 设计稿第 11 屏（`?screen=notifications`），从顶栏铃铛进入。
- 列表：类型 / 未读筛选、点击单条标为已读、全部已读、清空；右侧为未读概览与通知偏好卡片。
- 顶栏红点：未读数轮询（`GET /notifications/unread-count`）。
- 通知来源：待办到期（定时任务扫描）、番茄钟结束、备份完成/失败、系统提示。
- **送达通道**：站内（数据库）+ 系统通知（经 `platform.notify`）。
- 数据模型：`notifications`（type、title、body、isRead、relatedType、relatedId、createdAt）。
- API：`GET /notifications`、`GET /notifications/unread-count`、`PATCH /:id/read`、`POST /read-all`、`DELETE /:id`。

### M12 全局搜索 / 命令面板（P2）

- 顶栏搜索框已有 `⌘K` 提示，需实现为**命令面板**（`Cmd/Ctrl + K` 唤起）。
- 能力分两类：
  - **跳转类**：切换屏幕、打开设置分区、执行动作（新建待办 / 新建笔记 / 开始番茄钟）；
  - **检索类**：跨实体搜索（笔记 / 待办 / 收藏 / 文件），按类型分组展示结果。
- 实现：**注册制**（各模块向全局注册自己的可搜索项与命令）+ 后端 `/search?q=&types=` 聚合接口。
- 复用：搜索能力与 M3 笔记搜索共用同一套 FTS5 索引。

### 横切能力清单

| 能力     | 说明                                                              | 落点                                                                   |
| -------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 三态视觉 | 主题（light/dark/auto）× 配色（9 套）× 玻璃浓度（4 档）           | M0，`data-theme` / `data-accent` / `data-glass` / `data-bp` 四属性驱动 |
| 玻璃降级 | `off` 档彻底移除 `backdrop-filter`；XS/SM 档默认降到 `light`      | M0                                                                     |
| 自动锁定 | 无操作 N 分钟后遮罩锁定，需重新输入密码解锁                       | M10                                                                    |
| 数据导出 | 分模块导出（md / csv / json）与整库 zip 备份                      | M10                                                                    |
| 键盘可达 | 全站 `:focus-visible` 焦点环、`WbModal`/`WbDrawer` 焦点陷阱与归还 | M0（组件 DoD）                                                         |

## 5. 迭代路线

> 相比 v0.2，Phase 0 由 1.5 周上调为 **3~4 周**：自研组件库批 1（约 23 个基础组件 + 反馈四件套）、三层 token、断点同源、`/dev/ui` 预览页、platform 抽象层都要在这一阶段完成。
> **这个交换是前重后轻的**：Phase 0 明显更长，但后面每一屏的还原成本显著下降，且 Phase 9 不再需要重做移动端布局。

| 阶段         | 内容                                                                                                                                                                                                                                                                                   | 预估     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **Phase 0**  | monorepo 初始化、工程规范（含依赖方向与 token 纪律 ESLint 规则）、**设计系统（L1/L2/L3 token + 9 套配色 + 4 档玻璃浓度 + 断点同源）**、**自研组件库批 1 + `/dev/ui` 预览页**、`packages/platform` 接口 + Web 实现、登录 + 布局骨架、响应式栅格与 `useBreakpoint()`、数据层可替换性验证 | 3~4 周   |
| **Phase 1**  | 待办模块完整闭环（最快见效，验证 Zod 契约与批 2 组件）                                                                                                                                                                                                                                 | 1.5 周   |
| **Phase 2**  | 工具箱 8 个工具（纯函数 + 注册制，验证 `core` 包与批 3 组件）                                                                                                                                                                                                                          | 4~5 天   |
| **Phase 3**  | 笔记模块（CodeMirror 6 接入与定制 + 目录树 + 全文搜索 + 导入导出）                                                                                                                                                                                                                     | 2 周     |
| **Phase 4**  | 番茄钟（全局状态 + 顶栏胶囊 + 系统通知 + 关联待办 + 记录与统计）                                                                                                                                                                                                                       | 4~5 天   |
| **Phase 5**  | 设置中心 + 配置中心 + 备份恢复（把散落的偏好收敛进来）                                                                                                                                                                                                                                 | 1 周     |
| **Phase 6**  | 收藏 + 文件管理                                                                                                                                                                                                                                                                        | 1.5 周   |
| **Phase 7**  | 数据看板（统计聚合 + 4 张图 + 导出 CSV）                                                                                                                                                                                                                                               | 1 周     |
| **Phase 8**  | AI 助手（会话管理 + SSE 流式 + 工具调用 + 二次确认）                                                                                                                                                                                                                                   | 1.5 周   |
| **Phase 9**  | **通知中心 + 全局搜索 / 命令面板** + **五档响应式全端联调与打磨** + 性能打磨                                                                                                                                                                                                           | 1.5 周   |
| **Phase 10** | 桌面端（拆解见 §3.6.7）：10a 前端基址可注入 → 10b 后端 Bearer 双通道与 `CORS_ORIGINS` → 10c 桌面壳 · 远程模式 → 10d 桌面壳 · 本地服务 + 首次启动向导 + 安装包                                                                                                                          | 1.5~2 周 |

> 合计约 **15~17 周**（业余时间相应拉长）。建议 Phase 0~1 先跑通验证手感，再决定后续顺序。

**排序理由**：

1. **设计系统与基础组件必须最先做**：所有模块都依赖它，且**最不可后补**。
2. **组件按批次随模块生长，而不是一次做完 40 个**：批 1 服务骨架，批 2 服务待办，批 3 服务工具箱……每批都在真实页面里验证过，能及时暴露「这个 API 设计得不顺手」。
3. **待办放 Phase 1**：最快形成「前后端 + 契约 + 组件」的完整闭环。
4. **工具箱提到 Phase 2**：纯函数、无后端依赖、价值即时，是验证业务层封装与 `core` 包的最佳试金石。
5. **设置中心提到 Phase 5**：配置中心是外观、通知、备份的公共依赖，此前各处只能用 localStorage 临时顶替，及早收敛可避免返工。
6. **收藏 / 文件 / 看板后移**：依赖更少、可独立推进，先做已完整设计且被其他模块依赖的。
7. **响应式贯穿始终、Phase 9 收口**：组件在编写时就把五档当验收条件（能力下沉），Phase 9 做全端联调与五档实测。
8. **桌面端保持末尾**：但 platform 接口与仓储对冲都在 Phase 0 落地，避免后期大改。

## 6. 风险与注意点

1. **数据层 RC 依赖（最高优先级）**
   `drizzle-orm/node-sqlite` 目前为 RC。缓解：仓储层强隔离 + Phase 0 验证 + 预置两级降级方案（见 §2.2）。

2. **原生依赖（术语澄清，容易误解）**
   这条约束与「业务代码用 TS 还是 JS」**完全无关**（TS 编译后就是 JS）。它指的是**第三方依赖里不要出现原生模块或平台二进制**：
   - **原生模块**（native addon）：用 C/C++ 写的 `.node` 二进制，如 `bcrypt`、`argon2`、`better-sqlite3`、`sharp`。Electron 的 Node ABI 与系统 Node 不同、各 Electron 版本之间也不同，因此**必须针对目标 ABI 重新编译**（`electron-rebuild`），既需要本机装编译工具链，跨平台打包时还要在每个目标平台各编一遍。
   - **规避手段**：优先选纯 JS 实现或 Node 内置能力（`crypto.scrypt` 替代 bcrypt，`node:sqlite` 替代 better-sqlite3）。

3. **Electron 下的加载协议与认证**
   必须用 `http://127.0.0.1:端口`（本地服务模式）或自定义协议 `app://`（远程模式）加载前端，
   **不能用 `file://`** —— 它的 Origin 是 `null`：Cookie 与部分 Web API 不可用，也无法用 CORS 白名单精确放行。
   认证按形态分流（浏览器 Cookie / 桌面端 Bearer，见 §3.6.2）；
   端口要动态分配并由 preload 注入前端请求基址（见 §3.6.1）。

4. **自研组件库的隐性成本（本次方案转向的主要风险）**
   无障碍、键盘交互、焦点管理、滚动锁、边界态、表单校验一致性**全部要自己保证**，而且这些缺口**在视觉上完全看不出来**（一个不能键盘操作的按钮，看起来和正常的没有区别）。
   - 对策：把「四件自己兜住的事」（a11y / 触控目标 ≥44px / 边界态 / 滚动与层级）写成**组件完成的定义（DoD）**，每个组件在 `/dev/ui` 预览页必须能看到键盘焦点态、禁用态、加载态、空态。
   - 这是**一次性投入**：组件做对了，后面 11 个屏幕都受益；做错了，后面每个页面都会各自打补丁。

5. **token 纪律是还原度的头号杀手**
   只要有人图省事写了 `#fff`、`14px`、`22px`、`768px`，就会出现「某个配色下这块不跟着变」这类只有肉眼在特定配色下才能发现的问题。
   - 对策：① ESLint 规则禁止在 `apps/web` 与 `packages/ui` 的样式里出现裸色值，白名单只在 `theme-var.less`；② 把 `/dev/ui` 的「9 套配色 × 亮暗」矩阵作为**每批组件的验收项**。

6. **样式体积与按需加载**
   自研组件库容易一路加样式，最后 `styles/index.less` 全量引入导致首屏 CSS 膨胀。
   - 对策：token / mixin / reset 放全局入口（体积小、必须全局）；**组件样式随组件文件走**，业务侧只引入口文件；每次 Phase 结束跑一次构建看 CSS 体积曲线。

7. **背景层与负层级装饰层的陷阱（通用，必读）**
   任何 `z-index` 为负的装饰元素，只要祖先中有 `body` 级别的背景，就会被整层盖住，而且**不报错、DOM 正常、尺寸正常**，只能靠像素比对发现。
   `html` 的背景**不会**盖住（它以画布层绘制在负层级之下）—— 这个区别很关键，容易记反。详见 [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md) §1。

8. **FOUC（首屏主题闪烁）**
   主题偏好必须在 HTML 内联脚本中同步读取并写入 `<html>`，早于任何样式与组件渲染。
   **`data-accent` / `data-glass` 同样要前置**，否则会先出现默认配色再跳变。

9. **响应式的中间态（平板）与结构性差异**
   出问题的往往**不是手机，而是平板** —— 768~~1279px 既不能套手机样式（浪费空间），也不能直接套桌面样式（触控目标不够大、12 栅格太挤）；小屏 360~~375px 的 4 列宫格与分段控件同样会破版。
   - 对策：五档全部落地，**不允许只做「桌面 + 手机」两档**；形态差异尽量**下沉到组件**，页面侧保持干净。

10. **`backdrop-filter` 性能**
    在低端机、无 GPU 加速环境（部分 Linux、远程桌面、Electron 禁用 GPU 时）会明显掉帧。必须提供 `data-glass="off"` 的纯色降级并在设置页可切换。
    - 本项目最浓的一档是 `rich = 36px`，更耗性能，因此降级开关**不是可选项而是必需项**；移动端应默认使用 `light`。
    - `off` 档必须**彻底移除** `backdrop-filter`（只把 blur 设为 0 仍会创建合成层、照样掉帧）。
    - 同屏玻璃层数量 ≤ 12；滚动容器内避免嵌套玻璃（列表项用半透明纯色背景）。

11. **AI Key 安全**
    只存服务端 `.env`，前端永不暴露；代理层做限额（单日 token 上限 + 请求频次）。
    若后续要在设置页配置 key，**必须加密后入库**（`crypto` 派生密钥 + AES-GCM），且密钥不与密文同库；`GET` 接口只返回掩码。

12. **番茄钟跨页存活**
    Web 端关闭标签页即中止，**不可承诺后台运行**；桌面端通过托盘常驻实现。计时必须用时间戳反算而非累加。

13. **数据备份**
    SQLite 单文件 + uploads 目录，定期一键打包；**WAL 模式下必须用 `VACUUM INTO`，不能直接复制 `.db`**（见 §2.3）。备份包要做完整性校验（表行数 + 校验和）。

14. **自研组件「只有作者会用」的风险**
    自研库最容易变成「作者记得所有 props，别人（包括几个月后的自己）只能翻源码」。
    - 对策：每个组件目录内的 `types.ts` 自带 JSDoc；`/dev/ui` 预览页**同时就是文档**；`packages/ui/README.md` 维护组件索引表。

15. **单用户假设**
    SQLite 无并发压力；若将来多用户，需换数据库 + 完整鉴权，工作量显著上升，前期不做。

16. **搜索规模**
    v0.3 直接上 FTS5 统一索引（跨四类实体），避免后期迁移；中文采用应用层逐字切分方案。

## 7. 下一步

**已完成**

- [x] 确认技术选型与模块范围（v0.2）
- [x] 输出数据库 Schema 设计 → [`docs/数据库设计.md`](docs/数据库设计.md)
- [x] 输出 API 接口清单 → [`docs/API接口清单.md`](docs/API接口清单.md)
- [x] 输出设计系统与组件库方案 → [`docs/设计系统与组件库.md`](docs/设计系统与组件库.md)
- [x] 输出工程规范与交付约束 → [`docs/工程规范与交付.md`](docs/工程规范与交付.md)
- [x] 对齐 11 屏设计稿与 `mobile.html`，补入 M11 通知中心 / M12 命令面板（v0.3）
- [x] 输出响应式适配方案 → [`docs/响应式适配方案.md`](docs/响应式适配方案.md)
- [x] 输出落地陷阱与验收清单 → [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md)

**Phase 0 开工顺序**

1. 初始化 monorepo（pnpm workspace + TS 基底 + ESLint 依赖方向与 token 纪律规则）。
2. 把 `design/css/style.css` 的 Token 段抽成 `packages/ui/styles/theme-var.less`，作为设计与实现的**唯一事实源**。
3. 实现三层 token + `apply-theme.ts` + 首屏防闪烁内联脚本；在 `/dev/ui` 上先用原生 HTML 验证「9 套配色 × 亮暗 × 4 档玻璃」的矩阵。
4. 按批次实现基础组件，每批用 `/dev/ui` 矩阵验收。
5. 登录闭环 + 布局骨架 + 响应式栅格 + `useBreakpoint()`。
6. **逐条走完** [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md) 的「设计稿落地检查单」。
7. 数据层可替换性验证（半天时间盒，见 §2.2）。

**可选**

- [ ] `packages/ui/README.md`：自研组件索引表（组件名 / 用途 / 批次 / 状态），伴随组件开发同步更新。
      —— 组件持续增加（本轮又新增 `WbContextMenu` / `WbMenuList` / `WbSelect` / `WbTextarea` / `WbDatePicker` 5 个），索引表仍未建。
- [ ] `design/_pomotest.html`：番茄钟已正式实现，该文件已无用，可移除。

## 8. Phase 0 进展记录（2026-09 · 第一批）

### 8.1 已完成

| 项                                 | 内容                                                                                                                                                                                                                                                                | 验证方式                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| monorepo                           | pnpm workspace + 7 个包（apps/web·server、packages/shared·core·ui·platform）                                                                                                                                                                                        | `pnpm -r typecheck` 全绿                                              |
| 工程规范                           | ESLint 10 flat config（含依赖方向禁令）、Stylelint（token 纪律）、Prettier、lint-staged                                                                                                                                                                             | `pnpm lint` 零 error                                                  |
| 三层 token                         | L1 `tokens.less` / L2 `theme-var.less`（亮暗 × 9 配色 × 4 档浓度）/ L3 组件级                                                                                                                                                                                       | 浏览器实测编译产物正确                                                |
| 设计系统运行时                     | `apply-theme`（唯一操作 `documentElement` 处）、`useTheme`、`useBreakpoint`、`useScrollLock`、`useClickOutside`、`useFocusTrap`                                                                                                                                     | 类型检查 + `/dev/ui` 实测                                             |
| 批 1 组件（12 个）                 | WbIcon / WbButton / WbIconButton / WbCard / WbInput / WbSwitch / WbSegmented / WbTag / WbBadge / WbAvatar / WbDivider / WbKbd（+ 34 个自绘图标）                                                                                                                    | `/dev/ui` 状态矩阵                                                    |
| 首屏防闪烁                         | `index.html` 内联脚本前置写入 `data-theme` / `data-accent` / `data-glass` / `data-bp`                                                                                                                                                                               | 代码审查 + 刷新实测                                                   |
| 后端骨架                           | Fastify 5 + Zod + `node:sqlite` + 自研迁移 runner + 统一响应封套 + 错误处理                                                                                                                                                                                         | `curl /api/v1/system/health`                                          |
| 数据库                             | 自动建库、`WAL` / `foreign_keys=ON` / `busy_timeout` / `synchronous` 生效，`0001_init` 已应用（users / sessions / settings）                                                                                                                                        | 直连数据库核对 PRAGMA 与表结构                                        |
| `packages/core`                    | 时间与本地日工具、到期判定、中文分词、进度统计；**27 项单测全通过**                                                                                                                                                                                                 | `pnpm --filter @workbench/core test`                                  |
| `packages/platform`                | 适配器接口 + Web 实现 + MockPlatform                                                                                                                                                                                                                                | 类型检查                                                              |
| **认证闭环**                       | scrypt 哈希（参数入库）+ httpOnly 会话 Cookie（库内只存 sha256）+ 鉴权守卫 + 登录失败指数退避；`/auth/login\|logout\|me\|unlock\|password`                                                                                                                          | 端到端 curl：未登录 401、错密码、缺参数、登录、带会话访问、登出后失效 |
| **配置中心**                       | `settings` KV + 逐项 Zod 校验；`GET` 返回**合并默认值后的完整对象**；前端登录后同步并防抖回写                                                                                                                                                                       | 端到端 curl：读写、未知键、非法值（含字段级错误）                     |
| **数据层**                         | Drizzle `1.0.0-rc.4` 接入真实读写；`user` / `session` / `settings` 三个仓储（业务层不感知 ORM）                                                                                                                                                                     | `verify-data-layer` 全部断言通过                                      |
| **运维脚本**                       | `init-user`（隐藏回显、两次确认）/ `reset-password`（重置后销毁全部会话）                                                                                                                                                                                           | 实际执行创建账户并登录成功                                            |
| **批 1 组件（22 个）**             | 容器 / 控件 / 展示 / 导航 / 浮层 五类：`WbModal`·`WbDrawer`·`WbPopover`·`WbDropdown`·`WbTooltip`·`WbNav`·`WbCheckbox`·`WbSkeleton`·`WbEmpty`·`WbLoading` 等                                                                                                         | `/dev/ui` 状态矩阵 + typecheck + lint                                 |
| **命令式反馈**                     | `toast` / `message` / `notification` / `confirmDialog` + `WbFeedbackHost`；模块级队列，可在 store / 路由守卫 / axios 拦截器里直接调用                                                                                                                               | `/dev/ui` 逐个触发验证                                                |
| **浮动定位底座**                   | `useFloatingPosition`：溢出翻转 + 视口夹紧 + 滚动跟随；`useClickOutside` 支持多元素                                                                                                                                                                                 | Tooltip / Popover / Dropdown 共用                                     |
| **布局接入**                       | 侧栏改用 `WbNav`；未实现的模块**禁用并标「规划中」**（而不是可点但跳进白屏）                                                                                                                                                                                        | 手动验证                                                              |
| **自动锁定**                       | `useAutoLock`（活动监听 + 闲置计时 + 解锁/登出）+ `LockOverlay`（焦点陷阱、无 Esc 绕过、忘记密码逃生口）                                                                                                                                                            | 手动验收：临时调 1 分钟阈值闲置观察                                   |
| **错误码补强**                     | 新增 `INVALID_PASSWORD(1006)`：锁屏需区分「密码不对」与「会话失效」，靠 message 匹配文案是文档自己禁止的做法                                                                                                                                                        | `shared/constants/errors.ts`                                          |
| **audit-native**                   | 扫描 486 包，识别 `.node`/gypfile/binary/node-gyp 系脚本；白名单豁免 3 个**开发期**工具链二进制（rolldown / lightningcss / fsevents）                                                                                                                               | `pnpm audit-native` exit 0                                            |
| **git 初始化**                     | `main` 分支 + `simple-git-hooks` pre-commit（lint-staged）已生效                                                                                                                                                                                                    | 首次提交完成                                                          |
| **组件单测**                       | ui 包引入 `@vue/test-utils` + `jsdom`：反馈四件套（Promise/同键覆盖/上限丢弃）+ WbCheckbox + WbNav + WbPopover 键盘可达                                                                                                                                             | `pnpm -r test` 52/52                                                  |
| **数据层（待办）**                 | `tags` / `todos` / `todo_tags` 三表 + 部分索引；建立 drizzle 基线快照，runner 支持两种目录布局                                                                                                                                                                      | 迁移实测通过，`_baseline` 正确跳过                                    |
| **后端（待办）**                   | tag / todo 的 repo-service-route 三层；筛选、搜索、标签、乐观锁、级联软删、统计                                                                                                                                                                                     | 31 项接口验收全通过                                                   |
| **前端（待办）**                   | `stores/todos.ts` + 待办视图（筛选胶囊、关键词搜索、新建/编辑/删除/勾选、进度环、标签云）                                                                                                                                                                           | 页面可用，复用 12 个既有组件                                          |
| **新增组件（4 个）**               | `WbPill` / `WbRing` / `WbDateInput`，以及 `WbInput.focus()`                                                                                                                                                                                                         | `/dev/ui` 已展示；60 项单测                                           |
| **错误处理修正**                   | 空 body + `application/json` 按 `{}` 处理；4xx 归一为 1000 而非 2000；新增 `INVALID_PASSWORD(1006)`                                                                                                                                                                 | 见 API 文档 §6.1                                                      |
| **数据层（笔记+搜索）**            | `note_folders` / `notes` / `note_tags` / `search_index` + `search_fts` 虚表与 3 个同步触发器；基线目录改名避开 drizzle 的排序坑                                                                                                                                     | 迁移实测通过；FTS 写入/更新/删除链路逐项验证                          |
| **后端（笔记+搜索）**              | note / folder / search 三层；摘要与字数的纯函数下沉 core；索引同步覆盖笔记与**已存在的待办**                                                                                                                                                                        | 38 项接口验收全通过（含中文 2 字搜索）                                |
| **前端（笔记+搜索）**              | 笔记列表 + CodeMirror 编辑器 + markdown-it 预览 + 自动保存；⌘K 命令面板跨实体搜索                                                                                                                                                                                   | 页面可用，键鼠双通路                                                  |
| **分词方案实测**                   | 实测 `trigram` 对 2 字中文返回 0 条 → 确认「逐字切分 + unicode61」；core 新增 Markdown 纯函数（摘要 / 字数）                                                                                                                                                        | `pnpm -r test` 80/80                                                  |
| **数据层（收藏）**                 | `bookmark_categories` / `bookmarks` / `bookmark_tags`（文档缺的关联表）+ 星标部分索引；`0000_baseline` 的排序修复在第三次生成时依然成立                                                                                                                             | 迁移实测通过                                                          |
| **后端（收藏+抓取）**              | 分类与收藏三层；**元数据抓取**含 SSRF 防护（IP 字面量直判 + DNS 校验 + 手动逐跳跳转 + 8s/512KB 上限）；`url_key` 去重                                                                                                                                               | 47 项接口验收全通过（含 8 个 SSRF 拒绝用例）                          |
| **core 新增纯函数**                | URL 规范化（去 utm/www/末尾斜杠/hash）、私网地址判定、HTML 元数据解析、相对时间格式化                                                                                                                                                                               | core 单测 89 项                                                       |
| **前端（收藏）**                   | 卡片栅格 + 分类/星标/关键词筛选 + 新建收藏（可预抓取预填、失败可手填）；⌘K 搜索接入 bookmark 实体                                                                                                                                                                   | 页面可用，favicon 失败降级为首字母色块                                |
| **同构纪律补强**                   | core 为拿到 `URL` 类型引入了 DOM lib → 用 ESLint `no-restricted-globals` 禁掉 `window`/`document`/`fetch` 等，防止「同构包」纪律失守                                                                                                                                | 规则实测可拦截                                                        |
| **core 新增纯函数（文件）**        | 扩展名白名单 + 文件头嗅探（含可执行文件识别）、文件名净化、Content-Disposition 编码、图片尺寸解析、Range 解析、字节格式化                                                                                                                                           | core 单测 162 项                                                      |
| **数据层（文件）**                 | `file_folders` / `files` 两表；`checksum` 唯一索引实现秒传                                                                                                                                                                                                          | 迁移实测通过                                                          |
| **后端（文件）**                   | 上传（多文件、单文件失败不阻塞、秒传、回收站恢复、按月归档）；`/raw` 流式读取含 Range；存储概览；`gc:files` 脚本                                                                                                                                                    | **67 项验收全通过**                                                   |
| **前端（文件管理）**               | 列表 + 拖拽上传 + 大类/星标/关键词筛选 + 缩略图（失败退回首字母图标）+ 存储概览堆叠条 + 文件夹侧栏；`api.postForm` 单独处理 multipart                                                                                                                               | 页面可用                                                              |
| **core 番茄领域逻辑**              | 轮次流转（含中途改配置）、统计口径、连续天数、**计时由墙钟现算**（不累减）、倒计时格式化                                                                                                                                                                            | core 单测 197 项（新增 34）                                           |
| **数据层（番茄钟）**               | `pomodoro_sessions` 表；按任务聚合用部分索引排除「自由专注」                                                                                                                                                                                                        | 迁移实测通过                                                          |
| **后端（番茄钟）**                 | 会话记账四端点 + `/pomodoro/weekly`；**服务端覆盖客户端上报**（完成的番茄时长 = 计划时长）；陈旧开放会话收抬                                                                                                                                                        | 接口验收 37/37                                                        |
| **前端（番茄钟）**                 | 环形计时器 + 任务 chips + 今日统计 + 顶栏常驻胶囊；**计时器放在 store**（离开页面继续走）；刷新恢复的三分支处理                                                                                                                                                     | store 单测 12 项（web 包首次有测试）                                  |
| **时区测试基础设施**               | core 与 web 的 vitest 配置显式钉 `TZ=Asia/Shanghai` 并加自检断言 —— 否则日界测试在 UTC 机器上会静默空转                                                                                                                                                             | 实测改为 UTC 后相关用例确实失败                                       |
| **core/lib 新增**                  | tar 写入器（ustar + gzip，**无新依赖**）；备份 manifest 与校验和                                                                                                                                                                                                    | 用系统 tar 解开并逐字节比对，23/23                                    |
| **备份能力**                       | `VACUUM INTO` 快照 + 附件打包 `.tar.gz` + manifest（行数/sha256）+ 保留策略；`pnpm backup` 与 `POST /system/backup` **共用同一份实现**                                                                                                                              | 校验和重算一致；清空数据强制备份已验证                                |
| **悬空引用修复**                   | 根 `pnpm backup` 此前指向**不存在**的脚本（敲了直接失败）；文档脚本表另有 3 条不存在的命令，已标注为未实现                                                                                                                                                          | 实测 `pnpm backup` 可跑通                                             |
| **system 接口**                    | `/system/info`（路径、Key 掩码、占用）、`/system/backups`、`/system/backup`、`/system/reveal`（**只收枚举名**）、`/system/reset-data`（三重保护）                                                                                                                   | 接口验收 36/36                                                        |
| **设置页**                         | 七组面板：外观 / 账户与安全 / 番茄钟 / AI / 通知 / 数据与备份 / 关于；含密码修改、通知权限、存储占用与备份列表、危险区二次输入                                                                                                                                      | 设置回环 26/26                                                        |
| **契约-界面一致性**                | 字面量联合的可选项改为**契约导出常量**（`z.literal(常量)`），界面遍历生成选项；文案映射用 `Record<(typeof X)[number], string>` 标注，漏值即编译报错                                                                                                                 | 修掉 4 处「界面提供了契约不接受的值」                                 |
| **自动备份调度**                   | 每 30 分钟检查「距上次是否已超过频率间隔」；纯策略函数 + 并发保护（手动与自动共用）+ 调度状态暴露到设置页                                                                                                                                                           | 验收 21/21；服务端首次有单测（13 项）                                 |
| **修复静默覆盖**                   | 备份名只精确到秒，同秒内连续备份会覆盖前一份（连点两次即触发）→ 冲突时自动加序号                                                                                                                                                                                    | 测试实测抓到                                                          |
| **AI 威胁模型**                    | 先于实现写成 `docs/AI模块威胁模型.md`：Key 泄露的四条通道、提示词注入的三道防线、**SSE 分帧注入**、三处因此改掉的设计                                                                                                                                               | ——                                                                    |
| **core AI 纯逻辑**                 | SSE 编解码（两端共用一份）、系统提示词与不可信内容边界、上下文按预算截断（保轮次完整）                                                                                                                                                                              | core 单测 228（新增 31）                                              |
| **数据层（AI）**                   | `chat_sessions` / `chat_messages` / `tool_invocations` 三表                                                                                                                                                                                                         | 迁移实测通过                                                          |
| **provider 抽象**                  | OpenAI 兼容协议；**工具参数分片累积**；错误只映射成自己的分类，绝不透传上游原文                                                                                                                                                                                     | provider 安全测试 8 项                                                |
| **后端（AI）**                     | 会话 CRUD + `/ai/chat` SSE + 中断 + 导出；节流落库；启动收抬流式遗留态                                                                                                                                                                                              | 集成测试 17 项（`app.inject()`）                                      |
| **集成测试脚手架**                 | `src/test/harness.ts`：临时 DATA_DIR + 真实迁移 + 真实鉴权，含「绝不连到真实数据库」的兜底断言                                                                                                                                                                      | 服务端测试从 13 增至 38                                               |
| **前端（AI 助手）**                | 会话侧栏（搜索/重命名/删除/翻页）+ 流式气泡 + 推理折叠 + 错误态与重新生成 + 中断；**SSE over fetch**（复用 core 解码器）                                                                                                                                            | store 单测 11 项                                                      |
| **AI 工具调用**                    | 11 个工具（5 读 6 写）；**写操作强制二次确认**的状态机；参数三层校验；单轮上限；撤销                                                                                                                                                                                | 集成测试 16 项（含「未确认绝不写库」）                                |
| **AI 联网读取**                    | `fetch_url` 只读工具（受 `ai.webSearch` 门控：关闭时**既不下发也查不到**）；抓取复用 SSRF 唯一的实现                                                                                                                                                                | 实测 7 个拒绝用例 + 真实抓取                                          |
| **联网读取的逐次批准**             | `fetch_url` 标记 `needsApproval`：每次向外发请求都要用户点头（**堵住数据外泄通道**）；复用写操作的状态机，CAS 等性质自动成立                                                                                                                                        | 关键断言：未点头前 fetch 调用 **0** 次                                |
| **批准的记忆**                     | 按**确切地址** + 会话作用域（24h 兜底清理）；设置页可查可撤销；拒绝不留下授权                                                                                                                                                                                       | 专门一条测试复现外泄场景：同域不同地址仍询问                          |
| **正文缓存**                       | 会话内重复读取同一地址**不再发起网络请求**（5 分钟 TTL）；命中时不做任何网络操作（连 DNS 都不查）；抓失败不缓存；撤销授权一并清缓存                                                                                                                                 | 服务级 9 项（注入 `now` 测过期）+ 真实网络实测                        |
| **工具箱（8 工具）**               | JSON / 正则 / Base64 / 时间戳 / UUID / 字数 / 颜色 / 单位；**全部是 core 的纯函数**，浏览器内计算，不发任何请求                                                                                                                                                     | core 新增 61 项测试                                                   |
| **8 个工具的易错点**               | 中文 `btoa` 抛异常、零宽正则死循环、温度不能用比例换算、`2026-02-30` 被 Date 静默顺延、JSON 错误位置不能依赖引擎文案                                                                                                                                                | 每条易错点都有对应测试                                                |
| **数据看板（M8）**                 | 6 个只读端点 + 4 张统计卡 + 柱状图 / 完成率环 / 时间分布 / 热力图；聚合全部是 `core/src/stats/` 的纯函数                                                                                                                                                            | core 新增 34 项 + 服务端 10 项                                        |
| **通知中心（M11）**                | `notifications` 表 + 8 个端点 + 定时扫描 + 视图 + 顶栏未读红点；分组与时间文案全部是 core 的纯函数                                                                                                                                                                  | core 新增 16 项 + 服务端 14 项                                        |
| **笔记导入 / 导出 .md**            | `POST /notes/import`（multipart 多文件）+ `GET /notes/:id/export`；标题推断、frontmatter 剥离、编码检测全在 `core/src/note/` 的纯函数里                                                                                                                             | core 新增 41 项 + 服务端 12 项                                        |
| **标签编辑（笔记 + 待办）**        | `TagPicker` 组件 + `tags` store；笔记侧即改即存、待办编辑弹窗里先落草稿再随保存提交。此前**全应用没有任何创建标签的入口**，标签筛选与标签云实际上是死功能                                                                                                           | core 新增 24 项 + 服务端 5 项                                         |
| **收藏分类管理 UI**                | 此前界面上只能**选**分类（接口的增删改查一直都在）。现用共用的 `ContainerManager` 面板补上新建 / 重命名 / 删除，含用量与确认                                                                                                                                        | core 9 项                                                             |
| **从备份恢复（`pnpm restore`）**   | 备份写了很久、恢复一直没实现 —— 「有备份却没法恢复」是数据安全上的真空。新增 tar.gz 读取器 + 恢复服务 + CLI，流程按文档 §6.3 落地                                                                                                                                   | 新增 28 项测试                                                        |
| **★ 先全部校验，再动任何东西**     | 包损坏 / 被改过 / 缺 manifest 都在暂存阶段拦下，此时线上文件一个字节没动；失败无痕（不留 `.bak`、不留暂存目录）。用「拒绝后原库逐字节相同」的断言锁住                                                                                                               | 实测：篡改包与穿越包均被拒且数据未变                                  |
| **★ 路径穿越防护**                 | tar 的条目名可以是 `../../x`。恢复这个动作用户是**完全信任**的（他正因为担心数据才来恢复），因此读取端直接拒绝，解压时再用 `relative()` 做第二道包含判断（拼 `'/'` 判断前缀在 Windows 上永远通过）                                                                  | 造了一个带 `../escaped.txt` 的包实测被拒                              |
| **★ 用系统 `tar` 反证格式**        | 自己写的格式，唯一可信的判据是「别人的实现能不能读」—— 单元测试里的读写是同一套实现，一起理解错照样全绿。实测 `tar -xzf` 能解开真实备份包且 sha256 逐字节相符                                                                                                       | 已写入文档 §6.2 的验证方式                                            |
| **文件文件夹管理 UI**              | 同一面板按同一套语义接入（`container` / `noun` / `orphanLabel` 三个参数区分）；顺带修好这张卡片缺 `WbCard` 导入的问题                                                                                                                                               | 同上                                                                  |
| **★ 确认框抬到模态之上**           | 确认框本身也是 `WbModal`，与页面里的模态同层 → 从模态里弹出的确认框被原模态盖住（按钮在 DOM 里、看得见，点击全被截走）。新增 `@z-confirm` 独立层级                                                                                                                  | 用 `elementFromPoint` 命中 `wb-modal__body` 定位                      |
| **★ 新增 `audit-ui-imports`**      | 模板里用了 `<WbXxx>` 但那支文件没导入时，Vue 会静默渲染成惰性元素：插槽全不渲染、样式全失效，而控制台/类型检查/ESLint 全绿。扫 61 个 `.vue` 文件                                                                                                                    | 首次运行就抓到 FilesView 的问题                                       |
| **★ `WbModal` 属性透传失效**       | 它的根是 `<Teleport>`，而属性透传需要元素根 —— 传进去的 `class` 被静默丢掉。改为 `inheritAttrs: false` + 手动绑到浮层元素上                                                                                                                                         | 确认框的层级正是靠这个才生效                                          |
| **★ 近重复标签的拦截**             | 服务端的唯一约束是**精确匹配**（区分大小写），因此 `Work` 与已存在的 `work` 能共存 —— 而两者在界面上长得一模一样。选择器的判定刻意比服务端更宽（忽略大小写与首尾空白），把这类近重复挡在界面之外                                                                    | 在真实浏览器里验证「大小写不同的同名输入」不出现「新建」              |
| **★ 修掉标签用量恒为 0**           | 两处统计里的列引用被 drizzle 渲染成**不带表名的** `"id"`，而它们位于子查询内部 —— 那里的 `"id"` 解析成子查询自己那张表的列，条件永远不成立。一直没被发现是因为标签云不显示这个数字、排序退化成按名称                                                                | 打印 `toSQL()` 定位；补 5 项断言两份口径的测试                        |
| **★ 弹层被模态盖住**               | `@z-dropdown` 是 60、`@z-modal` 是 80，于是**模态里的下拉/浮层点不动**（元素在 DOM 里、也可见，但点击被遮罩截走）。层级令牌里没有这一档，故修在令牌本身                                                                                                             | 用 `elementFromPoint` 命中 `wb-modal__footer` 定位                    |
| **待办拖拽排序**                   | pointer 事件（不是 HTML5 拖放：触屏不可用）+ **整行拖拽**（行内交互元素由 `ignoreSelector` 豁免；触屏长按启动、确认后拦 `touchmove`，避免与滚动抢手势）+ 落位指示线 + 自动滚动；另有 **Alt + 上/下** 的键盘重排 —— 只能用鼠标拖的话，键盘与读屏用户完全无法重排列表 | core 新增 24 项 + 服务端 9 项                                         |
| **待办子任务 UI**                  | 列表行内展开（面板是**兄弟节点**而不是行内子节点，否则展开后行中点大幅下移、拖拽落点变别扭）；支持勾选 / 新增 / 删除，子任务面板按父任务分别记草稿                                                                                                                  | 服务端新增 12 项                                                      |
| **★ 父任务进度上列表**             | `Todo` 增加 `subtaskTotal` / `subtaskDone`。**必须**上列表：没有它界面上无从知道哪一行有子任务，「展开」也就无从发现。用一次 `GROUP BY` 批量算（与标签的批量查询同思路），不做 N+1                                                                                  | 断言列表带出进度、勾选后父任务进度跟着变                              |
| **★ 修掉 WbDropdown 打不开**       | 默认触发按钮上写着 `@click="toggle"`，而 `WbPopover` 的触发包裹层也绑了 `@click`（同样 toggle）—— 点击冒泡过去就是**切换两次**、净效果为零，菜单永远打不开。DevUiView 的示例与待办行菜单**全都点不开**                                                              | 库内新增 6 项回归测试（已用完整复现验证它会失败）                     |
| **★ 不撞位（本块真正的坑）**       | 列表始终是**筛选 + 分页**的，把可见项重编号为 0..n-1 会让它们与看不见的任务落在同一 `sortOrder` 上。撞位的后果不是报错，而是排序**不确定**（刷新一次换一种乱法）。做法是只调换可见项**已占据的那些位次** —— 位次集合不变，因此不可能撞位                            | 专门一条端到端测试：全库位次仍两两不同                                |
| **拖拽的差一位换算**               | 界面上算的是「原数组的插入位次」，而落位要的是「拿掉源项之后的下标」—— 漏掉换算的症状是**往下拖总是多落一位**，而往上拖完全正常                                                                                                                                     | `toMoveTarget` + 4 条对照测试                                         |
| **★ 待办模块此前无任何测试**       | PLAN 里「reorder 有实测用例」的说法**不准确**，实际没有测试文件。本轮补上 9 项（含位次不变、父级校验、已删除项不被改到）                                                                                                                                            | 服务端新增 `todo-reorder.test.ts`                                     |
| **★ 非 UTF-8 不静默存乱码**        | 用严格解码（`fatal: true`）判定编码，GBK 文件明确报错而不是存成替换字符 —— 后者会让人以为导入成功了，过一阵才发现内容没了。不用「查 U+FFFD」的启发式：正文里本来就含该字符时会被误伤                                                                                | 专门一条测试用 GBK 字节 + 一条反向测试                                |
| **★ 响应头注入防护**               | 笔记标题是用户可控的，含 `\r\n` 的标题直接拼进 `Content-Disposition` 就是响应头注入。复用 core 已有的 `buildContentDisposition`（剥控制字符 + RFC 5987 中文名），不自己拼字符串                                                                                     | 用带 `\r\n` 的标题断言头里无 CR/LF、且没有多出头                      |
| **★ 一个坏文件不影响整批**         | multipart 是按序推进的迭代器，失败路径上不排空流会让**后面的文件全部读不到** —— 症状是报错指向第一个文件。`drain` 抽到 `lib/multipart.ts` 共用（原先只在文件模块里私有）                                                                                            | 断言坏文件**之后**的文件照常导入                                      |
| **★ 通知的幂等去重**               | 同 `type` + 同 `related_id` + **同一本地自然日**只产生一条。扫描每 5 分钟跑一次，而「10 分钟内到期」的窗口会连中好几个周期，不去重就会重复提醒                                                                                                                      | 专门一条测试跑两次扫描、断言只多一条                                  |
| **逾期汇总合并为一条**             | 设计稿明确要求「合并为一条而非每个任务一条」：逾期十几个任务时分开显示只是刷屏，而它们的处理动作是同一个                                                                                                                                                            | 三个逾期任务 → 断言列表里只有 1 条                                    |
| **`related_id` 为空的去重**        | 汇总通知不关联具体任务，而 SQL 里 `related_id = NULL` **永远不成立**，漏掉 `IS NULL` 分支会让去重完全失效且不报任何错                                                                                                                                               | 集成测试 + 在线观察两个扫描周期确认                                   |
| **看板的口径固定**                 | 完成率的分母是「区间内**创建**的任务」；逾期/进行中是**当前存量**（不受区间限制）；连续天数用**天数差**而不是百分比；上期为 0 时不显示变化                                                                                                                          | 每条口径都有对应测试                                                  |
| **★ CSV 导出的两处陷阱**           | **公式注入**（`=`/`+`/`-`/`@` 开头会被 Excel 求值 → 加前置单引号）与 **UTF-8 BOM**（没有它打开是乱码）；另用「列数一致」断言盯住转义有没有真的接入                                                                                                                  | 端点级断言走完整链路                                                  |
| **批准卡片**                       | 域名前置 + 完整网址**不折叠**展示（让展开才看到等于让用户盲签）+ 「允许 / 不允许」按钮文案按读/写区分                                                                                                                                                               | 前后端各 1 项测试                                                     |
| **网页正文提取**                   | core 新增 `extractReadableText` / `stripInvisibleChars`：去脚本/样式/注释/**隐藏元素**/零宽字符/**双向控制符**（后者能让所见与所读不一致）                                                                                                                          | core 测试 22 项                                                       |
| **SSRF 防护收敛**                  | 抽成 `lib/safe-fetch.ts` **唯一一份**（五环：协议 / IP 字面量 / DNS / 逐跳跳转 / 体积与超时），metadata 与网页读取共用                                                                                                                                              | 两处入口共用同一实现                                                  |
| **响应中保留出处的可见性**         | 只读工具也推卡片：用户能看到 AI 读了**哪个网址**（`tool_call` 增加 `kind`）                                                                                                                                                                                         | 前后端各 3 项测试                                                     |
| **修掉三处「看起来有、实际没有」** | 提示词的工具段落从未生成（丢了「写操作不立即生效」这条关键指示）；`ai.model`/`ai.provider` 存了不用；设置页与仪表盘的过时文案                                                                                                                                       | 新增 10 项测试                                                        |
| **JSON Schema 派生**               | 给模型看的 schema 由 Zod **派生**（`z.toJSONSchema({io:'input'})`），消除两份定义漂移；按输入类型推导避免可选字段被标成必填而**诱使模型编造值**                                                                                                                     | 测试锁定读写分类与 required 集合                                      |
| **工具块边界修复**                 | core 新增 `trimToolBlocks`：截断可能切进工具块内部，留下「结果不全的 assistant」或孤儿 tool 消息 → 上游 400                                                                                                                                                         | core 测试 8 项                                                        |
| **渲染性能**                       | 流式分片与渲染分离（90ms 节流）；子组件靠**对象引用稳定**避免历史消息重解析 Markdown                                                                                                                                                                                | 测试用「中途挂起」验证节流确实生效                                    |
| **Markdown 渲染收敛**              | 笔记与 AI 对话共用 `lib/markdown.ts` 唯一一份配置（`html: false`）+ 外链 `rel=noopener`                                                                                                                                                                             | 消除「两处配置会漂移」的风险                                          |
| **工具箱补齐到 17 个**             | 第二批（Cron / 二维码 / Diff / Markdown 转图 / HTTP 状态码）、第三批（PDF 整理 / 图片转 PDF / PDF 转图片）、第四批（图片压缩）；决策逻辑全部下沉 core，第三方库只装 web 且组件内动态 `import()`                                                                     | core 新增 63 项（cron 12 / http-status 8 / image 10 / pdf 26）        |
| **AI 记忆**                        | `ai_memories` 表（category：preference / project / fact / general）+ 仓库层 + 服务；每次对话全量注入系统提示词，模型经 `save_memory` / `delete_memory` 维护，写操作走二次确认                                                                                       | 服务端 + 契约测试                                                     |
| **语义检索（RAG）**                | `entity_embeddings` 表（主键含 `model`，换向量模型不出现检索空白）+ embedding 服务；JS 侧暴力余弦，**不引 `sqlite-vec` 原生扩展**；RRF 混合检索，`search_notes` 升级为「关键词 + 语义」                                                                             | 混合检索 + 降级测试                                                   |
| **AI 供应商扩展与多档案**          | 供应商扩到 9 个（deepseek / volcengine / bailian / qianfan / hunyuan / moonshot / zhipu / openai / custom，各带默认 baseURL）；新增 `ai.profiles`，支持最多 10 套可切换档案                                                                                         | provider 18 项                                                        |
| **标签作用域与标签颜色**           | `tags.scope`（todo / note / bookmark）+ 唯一索引 `(scope, name)`：同名标签在不同模块各存一个、互不冲突；core `tag/color.ts` 纯函数 + 契约，`TagPicker` 支持选色                                                                                                     | core 7 项 + 服务端 9 项                                               |
| **个人资料**                       | `users.avatar_url`（图片头像，存 `avatars/<ulid>.png`）+ 单字符头像 `avatarText`；`UpdateProfileInput`（昵称 + 头像），侧栏与设置页展示                                                                                                                             | 契约 + 服务端测试                                                     |
| **设置页扩充**                     | 新增「工具卡片展示模式」（full / compact / hidden）与「侧边栏菜单显隐」等设置项；外观 / 通知 / 数据分区细化                                                                                                                                                         | settings 契约 + 6 项服务端测试                                        |
| **顶栏通知预览**                   | 铃铛悬停出预览菜单：最新几条可点击直达，底部可前往通知中心                                                                                                                                                                                                          | 手动验收                                                              |
| **组件库扩充**                     | 新增 `WbContextMenu` / `WbMenuList` / `WbSelect` / `WbTextarea` / `WbDatePicker`；完善 `WbDropdown` / `WbNav` / `WbInput` / `WbRing` / `WbSegmented`；新增 highlight / markdown 样式                                                                                | ui 新增 36 项                                                         |
| **代码高亮与一键复制**             | `lib/highlight.ts`（零依赖高亮）+ `useCodeCopy`；笔记与 AI 消息共用同一份 markdown 配置                                                                                                                                                                             | 页面实测                                                              |
| **文件回收站界面**                 | 文件列表卡头常驻「回收站」按钮（带数量徽标）+ 存储概览脚注次要入口；弹层含列表 / 单个恢复 / 彻底删除 / 清空；恢复前校验磁盘文件仍在（「记录在、文件没了」时明确拒绝），彻底删除先删磁盘再删记录                                                                     | 服务端 8 项（file-trash）                                             |
| **收藏批量导入 / 导出**            | 导入：前端 DOMParser 解析浏览器书签 HTML（Netscape 格式）→ 预览（条数 / 文件夹 / 无效项）→ 批量创建（不抓元数据，单条失败只计数跳过；可按来源文件夹自动归类为分类，最外层浏览器容器不算）；导出：Netscape HTML（浏览器可直接导入），分类映射为文件夹、未分类放顶层  | 服务端 7 项（bookmark-import）                                        |
| **各页面交互与空态完善**           | 文件 / 笔记 / 待办 / 仪表盘 / 番茄钟 / 统计 / 收藏 / 登录逐页完善交互、空态与键盘可达                                                                                                                                                                               | 生产构建 + 手动验收                                                   |

### 8.2 实测环境版本（与文档的差异已回写）

| 依赖                 | 实测版本                 | 备注                                                   |
| -------------------- | ------------------------ | ------------------------------------------------------ |
| Node / pnpm          | 24.12.0 / 10.33.2        | `node:sqlite` 仍打印 `ExperimentalWarning`（功能可用） |
| TypeScript           | 5.9.3                    | **不能用 7.x**（typescript-eslint peer 限制）          |
| Vite / plugin-vue    | 8.3.0 / 6.0.9            | —                                                      |
| Vue / Router / Pinia | 3.5.42 / 5.3.1 / 4.0.3   | Router 与 Pinia 均已跨大版本                           |
| Fastify / Zod        | 5.12.4 / 4.6.5           | `fastify-type-provider-zod@7` 要求 Zod ≥ 4.1.5         |
| Drizzle              | `1.0.0-rc.4`（精确锁定） | `node-sqlite` 驱动仅存在于 v1.0                        |
| ESLint / Stylelint   | 10.10.0 / 17.15.0        | —                                                      |

### 8.3 待完成

- [x] **桌面端 10e（托盘 + 系统通知）**：已做 —— 托盘常驻（macOS 用模板图，深浅菜单栏自动反色；
      其余平台用彩色图），菜单为「显示主界面 / 窗口置顶 / 退出」；系统通知由主进程直接发出
      （无需页面权限）。**计时中关窗口改为收进托盘**（`setKeepAlive`，避免顺手关掉丢番茄钟），
      无任务时恢复「关窗口即退出」；托盘角标在 macOS 走 dock badge，Windows/Linux 走提示文字
      （overlay 角标需要额外图标资源，暂不引入）。`packages/platform` 新增桌面适配器
      （叠加在 Web 能力之上，只替换通知与窗口控制），前端按**桥接可用性**自动选择。
- [x] **桌面端 10f（安装包）**：已做 —— electron-builder 配 dmg / nsis / AppImage；
      前端产物与迁移 SQL 走 `extraResources`（`resources/renderer`、`resources/migrations`），
      路径与主进程 `rendererRoot()` / `migrationsDir()` 的约定一一对应。图标由
      `scripts/make-icons.mjs` 纯 Node 生成（zlib 手写 PNG，**不引图形库或原生依赖**）。
      已实测 `pack:dir` 产物：本机形态起内置服务、13 个迁移应用、页面加载完成，
      退出后内置服务随应用清理；dmg 与 Windows exe（macOS 交叉构建：Apple Silicon
      需一次性装 Rosetta 2，工具下载超时挂 npmmirror 镜像）均已实测产出。
      刻意不开代码签名与自动更新（自用场景，签名证书是纯负担）
- [x] **桌面端 10d（本机形态 + 首次启动向导）**：已做 —— 首次启动在「在这台电脑上使用」与
      「连接远程服务器」之间二选一；本机形态由主进程用 `child_process.fork`（`ELECTRON_RUN_AS_NODE`）
      拉起**独立**的内置服务（`DatabaseSync` 是同步 API，跑在主进程会卡窗口），端口 `0` 交系统分配、
      真实端口由服务经 IPC 回传（**不用 `utilityProcess`**：Windows 上其回环端口被应用容器隔离，
      服务日志正常却连不上），`DATA_DIR` 注入 `<userData>/workbench`、迁移目录与仓库根改为**可注入**
      （打包后 `import.meta.url` 为空，源码位置推算会失效）。内置服务经 esbuild 打成 3.3MB 单文件
      （`dist/server.cjs`），退出时随主进程清理，无孤儿进程。连接配置扩展为 `mode: local | remote`
      并兼容旧的单字段配置。已实测：本机形态内置服务起在动态端口、CORS 预检 204、前端调接口 200、
      13 个迁移应用；远程形态页面加载完成且前端调接口正常；退出后端口释放

- [x] **桌面端 10c（远程模式壳）**：已做 —— 新增 `apps/desktop`（Electron 44）：
      自定义协议 `app://workbench` 加载本地前端产物（含 SPA fallback 与**路径穿越防护**，
      安全边界有单测覆盖）、首次启动的连接配置页、连接配置读写、会话 token 经 `safeStorage`
      加密保管、单实例锁与窗口管理。**不启动任何内置服务** —— 页面来自本地协议，
      数据与接口全部发往用户配置的远程地址，因此多设备共用同一份数据。
      前端侧同步适配：请求自动注入 `Authorization: Bearer` 与 `X-Client`，跨源时 `fetch`
      用 `credentials: 'omit'`（`include` 会被浏览器直接拒绝），入口在挂载前注入凭据。
      启动：`pnpm dev:desktop`（需先 `pnpm build` 产出前端）。待做：托盘与系统通知、安装包 - 两处「跑起来才发现」的坑已修并记录：① `pnpm-workspace.yaml` 的 `onlyBuiltDependencies`
      必须放行 `electron`，否则二进制不下载（包装好了但启动时才下载，属假安装状态）；
      ② axios 的 `withCredentials` 也要按形态切换 —— 桌面端跨源时带凭证会被浏览器直接拒绝
      （服务端刻意没开 `Allow-Credentials`），而报错文案指向「CORS 没配好」，极易带偏 - 已实测：`--user-data-dir` 起独立实例 → 前端经 `app://workbench` 加载成功、
      跨源调用远程后台无 CORS 报错、未登录时为 401（预期）；CSP 已注入（`connect-src` 只放行自己的后台）

- [x] **对外部署支持（服务器 / 多设备同一份数据）**：已做 —— 新增 `COOKIE_SECURE` 与
      `TRUST_PROXY` 两个环境变量（默认值与原行为一致：本机 HTTP、不信任转发头）；
      `trustProxy` 开启时用 `'loopback'`（只信任本机反代，直连伪造 `X-Forwarded-For` 无效）。
      装配层新增部署配置组合检查（信任代理却没开 Secure / 直接对外却未信任代理 → 启动即警告）。
      `docs/服务器部署.md`：反代 + HTTPS + systemd + 安全清单 + 排障表。
      实测：四种配置组合下 Cookie 属性与 `request.ip` 均符合预期，本机默认行为未变。

- [x] **首次使用的页面初始化引导**：已做 —— 新增 `GET/POST /auth/setup`（无鉴权，但**仅零用户时可用**，
      并发下靠「先算哈希、再进同步临界区」保证只有一个成功）与 `SetupView` 初始化页；
      路由守卫先探初始化状态，未初始化时所有路由引导到 `/setup`，创建成功即下发会话直接进仪表盘。
      登录页与初始化页共用 `AuthStage` 外壳（装饰 / 顶部配色主题工具），避免两份样式漂移；
      密码规则（`PasswordRule`）与 CLI 的 `validatePassword` 收敛到同一份常量。
      命令行 `pnpm init-user` 保留，两条路径等价。

- [x] **单进程自托管（前端产物挂后端）**：已做 —— `@fastify/static` 托管 `web/dist`，
      SPA fallback（404 兜底按 `Accept` 分流，API 仍是 JSON 封套）；缓存按内容哈希分层
      （`assets/*` 一年 immutable，`index.html` no-cache）。`pnpm serve` 一条命令构建并启动；
      未构建时退化为仅 API（不报错，日志提示先 `pnpm build`）。已实测：根路径 / SPA 刷新 /
      哈希资产缓存头 / 健康检查 / API 404 封套全部符合预期。

- [x] `/dev/ui` 补上「9 套配色 × 亮暗」的完整矩阵：18 格（9 配色 × 亮暗，同配色亮暗相邻），
      每格自带 `data-accent` + `data-theme` 就地重设变量，是该组合的真实渲染
- [x] **文件的回收站界面**：已做 —— 文件列表卡头常驻「回收站」按钮 + 弹层（列表 / 恢复 / 彻底删除 / 清空），
      后端补齐 `/files/trash`、`/files/trash/empty`、`/files/:id/restore`、`/files/:id/purge` 四个接口
- [x] **收藏的批量导入 / 导出**：已做 —— 导入在前端解析（DOMParser，最外层浏览器容器不算分类），
      服务端 `POST /bookmarks/import` 逐条规范化查重落库（单条失败只计数跳过，不抓元数据）；
      导出 `GET /bookmarks/export` 生成 Netscape 书签 HTML（浏览器可直接导入，分类映射为文件夹）
- [x] **桌面端前置准备（10a）**：前端基址可注入 —— `api/client.ts` 新增
      `resolveApiOrigin()` / `apiUrl()` / `absoluteUrl()`（运行时解析，浏览器下为空串 ⇒ 行为不变），
      并把散落的地址拼接全部收敛到这一处：AI 的两处 `fetch`、笔记与看板的 `<a href>` 导出、
      文件模块硬编码的 `/api/v1`、以及后端返回的头像相对地址（经 auth store 的 `setUser()` 统一补全）。
      9 个单测覆盖两种形态；浏览器冒烟确认导出链接仍是相对路径
- [x] **桌面端前置准备（10b）**：后端 Bearer 双通道 —— `requireAuth` 先看 `Authorization`
      再退 Cookie（**命中 Bearer 就不回退**，避免身份歧义）；登录/初始化在请求头带
      `X-Client: desktop` 时随响应下发 token（浏览器端永不返回）；新增 `CORS_ORIGINS`
      （默认空 = 不启用，且不需要 `Allow-Credentials`）。8 个集成测试 + 真实 HTTP 实测
      （Bearer 可用、未登记来源不放行）
- [ ] **文件分片上传 / 断点续传**：当前是单请求 multipart，200MB 上限内够用；超过就得上分片
- [ ] **番茄钟的桌面通知**：逻辑已就绪（`notify.pomodoroEnd` + 权限申请），但只在标签页打开时有效；真正的后台提醒要等 Phase 10 的托盘
      —— 当前**不向模型授予任何工具**，因此这条风险面暂时是关闭的
- [ ] **AI 的真实上游调用未经验证**：没有 API Key，因此验证的是**我们这一侧**的
      协议与安全性质（SSE 分帧、错误分类、Key 不外泄、中断、落库），
      真实上游的响应格式只靠 OpenAI 兼容协议的约定。拿到 Key 后需补一次冒烟：
      首字节延迟、`reasoning_content` 字段、工具调用分片的实际形态。
- [ ] **真正的「搜索」（关键词 → 结果列表）**：需要一个搜索服务商的 Key 与配置位，
      项目里两者都没有，因此**未实现**。当前落地的是 `fetch_url`（读取确切网址）。
      不要用「抓第三方搜索页面」的方式凑数 —— 那依赖对方页面结构，会静默失效。
- [x] **`fetch_url` 的批准粒度**：已改为「按**确切地址** + 会话作用域」记忆 ——
      同一个会话里重复读取同一个地址不再询问。

  > ⚠️ 这里记一条**被推翻的建议**：原先写的是「按域名记忆」，那是错的。
  > 攻击者不需要拥有域名 —— 任何站点的开放重定向或回显参数的端点都能当出口，
  > 而外泄只看请求有没有发出去。按域名记忆等于让一次批准**永久**打开一条通道。
  > 按确切地址记忆则不会：外泄网址必然携带数据，因此必然与批准过的不同。
  > 详见威胁模型 §3.2，那里有一条测试专门锁住这一点。

- [ ] **正文提取的完备性**：`extractReadableText` 是**尽力而为**的正则/扫描实现，
      不是安全边界（真正的边界是 `wrapUntrusted` + 写操作二次确认）。
      若将来要处理更复杂的页面，应换成真正的 HTML 解析器，而不是继续加正则。
- [x] **恢复刻意不做成界面按钮**：恢复要求先停服务，且覆盖线上库不可逆 ——
      只提供 CLI（`pnpm restore`），设置页的「数据与备份」里不放恢复按钮
- [x] **设置页的 `appearance.sidebarWidth`**：已做 —— 外观面板滑块（180–360px），
      拖动实时预览（store 即时更新 → 侧栏 CSS 变量 `--wb-sidebar-width`），
      与外观三态共用防抖回写；契约的 zod 校验改为引用 `SIDEBAR_WIDTH` 常量（单一来源）
- [x] **自动锁定的验收**：已做（临时把阈值调到 2 秒观察：闲置 → 自动锁定 → 解锁 → 重新计时）。
      过程中发现并修掉一处真实缺陷：锁定态原本只存在内存 ref 里，**刷新页面即解除** ——
      等于锁形同虚设。现在锁定标记持久化到 `localStorage`（多标签页经 `storage` 事件同步），
      解锁 / 登出 / 重新登录时清除；锁定时还会卸载当前视图，数据不再留在 DOM 中。
- [x] **`NotesView` 入口体积**：已把 `basicSetup` 换成手工挑选的扩展集（行号 / 历史 /
      括号匹配 / 选区绘制等），并把编辑器改为按需加载 —— 路由入口 615 kB → 8 kB，
      编辑器拆成独立 chunk；顺带补上 `@codemirror/view` 等的显式依赖声明（原先靠幽灵依赖）。
- [x] 收藏的**批量导入**（浏览器书签 HTML）：`CreateBookmarkInput.fetchMeta: false` 就是为它预留的
- [ ] **SSRF 的残余风险**：DNS 校验与实际连接是两次独立解析，理论上存在 DNS Rebinding 时间窗。
      彻底关闭需要把连接固定到已校验 IP（自定义 undici dispatcher），会牺牲 HTTPS 的 SNI 与证书校验。
      已在 `metadata.service.ts` 中显式记录为「已知残余风险」，不是遗漏。
- [ ] **★ UI 测试的跨文件 flake（既有问题，未根除）**：`WbDropdown.test.ts` 与 `feedback.test.ts` 同跑时会随机失败（单跑下拉文件 4/4 全过）。
  - **已确认与近期改动无关**：把全部改动 `git stash` 后在 HEAD 上跑同一组合，3 次里挂 2 次。
  - 已排除的方向（都实测过）：
    - 不是并行：`--no-file-parallelism` 单进程顺序跑仍然挂
    - 不是进程池：`--pool=forks` 仍然挂（2/3）
    - 不是断言等得太短：已从「等一个微任务」改成 `vi.waitFor` 轮询 1 秒，**仍然找不到菜单元素** —— 说明菜单真的没打开，不是「慢」，也不是测试写法问题
    - 失败用例不固定（「再点一次关闭」「点击菜单项抛出 select」都出现过），但都属于「打开菜单后做断言」这一族
  - 已知线索：`feedback.test.ts` 自身注释说明它测的 API 是**模块级单例、跨用例共享状态**；同一个进程里先跑它、再跑下拉文件才复现。因此怀疑是进程内跨文件的状态残留（listener / 全局队列），而不是组件本身的状态机（`WbPopover` 的状态全是实例级的，已确认无模块级登记表）。
  - ⚠️ **不要用 retry 掩盖**：失败形态是「弹层没打开」，这在浏览器里同样是用户可见的故障，属于真问题而不是测试噪声。

- [x] `WbTextarea`（只有「描述」「备注」类单行以上字段才需要）—— 待办详情与收藏描述落地

> **M0~M12 全部模块均已收口**：基础框架 / 仪表盘 / 待办 / 笔记 / 收藏 / 文件 / 工具箱 /
> 番茄钟 / 数据看板 / AI 助手 / 设置中心 / 通知中心 / 全局搜索与命令面板。
> 四类可搜索实体（note / todo / bookmark / file）全部接入 FTS5，
> `search_index.entity_type` 的枚举至此用满，没有「预留但没用上」的占位值了。
>
> 剩余项都不是「模块级缺口」，只有三类：
> ① 可做的小功能（收藏书签批量导入、`/dev/ui` 完整配色矩阵）；
> ② 依赖外部资源（AI 真实上游调用、真正的联网搜索，都需要 Key）；
> ③ 刻意的已知限制与优化项（见上方未打勾条目）。
> 桌面端（Phase 10）尚未开始，按计划排在最后；形态与认证决策见 §3.6
> （含「连接远程服务」的 10a~10d 拆解）。

### 8.4 本批踩到的两个静默失败（已归档到陷阱文档）

1. **Fastify 的 `preHandler` 必须是 `async`**：同步函数不会被视为「已完成」，
   请求会**永久挂住且不报任何错**，日志里只有 `incoming request` 没有 `request completed`。
   症状看起来像性能问题或网络问题，极易被带偏。见 [`docs/落地陷阱与验收清单.md`](docs/落地陷阱与验收清单.md) §11.1。
2. **Drizzle v1.0 不接受 `schema` 配置项**：类型定义把 `schema` 显式 `Omit` 了，
   照官方文档示例写会直接类型报错。见 §2.2。
