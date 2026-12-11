# 个人工作台 · API 接口清单

> 版本：v1.0 · 更新日期：2026-09
>
> 配套文档：[`PLAN.md`](../PLAN.md) · [`数据库设计.md`](数据库设计.md) ·
> [`工程规范与交付.md`](工程规范与交付.md) · [`落地陷阱与验收清单.md`](落地陷阱与验收清单.md)
>
> 技术栈：Fastify 5 + Zod（`fastify-type-provider-zod`）· 前缀 `/api/v1`

---

## 1. 通用约定

### 1.1 响应结构

```jsonc
// 成功
{ "code": 0, "data": { /* 业务数据 */ }, "message": "ok" }

// 失败
{ "code": 1003, "data": null, "message": "任务不存在" }
```

- `code = 0` 表示成功，非 0 为业务错误码（见 §6）。
- HTTP 状态码同时保持语义化（400/401/404/409/500），**不要一律 200**，否则前端拦截器与浏览器调试都不好用。

### 1.2 统一规则

| 项       | 约定                                                                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 时间     | 请求与响应统一 **Unix 毫秒整数**（UTC）；前端负责本地化展示                                                                                                                                 |
| ID       | ULID 字符串                                                                                                                                                                                 |
| 分页     | 请求 `?page=1&pageSize=20`（`pageSize` 上限 100），响应 `{ list, total, page, pageSize }`                                                                                                   |
| 排序     | `?sort=updated_at:desc`，多字段用逗号分隔；未指定则用各模块默认排序                                                                                                                         |
| 批量     | 关联标签等小数据用 `tagIds: string[]` 整体替换，不做增量接口                                                                                                                                |
| 软删除   | `DELETE` 默认软删除，`?hard=true` 为彻底删除（仅回收站场景使用）                                                                                                                            |
| 乐观锁   | 涉及并发编辑的 `PATCH` 可携带 `expectedUpdatedAt`；不匹配返回 `409 / 1004`                                                                                                                  |
| 幂等     | 创建类接口支持 `Idempotency-Key` 请求头，服务端缓存 10 分钟结果                                                                                                                             |
| 鉴权     | 除 `/auth/login`、`/auth/setup`、`/system/health` 外全部需要有效会话。会话有两个通道：**浏览器走 httpOnly Cookie、桌面端走 `Authorization: Bearer`**（见 §2 末尾）；未登录返回 `401 / 1001` |
| 字段裁剪 | `PATCH` 语义为「只更新传入字段」；显式传 `null` 表示清空该字段                                                                                                                              |

### 1.3 会话与 Cookie

```
Set-Cookie: wb_session=<32字节随机hex>; HttpOnly; SameSite=Lax; Path=/; Max-Age=<按有效期>
```

- 库内只存 `sha256(token)`（见 `sessions.token_hash`）。
- 「记住我」勾选时 `Max-Age` 取 `settings.security.sessionDays`（7 / 30 / 0=浏览器会话）。
- **不设置 `Secure`**：本地运行是 `http://localhost`，加了会导致 Cookie 完全不生效。**桌面端同样走 127.0.0.1，保持此策略。**
- 「自动锁定」是**前端行为**（遮罩 + 需重新输入密码），复用 `POST /auth/unlock` 校验，不销毁会话。
  锁定态持久化在 `localStorage`（`wb.locked`）：**刷新页面、新标签页都不会解除**，
  多标签间用 `storage` 事件同步；解锁、登出、重新登录时清除。
  锁定期间当前视图会从 DOM 中卸载（不只是加一层遮罩）。

---

## 2. 认证与设置

| 方法  | 路径             | 说明               | 关键参数 / 响应                                                                                                                                                      |
| ----- | ---------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET   | `/auth/setup`    | 是否已初始化       | → `{ initialized }`；**无鉴权**，前端据此决定要不要进初始化页                                                                                                        |
| POST  | `/auth/setup`    | 首次初始化建账户   | `{ displayName?, password }` → `{ user, expiresAt }`；**无鉴权，仅零用户时可用**；成功即下发会话 Cookie（免二次登录）；带 `X-Client: desktop` 时响应体额外含 `token` |
| POST  | `/auth/login`    | 登录               | `{ password, rememberMe? }` → `{ user, expiresAt }`；带 `X-Client: desktop` 时额外含 `token`（见本节末尾）                                                           |
| POST  | `/auth/logout`   | 退出并销毁当前会话 | —                                                                                                                                                                    |
| GET   | `/auth/me`       | 当前用户与权限     | → `{ user, settingsSummary }`                                                                                                                                        |
| POST  | `/auth/unlock`   | 解锁（自动锁定后） | `{ password }`                                                                                                                                                       |
| PATCH | `/auth/password` | 修改密码           | `{ currentPassword, newPassword }`；成功后**销毁其他所有会话**，仅保留当前                                                                                           |
| GET   | `/settings`      | 读取全部设置       | → 按 §`settings` 表键名分组的对象                                                                                                                                    |
| PATCH | `/settings`      | 局部更新设置       | `{ appearance?: {...}, pomodoro?: {...} }`，按 key 合并                                                                                                              |

> `dashboard.offworkTime` 存本地 `HH:mm`（默认 `18:00`，小时必须补零），只表示「几点下班」这个每天重复的时刻；倒计时在前端用 `packages/core` 的纯函数按本地时区现算，不落库、不走独立接口。到点后显示「已到下班时间」，不自动顺延到次日。

> 登录失败连续 5 次后指数退避（1s → 2s → 4s…，上限 60s），失败信息统一为「密码错误」，不区分不存在/错误。

> **初始化接口的安全约束（`POST /auth/setup`）**：只在 `users` 表为空时可用，
> 账户一旦存在即永久失效（重复调用返回 `409 / 1004`）；并发请求由
> 「先算密码哈希、再进同步临界区（查数 + 插入）」保证**只有一个成功**。
> 因此暴露到局域网前，请务必先在本机完成初始化 —— 否则会留下
> 「谁先访问谁当账户」的窗口（本项目默认只监听 `127.0.0.1`）。

**会话的两个通道（浏览器 Cookie / 桌面端 Bearer）**

| 客户端 | 凭据                             | 为什么会这样                                                                                                           |
| ------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 浏览器 | httpOnly + `SameSite=Lax` Cookie | 同源；httpOnly 让脚本读不到 token，抗 XSS                                                                              |
| 桌面端 | `Authorization: Bearer <token>`  | 连远程后台是**跨源**：Cookie 要同时满足 `SameSite=None`、CORS 携带凭证与 Electron 三方 Cookie 策略，三处都可能静默失效 |

