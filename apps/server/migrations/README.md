# 迁移目录说明

执行由自研 runner 完成（`src/db/migrate.ts`），**不是** drizzle 自带的 migrator。

## 目录里有什么

| 条目                            | 是什么                               | 会被执行吗                        |
| ------------------------------- | ------------------------------------ | --------------------------------- |
| `0001_init.sql`                 | 手写的建档迁移（账户 / 会话 / 设置） | ✅                                |
| `<时间戳>_<名称>/migration.sql` | `pnpm db:generate` 产出的增量迁移    | ✅                                |
| `<时间戳>_<名称>/snapshot.json` | drizzle 的结构快照，供下次 diff 用   | ❌（runner 只读 `migration.sql`） |
| `0000_baseline/baseline.sql`    | 基线快照，见下                       | ❌（文件名不是 `migration.sql`）  |

runner 识别**两种布局**：顶层 `*.sql` 扁平文件，以及子目录内的 `migration.sql`。
按版本名升序执行 —— `0000_baseline`／`0001_init` 排在任何 `2026…` 之前。

## ⚠️ 基线目录必须命名为 `0000_baseline`（实测踩过）

`0001_init.sql` 是**手写**的，drizzle 手里没有任何结构快照。若不处理，
第一次 `pnpm db:generate` 会把**整库结构**再吐一遍（建表语句全都在），
在已有数据库上执行必然失败。

因此先用一份只含「0001 之后状态」的临时 schema 生成一次快照，再：

- 保留 `snapshot.json` → drizzle 后续 generate 只算增量；
- 把 `migration.sql` 改名 `baseline.sql` → runner 不会执行它（那批表已由 `0001_init.sql` 建好）。

**但目录名不能叫 `_baseline`。** 这个坑很隐蔽：

> drizzle-kit v1 判断「当前结构」的方式是**取 `migrations/` 下按目录名排序的最后一项**。
> ASCII 里 `_`(0x5F) **大于** `2`(0x32)，所以 `_baseline` 永远排在 `2026…` 之后、
> 永远被当成最新快照 —— 于是每次 generate 都在拿**基线**做对比，
> 生成出「把已有表再建一遍」的迁移。

症状是：生成的 SQL 里出现 `tags` / `todos` 等**早就存在**的表。
改名为 `0000_baseline` 让它排在所有时间戳目录之前，问题即消失。

> 判定方法：看新生成迁移的 `snapshot.json` 里的 `prevIds` 是否等于
> **上一个迁移**的 `id`。若指向基线，说明排序出了问题。

## 生成的 SQL 允许人工增补

`20260916011006_notes_and_search` 就是例子：前半段是 drizzle 产出，
后半段的 **FTS5 虚表与同步触发器是手写的** —— drizzle 无法声明虚拟表。

约定：增补内容必须写注释说明原因。手写部分不在 drizzle 的快照里，
因此后续 generate 不会尝试改动或删除它们。

## 新增迁移

```bash
# 1. 改 src/db/schema.ts
# 2. 生成增量 SQL
pnpm db:generate
# 3. **必看**：确认产物里没有重复建已有表（见上面的排序坑），必要时重命名目录为可读名字
# 4. 若涉及 FTS5 等 drizzle 无法表达的对象，手动追加并注释
# 5. 执行
pnpm db:migrate
```

目录名里的随机词可以随手改成可读的名字 —— 快照链靠 `snapshot.json` 里的
`id` / `prevIds`，与目录名无关（**只影响排序，所以 `0000_baseline` 不能乱改**）。

## 已应用的迁移不可修改

runner 会校验校验和：改动已应用的迁移文件会直接抛错并拒绝启动。
要改结构就新增一个迁移。