- 解析顺序：**先看 `Authorization`，命中就不再读 Cookie**。不回退是刻意的 ——
  两种凭据混用时，「这条请求以谁的身份通过」会变得难以复现。
- 明文 token 只在请求头带 `X-Client: desktop` 时随登录响应下发；**浏览器端永不返回**。
- 跨源访问需服务端显式开启 `CORS_ORIGINS`（默认关闭，见 `.env.example`），
  且**不需要** `Allow-Credentials`（token 在请求头里，不走 Cookie）。
- 决策的完整论证见 [`PLAN.md`](../PLAN.md) §3.6.2。

---

## 3. 业务模块

### 3.1 待办 `/todos`

| 方法   | 路径                | 说明                                                                                                                                             |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/todos`            | 列表。`?filter=all\|today\|important\|doing\|done`、`?priority=high\|mid\|low`、`?tagIds=`、`?q=`、`?dueBefore=`、`?includeSubtasks=false`、分页 |
| POST   | `/todos`            | 创建。`{ title, description?, priority?, dueAt?, tagIds?, parentId? }`                                                                           |
| GET    | `/todos/:id`        | 详情（含子任务与标签）                                                                                                                           |
| PATCH  | `/todos/:id`        | 更新，可传 `expectedUpdatedAt`                                                                                                                   |
| DELETE | `/todos/:id`        | 软删除（级联软删子任务）                                                                                                                         |
| POST   | `/todos/:id/toggle` | 切换完成态。完成时写入 `completed_at`；若有未完成子任务，响应带 `warning` 字段                                                                   |
| POST   | `/todos/reorder`    | 拖拽排序。`{ items: [{ id, sortOrder, parentId? }] }`                                                                                            |

### 3.0.1 标签的两份用量口径（实现时定下来的）

`GET /tags` 与 `GET /todos/stats` 的 `tagCloud` **都返回 `usageCount`，
但口径不同**，这是刻意的：

| 接口                           | 口径                                               | 谁在用                       |
| ------------------------------ | -------------------------------------------------- | ---------------------------- |
| `GET /tags`                    | **跨模块合计**（待办 + 笔记 + 收藏，排除软删实体） | 标签选择器、全局标签字典     |
| `GET /todos/stats` 的 tagCloud | **只算待办**                                       | 待办侧栏的标签云（筛选入口） |

合成的后果是具体的：全局字典里「只被笔记用过」的标签会显示用量 0（明明在用），
而待办侧栏会冒出一些点进去什么都筛不出的标签。

**实现上的一个坑（曾导致用量恒为 0）**：子查询里引用外层表的列必须显式限定
（`"tags"."id"`）。直接写列对象时 drizzle 会渲染成**不带表名的** `"id"`，
而子查询内部的 `"id"` 会先解析成子查询自己那张表的列 —— 条件永远不成立，
**且不报任何错**。这个 bug 在 `listWithUsage` 里存在了很久，
直到「加了一个会显示用量的选择器」才被照出来。
定位方式是打印生成的 SQL（`.toSQL()`）：手写同样逻辑的 SQL 结果正确，
说明问题不在思路而在渲染。

### 3.0.2 标签选择的匹配规则

服务端对标签名的唯一约束是**精确匹配**（SQLite 默认排序规则，区分大小写），
因此 `Work` 与已存在的 `work` 可以共存 —— 而两者在界面上看起来一模一样。

因此**客户端的判定刻意比服务端更宽**（忽略首尾空白与大小写），
只用于「复用已有还是新建」的选择：

- 判定更宽不会造成数据问题：宽判定只会让「复用」代替「新建」，而服务端永远接受复用
- 却能把上面那类近重复挡在界面之外

规则实现在 `packages/core/src/tag/picker.ts`，桌面端可直接复用。

### 3.1.0 子任务的三个约定（实现时定下来的）

**1. 子任务进度（`subtaskTotal` / `subtaskDone`）跟着每一条 `Todo` 返回。**
包括列表、创建、更新、切换、详情。只放列表的话，切换完一个子任务之后
父任务那一行的进度就得靠前端自己猜（或再拉一次列表），
而「自己猜」的逻辑迟早会与真实值不一致。子任务自身的这两个值恒为 0（只支持一层）。

列表用一次 `GROUP BY` 批量算（与标签的批量查询同思路），不是逐条查 ——
一页几十条就是几十次往返。

**2. `includeSubtasks` 默认 false**：列表默认只返回顶层任务。
打开它得到的是**扁平**列表（含子任务），层级关系靠 `parentId` 自辨。

**3. 父任务完成但子任务未完成时，返回 `warning` 而不是拒绝操作。**
这是正常流程，而**刻意不自动把子任务标记完成** —— 那会悄悄改掉用户没确认的数据。

### 3.1.1 `reorder` 的排序位语义（实现时定下来的）

**客户端不得把可见项重编号为 `0..n-1`。**

待办列表**始终是筛选 + 分页的**，把可见项重编号会让它们与看不见的任务
落在同一 `sortOrder` 上。撞位的后果不是报错，而是排序**不确定**：
SQLite 对相同 `sortOrder` 的行不保证顺序，表现为「清空筛选后顺序是乱的，
刷新一下又换一种乱法」。

正确做法是**只调换可见项已经占据的那些位次**：

```
库内 6 个顶层任务，sortOrder 1..6
筛选后只显示 2 号与 5 号 → 把这两个值收集起来升序排好 [2, 5]
按新顺序发回：3 号那条拿 2、1 号那条拿 5
```

位次集合没有变化，因此：不可能与看不见的任务撞位；
看不见的任务之间的相对顺序不受影响；可见项之间的新顺序完全由用户决定。
附带好处是不需要「找空隙」或引入小数（`sortOrder` 在契约里是整数）。

这套计算在 `packages/core/src/todo/reorder.ts`（纯函数，有 24 项测试），
桌面端可直接复用。

**拖拽表达的是「在我能看到的这一批里，我要它排在这里」。**
清空筛选后，被拖动的任务会停在它原来占的那个位次上，与看不见的任务交错 ——
这是对该意图最忠实的解释，也是前端在拖拽时不给「绝对位置」承诺的原因。
| GET | `/todos/stats` | 侧栏统计：`{ progress: { done, total, percent }, counts: { doing, overdue, done, today, dueSoon }, tagCloud: [...] }` |

**筛选器与设计稿 pill 的对应**

| UI pill | 参数                                    |
| ------- | --------------------------------------- |
| 全部    | `filter=all`                            |
| 今天    | `filter=today`（`due_at` 落在本地当天） |
| 重要    | `filter=important`（`priority=high`）   |
| 进行中  | `filter=doing`                          |
| 已完成  | `filter=done`                           |

### 3.2 标签 `/tags`

| 方法   | 路径        | 说明                                              |
| ------ | ----------- | ------------------------------------------------- |
| GET    | `/tags`     | 全部标签（含 `usageCount`，按用量倒序，供标签云） |
| POST   | `/tags`     | 创建（重名返回 409）                              |
| PATCH  | `/tags/:id` | 改名 / 改色                                       |
| DELETE | `/tags/:id` | 删除并解除所有关联（不删除实体）                  |

### 3.3 笔记 `/notes`

| 方法   | 路径                  | 说明                                                                                                                        |
| ------ | --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/notes`              | 列表。`?folderId=`（`root` 表示未归类）、`?tagIds=`、`?q=`、`?pinned=`、分页；**不返回 `content_md`**（列表只需 `excerpt`） |
| POST   | `/notes`              | 创建。`{ title?, folderId?, contentMd?, tagIds? }`                                                                          |
| GET    | `/notes/:id`          | 详情（含完整 `content_md` 与标签）                                                                                          |
| PATCH  | `/notes/:id`          | 保存（自动保存即走此接口）。可传 `expectedUpdatedAt` 实现冲突提示                                                           |
| DELETE | `/notes/:id`          | 软删除                                                                                                                      |
| POST   | `/notes/:id/pin`      | 置顶 / 取消置顶                                                                                                             |
| POST   | `/notes/import`       | 导入 `.md`（multipart，支持多文件）；响应 `{ imported, skipped, errors[] }`                                                 |
| GET    | `/notes/:id/export`   | 导出为 `.md`（`Content-Disposition: attachment`）                                                                           |
| GET    | `/notes/:id/versions` | 历史版本列表（v0.2 预留，落库为 `note_versions`，可后置）                                                                   |

### 3.2.1 导入 / 导出的实现约定

**已实现。** 几处定下来的细节：

**1. `.md` 只带走文档内容，不带走库内组织信息。**
导出文件里是「标题 + 时间 + 正文」，**不含**标签、置顶、所属文件夹 ——
那些属于结构化导出（`/system/export`）的职责。两条路各管一件事，
比让 `.md` 什么都塞要好（`.md` 是要能直接丢进 Obsidian 继续读的）。

**2. 往返是设计目标，所以标题进 frontmatter。**
`导出 → 再导入` 应当得到同一篇笔记。导出时把标题写进 YAML frontmatter，
导入时优先读它并把它从正文里**剥掉**。不这么做的话往返一次正文里就多一段
frontmatter，往返两次多两段 —— 用了半年才会发现正文越来越脏。

正文**不加** `# 标题`：标题已经在 frontmatter 里，再插一个 H1 会让
「导入 → 导出」变成「正文里多一行标题 → 再多一行」。

frontmatter 与正文之间那个空行在导入时被**吃掉**（它是分隔符不是正文）。
第一版没吃，往返两次的产物与一次的不相等 —— 被往返测试抓到。

**3. 标题推断的优先级**：frontmatter `title` → 正文第一个标题 → 文件名 → 兜底。

正文标题的识别**跳过围栏代码块**：` ```sh

# 安装依赖

``` ` 里那行是注释，
不跳过的话一份操作记录会被命名为「安装依赖」。

**4. 非 UTF-8 明确报错，而不是静默存成乱码。**
用严格解码（`fatal: true`）判定，而不是「宽松解码后查 U+FFFD」——
后者会误伤正文里本来就含该字符的笔记。判定用严格解码是确定的，不依赖启发式。

**5. `{ imported, skipped, errors[] }` 里 `skipped` 与 `errors` 是两件不同的事。**

- `skipped`：文件是好的，只是没内容（空文件、只有 frontmatter）→ 中性信息
- `errors`：文件有问题（不是 UTF-8、超限、读取失败）→ 警告

合成一个数组的话，界面只能统一按错误展示，于是「空文件被跳过」
会跟「编码不对」长得一样。两个数组里的 `name` 都是**原始文件名**，
用户才能对上号是哪个文件（净化后的名字可能与磁盘上看到的不一致）。

**6. 失败路径必须排空 multipart 的流。**
这是按序推进的异步迭代器：不排空的话**后面的文件全部读不到**，
而报错只指向第一个文件。`drain` 已抽到 `apps/server/src/lib/multipart.ts`
供文件与笔记两个模块共用（原先只在文件模块里私有，复制第二份必然漂移）。

**7. 单文件 2 MB / 单次 20 个文件。**
2 MB 对 Markdown 文本是很宽的余量（十万字中文约 300 KB）；
上限的意义不是省空间，而是**不让一个误选的文件把内存打满**。

**自动保存契约**：前端防抖 800ms 调用 `PATCH`；服务端更新 `updated_at` 并同步 `search_index`；
若返回 `409 / 1004`（他人或另一标签页已改），前端弹出「保留本地 / 用云端」二选一，不做静默覆盖。

### 3.4 笔记目录 `/note-folders`

标准 CRUD：`GET /note-folders`（返回树形）、`POST`、`PATCH /:id`、`DELETE /:id`。
删除文件夹时其笔记 **移动到父级**（而非一并删除），响应返回受影响的笔记数。

### 3.5 收藏 `/bookmarks`

| 方法   | 路径                        | 说明                                                                                                                                                                                                             |
| ------ | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/bookmarks`                | `?categoryId=`、`?tagIds=`、`?starred=`、`?q=`、分页                                                                                                                                                             |
| POST   | `/bookmarks`                | 创建。`{ url, title?, description?, categoryId?, tagIds? }`；`url_key` 重复返回 409                                                                                                                              |
| PATCH  | `/bookmarks/:id`            | 更新                                                                                                                                                                                                             |
| DELETE | `/bookmarks/:id`            | 软删除                                                                                                                                                                                                           |
| POST   | `/bookmarks/:id/star`       | 星标切换                                                                                                                                                                                                         |
| POST   | `/bookmarks/fetch-meta`     | **预抓取**（不落库），用于「新建收藏」表单预填。`{ url }` → `{ title, description, domain, faviconUrl }`                                                                                                         |
| POST   | `/bookmarks/:id/fetch-meta` | **刷新**并写库，用于修正失效信息                                                                                                                                                                                 |
| POST   | `/bookmarks/import`         | **批量导入**（浏览器书签 HTML 的前端解析结果）。`{ items: [{ url, title?, folder? }], categoryId?, folderAsCategory? }` → `{ imported, duplicates, invalid, categoriesCreated }`；单条失败只计数跳过，不抓元数据 |
| GET    | `/bookmarks/export`         | **导出全部**为 Netscape 书签 HTML（浏览器可直接导入）。→ `{ content, count }`；分类映射为文件夹，未分类放顶层                                                                                                    |

> 抓取安全：仅允许 `http/https`；禁止解析到内网/回环地址（SSRF 防护，见 `docs/工程规范与交付.md` §5）；
> 超时 8s、响应体上限 512 KB、只读 `<head>`；抓取失败不阻塞收藏创建，`meta_status='failed'`。

### 3.6 收藏分类 `/bookmark-categories`

标准 CRUD。删除分类时其下收藏归入「未分类」（`category_id` 置 NULL）。

### 3.7 文件 `/files`

| 方法   | 路径                      | 说明                                                                                                              |
| ------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| GET    | `/files`                  | `?folderId=`、`?ext=`、`?starred=`、`?q=`、`?sort=created_at:desc`、分页                                          |
| POST   | `/files`                  | 上传（`multipart/form-data`，字段名 `files`，支持多文件）。响应 `{ succeeded[], failed[] }`，单文件失败不影响其他 |
| PATCH  | `/files/:id`              | 重命名 / 移动文件夹 / 改分类                                                                                      |
| DELETE | `/files/:id`              | 软删除（物理文件延迟清理，见下）                                                                                  |
| POST   | `/files/:id/star`         | 星标切换                                                                                                          |
| GET    | `/files/:id/raw`          | 鉴权读取文件流。`?disposition=inline\|attachment`，支持 `Range` 请求（图片/PDF 预览需要）                         |
| GET    | `/files/storage-overview` | 存储概览：总量、按分类/类型占比（对应设计稿「存储概览」条）                                                       |
| GET    | `/files/trash`            | 回收站列表：`?q=`、分页，按删除时间倒序，条目含 `deletedAt`                                                       |
| POST   | `/files/trash/empty`      | 清空回收站，响应 `{ removed, freedBytes }`                                                                        |
| POST   | `/files/:id/restore`      | 从回收站恢复（磁盘文件已丢失时拒绝，记录保留在回收站）                                                            |
| DELETE | `/files/:id/purge`        | 彻底删除单个（磁盘与记录一起删，不可恢复）                                                                        |

**上传约束**：单文件 ≤ 200 MB；扩展名白名单（图片 / 文档 / 压缩包 / 代码文本四类）；MIME 以**嗅探结果**为准而非客户端声明；落盘用 `YYYY/MM/<ulid>.<ext>`，原始文件名只存库（防路径穿越）。
**物理删除**：软删除后文件仍保留 7 天（回收站语义，界面入口在「存储概览 → 回收站」），由 `pnpm gc:files` 清理，避免误删即丢。

### 3.8 文件文件夹 `/file-folders`

标准 CRUD，额外支持 `isStarred`（设计稿「快捷文件夹」）与 `autoRule: 'month'`（自动按月归档）。

### 3.9 番茄钟 `/pomodoro`

| 方法  | 路径                     | 说明                                                                                                        |
| ----- | ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| GET   | `/pomodoro/sessions`     | `?date=2026-09-15` 或 `?from=&to=`；默认返回今日                                                            |
| POST  | `/pomodoro/sessions`     | 创建会话（阶段开始时）。`{ todoId?, phase, plannedSeconds, startedAt, taskLabel? }`                         |
| PATCH | `/pomodoro/sessions/:id` | 更新（结束时）。`{ endedAt, actualSeconds, completed, interrupted }`                                        |
| GET   | `/pomodoro/stats`        | `?range=today\|week\|month` → `{ doneCount, focusSeconds, completionRate, streakDays, byDay[], records[] }` |
| GET   | `/pomodoro/weekly`       | 仪表盘卡片：`{ seconds, previousSeconds, deltaPercent, days[] }`，**固定 7 项且已补零**                     |

> **计时状态在客户端**（刷新可恢复，见 `settings.pomodoro.runningSession`），服务端只做「会话记账」。
> 这样即使服务重启或网络中断，计时也不会错乱 —— 这也是不用服务端定时器的原因。

### 3.9.1 今日心情 `/moods`

| 方法 | 路径           | 说明                                                                                  |
| ---- | -------------- | ------------------------------------------------------------------------------------- |
| GET  | `/moods/today` | 服务端本地日期对应的记录；未记录返回 `null`                                           |
| GET  | `/moods`       | `?from=&to=&limit=30`，按本地日期倒序；`limit` 最大 100                               |
| GET  | `/moods/:date` | 指定日期 `YYYY-MM-DD` 的一条记录；未记录返回 `null`                                   |
| POST | `/moods`       | `{ date, mood, note? }` 保存心情；**同一天覆盖**，`mood` 取 `great/good/okay/low/bad` |

> `date` 是 `YYYY-MM-DD` 本地日期，不是 UTC 日期；前端按本地时区生成，服务端只校验格式与档位。
> 重复保存保留原 `id` 与 `createdAt`，只更新 `mood` / `note` / `updatedAt`。

### 3.9.2 日程 `/schedules`

**鉴权**：与其余业务接口一致，全部需要有效会话（浏览器 Cookie / 桌面端 Bearer），未登录返回 `401 / 1001`。

| 方法   | 路径             | 说明                                                                                 |
| ------ | ---------------- | ------------------------------------------------------------------------------------ |
| GET    | `/schedules`     | `?from=&to=&limit=50`，按本地日期倒序、同一天按开始时刻升序；`limit` 最大 100        |
| GET    | `/schedules/:id` | 取单条日程；不存在返回 `404`                                                         |
| POST   | `/schedules`     | `{ title, date, startTime?, endTime?, note?, type? }` 新建                           |
| PATCH  | `/schedules/:id` | `{ title?, date?, startTime?, endTime?, note?, type? }` 局部更新，未提交字段保持原值 |
| DELETE | `/schedules/:id` | 删除；不存在返回 `404`                                                               |

**字段约定**：

- `id` 为服务端生成的 ULID；`title` 为 1~100 字；`note` 不超过 1000 字（默认空串）；`createdAt` / `updatedAt` 为毫秒时间戳。
- `type` 是日程类型，枚举 `work | meeting | personal | reminder | info | important | other`，默认 `other`；`PATCH` 可单独修改它，不影响其它字段。枚举值、文案、色调与日历标记色由 `@workbench/shared` 的 `SCHEDULE_TYPES` / `SCHEDULE_TYPE_LABELS` / `SCHEDULE_TYPE_TONES` / `SCHEDULE_TYPE_COLORS` 统一定义；历史数据中若出现枚举外的值，DTO 读取时回落为 `other`。
- `date` 是 `YYYY-MM-DD` **本地日期**，不是 UTC 日期；必须是真实存在的日期。
- `startTime` / `endTime` 是本地 24 小时制 `HH:mm`（小时补零，00:00 ~ 23:59）或 `null`；两者都为 `null` 表示全天日程。
- 服务端只校验格式与先后关系，不把 `HH:mm` 转成绝对时间戳：有结束必须有开始，结束必须晚于开始（相等也算非法）。
- 日期不存在、时刻格式错误、时间窗非法、`type` 不在上述枚举内或 id 参数不是非空字符串，均返回 `400`。

### 3.10 系统与备份 `/system`

| 方法 | 路径                 | 说明                                                                                          |
| ---- | -------------------- | --------------------------------------------------------------------------------------------- |
| GET  | `/system/info`       | 路径、运行环境、AI Key **掩码**、各类存储占用、**自动备份调度状态**                           |
| GET  | `/system/backups`    | 备份列表（按时间倒序；**不解析每个包的 manifest**，那要逐个解包，代价太高）                   |
| POST | `/system/backup`     | 立即执行一次备份；顺带按 `backup.keepCount` 清理旧份                                          |
| POST | `/system/reveal`     | 在文件管理器中打开某个目录。**入参是枚举名而不是路径**（`dataDir`/`uploadsDir`/`backupsDir`） |
| POST | `/system/reset-data` | **清空全部业务数据**。需 `{ confirm: '清空' }`；执行前强制备份一次                            |

> **自动备份的调度**：服务端每 30 分钟检查一次「距上次备份是否已超过频率间隔」。
> 用「距上次」而不是「每天几点」—— 这是本地应用，机器不保证在某个时刻是开着的，
> 固定时刻的话那一刻关机就永远轮不到备份。
> 判断依据取自**最新备份文件的 mtime**，而不是另存一个 `backup.lastRunAt`：
> 存时间戳会出现「记录说备过、文件却被删了」的不一致，而那种情况恰恰应该重新备份。
> 启动后延迟 1 分钟首次检查，避免与迁移、首屏争 IO。
>
> **`/system/reveal` 为什么只收枚举名**：若接受任意路径，它就成了
> 「让服务端在用户机器上打开任何目录」的入口。换成枚举后，能打开的范围
> 由服务端的一张映射表固定，前端无法扩大它。
>
> **`/system/reset-data` 的三重保护**（缺一不可）：
>
> 1. 强制先备份，**备份失败就中止** —— 没有退路的清空不可接受；
> 2. 表白名单，`users` / `sessions` / `settings` 不在其中 ——
>    清空数据不该把用户锁在门外（那样只能去改数据库才能重新登录）；
> 3. 整体一个事务，中途失败全部回滚。
>
> **刻意不提供「从备份恢复」的接口**：恢复要求进程处于只读或停止状态
> （否则新旧数据会在同一个连接里打架），且覆盖线上库不可逆。
> 它有明确的命令行流程（见数据库设计 §6.3），不该被做成一个误触就生效的按钮。

### 3.11 仪表盘 `/dashboard`

| 方法  | 路径                 | 说明                                                       |
| ----- | -------------------- | ---------------------------------------------------------- |
| GET   | `/dashboard/summary` | **一次请求聚合首页全部卡片数据**（避免 6 个卡片 6 个请求） |
| GET   | `/dashboard/widgets` | 卡片布局与显隐                                             |
| PATCH | `/dashboard/widgets` | 更新布局（拖拽排序后保存）                                 |

```jsonc
// GET /dashboard/summary 响应
{
  "greeting": { "period": "morning", "todoCount": 3, "dueSoonCount": 2 },
  "clock": { "serverTime": 1789000000000 },
  "calendar": { "month": "2026-09", "daysWithEvents": [1, 5, 12, 15] },
  "todayTodos": { "total": 5, "done": 2, "items": [/* 最多 4 条 */] },
  "recentNotes": { "total": 128, "items": [/* 3 条 */] },
  "starredBookmarks": [/* 4 条 */],
  "weekFocus": { "hours": 23.5, "deltaPercent": 12, "days": [/* 7 天 */] },
}
```

### 3.11 数据看板 `/stats`

| 方法 | 路径                       | 说明                                                                                                      |
| ---- | -------------------------- | --------------------------------------------------------------------------------------------------------- |
| GET  | `/stats/overview`          | `?range=week\|month\|year` → 4 张统计卡（专注时长 / 完成待办 / 新增笔记 / 连续专注，均含 `deltaPercent`） |
| GET  | `/stats/focus-daily`       | 每日专注时长柱状图 `?days=7`                                                                              |
| GET  | `/stats/todo-completion`   | 完成率环形 + 准时/逾期/进行中明细                                                                         |
| GET  | `/stats/time-distribution` | 按标签分类的时间分布                                                                                      |
| GET  | `/stats/focus-heatmap`     | `?weeks=14` → `[{ date, level: 0..4, seconds }]`                                                          |
| GET  | `/stats/export.csv`        | 导出统计明细 CSV                                                                                          |

> 全部走 `packages/core/src/stats/` 的纯函数聚合，服务层只负责取数与组装。
>
> **已实现。** 实现时有两处需要说明的决定：
>
> **1. 区间用滚动窗口，不是自然周/月。**
> 端点参数仍是 `week|month|year`，但语义是**最近 7 / 30 / 365 天**，
> 界面上也如实写成「近 7 天 / 近 30 天 / 近一年」而不是设计稿的「本周 / 本月 / 本年」。
> 原因是自然周在**周一**只有一天数据、而对比期是完整的上周 ——
> 于是每周一打开看板，四张卡片全是跌幅，而用户其实什么也没做错。
> 这也与 `/pomodoro/stats`（那边也是「最近 7 天」）口径一致。
>
> **2. 导出的 CSV 是逐日明细**（日期 / 专注秒数 / 专注小时 / 番茄数 /
> 完成任务数与标题 / 新增笔记数与标题），不是四个汇总数字。
> 汇总在界面上已经能看到，导出的价值在于「自己能再算一遍」。
> 其中任务与笔记的**标题是用户可控文本**，因此必须做公式注入防护 ——
> `=` / `+` / `-` / `@` 开头的字段会被加前置单引号，否则在 Excel 里打开
> 会变成一个可点的钓鱼链接。另外响应带 UTF-8 BOM，否则中文是乱码。

#### 3.11.1 统计口径（实现时固定下来的）

| 指标           | 口径                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| 完成率的分母   | **区间内创建**的任务（不是「区间内完成 ÷ 全部任务」）                                                               |
| 准时完成       | 完成时间 ≤ 到期时间；**没有到期时间算准时**（不能因为没设期限就记逾期）                                             |
| 逾期 / 进行中  | **当前存量**，不受区间限制 —— 卡片上必须标注这一点，否则两个数字看着对不上                                          |
| 连续专注的变化 | **天数差**（`▲ 2 天`），不是百分比 —— 从 3 天到 5 天是 +67%，但人不这么理解习惯                                     |
| 上期为 0       | 不编百分比（变化率是无穷大）：本期有值显示「▲ 新增」，两者都为 0 才返回 `null`（不显示角标）                        |
| 热力图分级     | **固定绝对阈值**（0 / 30min / 1h / 2h），不是分位数 —— 分位数会让同一份数据在不同时间显示成不同颜色，图例也无法标注 |
| 多标签任务     | 只归入它的**第一个**标签（按标签创建顺序）：重复计入会让占比之和超过 100%                                           |

#### 3.11.2 一个被测试抓出来的错误认知

我第一版的 CSV 注入测试断言「导出里应当出现 `'=1+1`」，它**失败了**。原因是我把
「每个标题各自防护」和「整个字段防护」搞混了：

同一列的多条记录会用 `/` 拼成**一个**字段，而 Excel 只对**整个字段**
以 `=` 开头的情况求值。所以只要第一条不是公式，后面的公式就无害。
（当前实现是对的，错的是我的断言。）

改法是用**确定性的输入**验证：本测试文件里只有一条笔记，
因此「新增笔记」列的字段必定以它开头 —— 那才是「首字符是公式」的真实入口。

### 3.12 全局搜索 `/search`

| 方法 | 路径      | 说明                                         |
| ---- | --------- | -------------------------------------------- |
| GET  | `/search` | `?q=&types=note,todo,bookmark,file&limit=20` |

```jsonc
{
  "query": "玻璃",
  "groups": [
    {
      "type": "note",
      "total": 3,
      "items": [
        {
          "id": "...",
          "title": "...",
          "snippet": "…核心是<b>玻璃</b>拟态…",
          "updatedAt": 1789000000000,
        },
      ],
    },
  ],
  "tookMs": 4,
}
```

- 查询词经 CJK 逐字切分后以 FTS5 短语匹配（见 `数据库设计.md` §3.2）。
- `snippet` 用 FTS5 的 `snippet()` 函数直接产出，前端高亮 `<b>` 标签。

> **实现进度**：会话管理、`/ai/chat`（SSE）、`/ai/chat/abort`、`/ai/models`、导出**已实现**；
> `POST /ai/tools/invocations/:id/confirm` **尚未实现** ——
> **已实现。** 工具注册表在 `apps/server/src/lib/ai/tools.ts`，
> 执行与状态机在 `apps/server/src/services/ai-tool.service.ts`。
> 实现时补了一条原表里没写的端点：`POST /ai/tools/invocations/:id/undo`
> （§5.3 第 3 条要求可撤销，但端点表漏了）。
> 当前**不向模型授予任何工具**，因此也不会产生工具调用。
>
> 安全设计见 `docs/AI模块威胁模型.md`（先于实现写成）。

### 3.13 AI 助手 `/ai`

| 方法   | 路径                                | 说明                                                                                                                                                        |
| ------ | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/ai/sessions`                      | 会话列表，按 `updated_at` 倒序；`?q=` 搜索；`?cursor=` 游标分页（会话数可能较多）                                                                           |
| POST   | `/ai/sessions`                      | 新建会话                                                                                                                                                    |
| PATCH  | `/ai/sessions/:id`                  | 重命名                                                                                                                                                      |
| DELETE | `/ai/sessions/:id`                  | 软删除                                                                                                                                                      |
| GET    | `/ai/sessions/:id/messages`         | 历史消息（含 `tool_calls` 与 `status`）                                                                                                                     |
| POST   | `/ai/chat`                          | **SSE** 发送消息并流式接收（见 §4）                                                                                                                         |
| POST   | `/ai/chat/abort`                    | 中断生成。`{ messageId }`                                                                                                                                   |
| POST   | `/ai/models`                        | 拉取供应商模型列表（设置页「获取模型」）。`{ provider, baseUrl?, apiKey }` → `{ models: string[] }`；走服务端代理，Key 不回传前端，上游错误只映射成自有文案 |
| POST   | `/ai/sessions/:id/export`           | 导出对话为 Markdown                                                                                                                                         |
| POST   | `/ai/tools/invocations/:id/confirm` | 确认 / 拒绝写操作。`{ approve: boolean }`                                                                                                                   |
| GET    | `/ai/tools/invocations`             | `?status=pending` 待确认列表                                                                                                                                |
| GET    | `/ai/web-approvals`                 | `?sessionId=` 已允许读取的地址（设置页展示 + 撤销）                                                                                                         |
| DELETE | `/ai/web-approvals/:id`             | 撤销一条授权；撤销后同一个地址重新询问                                                                                                                      |
| POST   | `/ai/test-connection`               | 测试 API Key 连通性（服务端发起一次最小请求）                                                                                                               |

### 3.14 通知 `/notifications`

| 方法   | 路径                          | 说明                                                       |
| ------ | ----------------------------- | ---------------------------------------------------------- |
| GET    | `/notifications`              | 列表。`?type=`、`?isRead=`、分页；默认按 `created_at` 倒序 |
| GET    | `/notifications/unread-count` | 未读数（顶栏红点轮询，建议 30s 间隔）                      |
| GET    | `/notifications/summary`      | 右侧「未读概览」卡片：按类型分组的未读数                   |
| PATCH  | `/notifications/:id/read`     | 单条已读                                                   |
| POST   | `/notifications/read-all`     | 全部已读                                                   |
| DELETE | `/notifications/:id`          | 删除单条                                                   |
| DELETE | `/notifications`              | 清空全部（设计稿「清空」按钮）                             |

> 通知的产生时机与幂等去重规则见 [`数据库设计.md`](数据库设计.md) §2.10。
> `pomodoro_end` 由前端在阶段结束时调用 `POST /notifications` 写入 —— **计时在前端，服务端只记账**。
>
> **已实现。** 补充几处实现时定下来的细节：
>
> **1. 筛选页签的计数是「总量」，概览卡的是「未读数」。**
> `GET /notifications/summary` 的每个分组同时给 `total` 与 `unread`。
> 只给其中一个的话，另一处就得靠前端在**当前页**的数据里数数 ——
> 翻页之后那个数字就错了。设计稿里「全部 8 / 待办 3 / 番茄钟 2 / 系统 3」
> 说明页签用的是总量。
>
> **2. `type` 与 `group` 同时传时取交集**，不是后者覆盖前者。
> 这样「待办」页签可以再叠一个细分筛选，不必为每个组合各加一个页签。
>
> **3. 重复标记已读返回 200 而不是 409。**
> 用户双击、或两个标签页各点一次都是正常操作，报错只会让人以为功能坏了。
> 仓储层用「`is_read = 0` 条件更新」保证 `read_at` **不被刷新** ——
> 「什么时候读的」应该保持第一次的时间，否则列表上「刚读过」的排序会乱跳。
>
> **4. `POST /notifications/read-all` 也带 `is_read = 0` 条件**：把已读的
> `read_at` 一并刷成现在，等于把「历史阅读时间」这个信息抹掉。
>
> **5. 通知内容里的标题与正文是用户可控的**（待办标题会进正文），
> 因此长度卡住了上限（标题 200 / 正文 1000）—— 它们会被原样存下并展示。

### 3.15 系统与备份 `/system`

| 方法 | 路径                      | 说明                                                                          |
| ---- | ------------------------- | ----------------------------------------------------------------------------- |
| GET  | `/system/health`          | 健康检查（**无需鉴权**，供桌面端主进程探活）                                  |
| GET  | `/system/info`            | 版本号、技术栈、数据量（供设置页「关于」分区）                                |
| GET  | `/system/storage`         | 存储概览：数据库 / 附件 / 备份各自占用                                        |
| GET  | `/system/backups`         | 备份列表（文件名、大小、时间、manifest 摘要）                                 |
| POST | `/system/backup`          | 立即备份（`VACUUM INTO` + 打包 zip）                                          |
| POST | `/system/restore`         | 恢复（危险操作，需二次确认参数；先校验 manifest 校验和）                      |
| GET  | `/system/export?modules=` | 导出结构化 JSON（`notes,todos,bookmarks,files`）                              |
| POST | `/system/wipe`            | 清空业务数据（需 `confirmText`；**执行前强制自动备份一次**并返回备份文件名）  |
| POST | `/logs`                   | 前端错误上报（限流 + 去重，见 [`工程规范与交付.md`](工程规范与交付.md) §4.1） |

---

## 4. SSE 流式规范

### 4.1 请求

```
POST /api/v1/ai/chat
Content-Type: application/json
Accept: text/event-stream

{ "sessionId": "01J...", "content": "帮我创建一个待办", "regenerate": false }
```

### 4.2 事件序列

```
event: meta
data: {"userMessageId":"01J..u","assistantMessageId":"01J..a","model":"deepseek-chat"}

event: reasoning          # 仅推理型模型，可折叠展示
data: {"text":"用户想创建任务…"}

event: delta
data: {"text":"好的，我"}

event: delta
data: {"text":"准备创建一个待办。"}

event: tool_call
data: {"invocationId":"01J..t","name":"create_todo","arguments":{"title":"评审交互稿","priority":"high"},"requiresConfirm":true}

event: done
data: {"messageId":"01J..a","finishReason":"tool_pending","usage":{"prompt":412,"completion":86}}
```

```
# 异常
event: error
data: {"code":4000,"message":"上游模型服务超时","retryable":true}
```

### 4.3 实现要点

| 项       | 要求                                                                                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 响应头   | `Content-Type: text/event-stream`、`Cache-Control: no-cache, no-transform`、`X-Accel-Buffering: no`                                          |
| 心跳     | 每 15s 发送注释行 `: ping`，防止中间层断连                                                                                                   |
| 中断     | 客户端 `AbortController.abort()` → 服务端监听 `reply.raw` 的 `close` → 中止上游 `fetch`（`AbortSignal`），并把该消息 `status` 置为 `aborted` |
| 落库时机 | 流式过程中**按 1s 节流写入** `content`，`done` 时最终写入，避免进程崩溃丢整段回复                                                            |
| 超时     | 首字节 30s、单次请求总时长 300s                                                                                                              |
| 重连     | **不做自动重连**（对话流重放语义复杂且无必要），前端提示「生成已中断」并提供「重新生成」                                                     |
| 压缩     | 该路由禁用 gzip（Fastify 的 compression 插件需排除 `text/event-stream`），否则流式被缓冲                                                     |

> **不要用 WebSocket**：单向流式用 SSE 足够，且 SSE 原生支持断线语义、无需额外握手与心跳协议、可复用 Cookie 鉴权。

---

## 5. AI 工具调用（function calling）

### 5.1 工具清单

| 工具名            | 说明                                                | 类型 | 是否需要确认 |
| ----------------- | --------------------------------------------------- | ---- | ------------ |
| `search_all`      | 跨笔记/待办/收藏/文件全局搜索                       | 读   | 否           |
| `search_notes`    | 按关键词检索笔记正文                                | 读   | 否           |
| `get_note`        | 读取指定笔记全文                                    | 读   | 否           |
| `list_todos`      | 按状态/优先级/到期查询待办                          | 读   | 否           |
| `get_stats`       | 获取指定区间的统计摘要                              | 读   | 否           |
| `fetch_url`       | 读取**指定网址**的网页正文（需开启 `ai.webSearch`） | 读   | 否           |
| `create_todo`     | 创建待办                                            | 写   | **是**       |
| `update_todo`     | 修改待办标题/优先级/截止/状态                       | 写   | **是**       |
| `complete_todo`   | 标记待办完成                                        | 写   | **是**       |
| `create_note`     | 创建笔记                                            | 写   | **是**       |
| `append_note`     | 追加内容到已有笔记                                  | 写   | **是**       |
| `create_bookmark` | 新建收藏                                            | 写   | **是**       |

### 5.2 执行流程

```
模型返回 tool_call
   ↓
读工具 → 服务端直接执行 → 结果回灌模型 → 继续生成
写工具 → 落 tool_invocations(status='pending') → SSE 推送 tool_call 事件
   ↓
前端渲染「确认卡片」（展示工具名 + 参数 + 影响范围）
   ↓
POST /ai/tools/invocations/:id/confirm { approve }
   ↓
approve=true  → 执行 → status='executed'，写 undo_payload
              → SSE tool_result(ok=true) → 同一连接继续生成
approve=false → status='rejected' → SSE tool_result(ok=false) → 同样继续生成
              （让模型有机会回应「好的，那就不创建了」，而不是把对话晾在那里）
```

**实现时的两点补充：**

1. **读工具在服务端直接执行，同一条连接内继续生成**（最多 5 轮）。
   用户问「我有哪些待办」时不需要点两次。
2. **`tool_result` 是新增的事件名**（原表只有 `meta/reasoning/delta/tool_call/done/error`）。
   界面靠它把卡片从「待确认」改成「已执行」并给出撤销入口 ——
   靠正文里的文字去推测状态是不可靠的。

### 5.3 硬性约束

> **批准会被记住，但只按「确切地址」**：同一个会话里重复读取**同一个地址**
> 不再询问（避免模型追问时反复点确认）。**同域名的另一个地址仍会询问** ——
> 这不是保守，而是必要的：任何站点的开放重定向或回显参数的端点都能当外泄出口，
> 按域名记忆会让一次批准永久打开一条通道。详见威胁模型 §3.2。
>
> **`fetch_url` 为什么是「读」却需要确认**：它会按模型给的地址向外发一次请求，
> 而那个地址完全在模型的输出里、可以被注入内容影响 ——
> 于是它成为一条**数据外泄通道**（`?d=<对话内容>`）。
> SSRF 防护对此无效（攻击者的站点是正常公网地址）。
> 唯一的控制点是「请求发出之前让用户看到地址并点头」，
> 因此卡片把域名前置、并不折叠地显示完整网址。
>
> **关于 `fetch_url` 与「联网检索」的区别**：`fetch_url` 读取的是一个**确切地址**，
> 不是关键词搜索。真正的搜索需要一个搜索服务商（Key + 配置位），项目里都没有，
> 因此**没有实现**，而不是用一个抓取第三方搜索页面的实现凑数 ——
> 那类实现依赖对方页面结构，随时会静默失效。
>
> 实现后补充的两条（都是上面几条的直接推论）：
>
> - **确认接口只接受一个 id，不接受前端回传的参数。** 否则前端可以在用户
>   看过摘要之后把参数换掉 —— 经典的 TOCTOU。卡片上显示的摘要由服务端
>   用**已校验的参数**生成，与最终执行的必然是同一份。
> - **历史里不能出现悬空的 `tool_call`。** 用户忽略确认框、直接发下一条消息时，
>   历史会变成 `assistant(tool_calls)` 紧跟 `user`，上游直接 400。
>   因此每轮生成开始前先把未处理的调用如实作废（默认拒绝，而不是当作确认）。

1. **写操作永不由模型直接落库**，必须经过显式的 `pending → confirmed` 状态机。
2. **参数二次校验**：模型给的参数先过 Zod schema，再进 service 层 —— 不信任模型输出（例如 `dueAt` 必须是合法时间戳、`priority` 必须在枚举内）。
3. **可撤销**：`undo_payload` 记录创建的实体 ID，前端确认卡片在 10s 内提供「撤销」；撤销即软删除该实体。
4. **单轮工具调用上限 5 次**，超出直接结束生成并提示，防止模型循环调用。
5. **系统提示词**中明确：不得编造用户数据；查询类问题先调用工具再回答；回答中引用笔记时给出笔记标题。

---

## 6. 错误码表

| code | HTTP | 含义                                   | 前端处理                       |
| ---- | ---- | -------------------------------------- | ------------------------------ |
| 0    | 200  | 成功                                   | —                              |
| 1000 | 400  | 参数校验失败（`data` 含 Zod 错误详情） | 字段级红字提示                 |
| 1001 | 401  | 未登录 / 会话失效                      | 跳登录页，保留 `redirect`      |
| 1002 | 403  | 无权限（预留多用户）                   | Toast                          |
| 1006 | 401  | 密码不正确（登录 / 解锁 / 改密校验）   | 留在原地下重试，**不回登录页** |
| 1003 | 404  | 资源不存在（或已软删除）               | Toast + 刷新列表               |
| 1004 | 409  | 冲突：乐观锁失败 / 重名 / URL 重复     | 冲突场景专用交互（见 §3.3）    |
| 1005 | 429  | 请求过于频繁                           | 退避重试提示                   |
| 2000 | 500  | 数据库错误                             | Toast「本地数据异常」，写日志  |
| 3000 | 400  | 文件类型不在白名单                     | 上传列表中标记失败项           |
| 3001 | 413  | 文件超过大小限制                       | 同上                           |
| 3002 | 502  | 网页元数据抓取失败                     | 允许手填，不阻塞               |
| 3003 | 400  | 目标地址不被允许（内网/回环）          | Toast                          |
| 4000 | 502  | AI 上游错误                            | 保留已生成内容 + 「重新生成」  |
| 4001 | 500  | 未配置 AI API Key                      | 引导至设置 → AI 助手分区       |
| 4002 | 429  | AI 调用超限                            | Toast                          |
| 4003 | 409  | 工具调用被用户拒绝                     | 正常流程，非错误展示           |
| 5000 | 500  | 备份 / 恢复失败                        | 展示失败原因与日志位置         |
| 5001 | 400  | 备份包校验失败                         | 拒绝覆盖，提示重选文件         |

> 错误响应中**禁止**返回堆栈与 SQL 原文；详细信息只写服务端日志，通过 `traceId` 关联（响应头 `X-Trace-Id`）。

### 6.1 两条实现侧约定（实践中踩出来的）

**1. 密码错误必须用 1006，不能用 1001。**
锁屏界面需要区分「密码不对」（留在锁屏重试）与「会话已失效」（回登录页）。
两者都返回 1001 时，界面只能靠匹配 message 文案来分辨 —— 而这正是本文件开头禁止的做法。
注意登录接口对「用户不存在」与「密码不对」返回**同一个** 1006，
避免通过错误码枚举出用户是否存在。

**2. 声明了 `application/json` 但 body 为空的请求按 `{}` 处理。**
本服务有一批天然无请求体的 POST（`/auth/logout`、`/todos/:id/toggle` 等）。
Fastify 默认会回 400 `Body cannot be empty...`，而 curl、Postman 等客户端发 POST 时
**会默认带上 Content-Type**，导致这些接口在手工调试时全部不可用。
空 body 一律当作 `{}`：无请求体的接口正常工作，需要字段的接口则走 Zod 校验、
返回字段级错误（1000）——比一句「body 不能为空」有用得多。

> 另：4xx 且非 401 的异常统一映射为 **1000**，不再落进 2000。
> 曾因把 Fastify 的请求格式错误映射成 2000（本地数据异常），
> 把一个请求问题排查成了数据库问题。

---

## 7. 静态资源与开发期代理

| 场景           | 方案                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ |
| 文件读取       | **不用静态目录挂载**，统一走 `GET /files/:id/raw` 鉴权读取（否则任何人知道路径即可下载）   |
| 头像 / favicon | 直接由外部 URL 加载（favicon 允许直连原站），失败时前端降级为首字母色块                    |
| 开发期         | Vite `server.proxy` 把 `/api` 转发到 `http://127.0.0.1:3000`，前端不写死后端地址           |
| 生产（Web）    | Fastify 挂载 `@fastify/static` 托管前端构建产物，单端口访问，无跨域问题                    |
| 桌面端         | 后端监听 `127.0.0.1:<随机空闲端口>`，Electron 窗口加载该地址；端口通过启动参数传入渲染进程 |

> **端口约定**：本项目后端固定使用 **3000**。注意本机 8080 是其他项目的进程，与本项目无关，排查时不要动。
