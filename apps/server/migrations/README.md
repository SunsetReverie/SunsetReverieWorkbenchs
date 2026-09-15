# 迁移目录说明

执行由自研 runner 完成（`src/db/migrate.ts`），**不是** drizzle 自带的 migrator。

## 目录里有什么

| 条目                            | 是什么                               | 会被执行吗                        |
| ------------------------------- | ------------------------------------ | --------------------------------- |
| `0001_init.sql`                 | 手写的建档迁移（账户 / 会话 / 设置） | ✅                                |
| `<时间戳>_<名称>/migration.sql` | `pnpm db:generate` 产出的增量迁移    | ✅                                |
| `<时间戳>_<名称>/snapshot.json` | drizzle 的结构快照，供下次 diff 用   | ❌（runner 只读 `migration.sql`） |
| `_baseline/baseline.sql`        | 基线快照，见下                       | ❌（文件名不是 `migration.sql`）  |

runner 识别**两种布局**：顶层 `*.sql` 扁平文件，以及子目录内的 `migration.sql`。
按版本名升序执行 —— `0001_init` 排在任何 `2026…` 之前（`'0' < '2'`）。

## 为什么有 `_baseline/`

`0001_init.sql` 是**手写**的，drizzle 手里没有任何结构快照。若不处理，
第一次 `pnpm db:generate` 会把**整库结构**再吐一遍（建表语句全都在），
在已有数据库上执行必然失败。

所以先用一份只含「0001 之后状态」的临时 schema 生成一次快照，
再删掉它产出的 SQL、把目录改名为 `_baseline/`：

- 保留 `snapshot.json` → drizzle 后续 generate 只算增量；
- 把 `migration.sql` 改成 `baseline.sql` → runner 不会执行它（那批表已由 `0001_init.sql` 建好）。

> ⚠️ **不要删除 `_baseline/snapshot.json`**，否则下次 generate 又会吐出整库。
> ⚠️ 也不要把它改回 `migration.sql` —— 会在新库上重复建表而失败。

## 新增迁移

```bash
# 1. 改 src/db/schema.ts
# 2. 生成增量 SQL
pnpm db:generate
# 3. 看一眼产出的 SQL（确认没有意外的 DROP / 整表重建），必要时重命名目录为有意义的名字
# 4. 执行
pnpm db:migrate
```

drizzle-kit v1 RC 不再支持 `prefix: 'index'` 之类的命名选项，只会产出
`<时间戳>_<随机词>/migration.sql`。因此**目录名里的随机词可以随手改成可读的名字**
（快照链靠 `snapshot.json` 里的 `id` / `prevIds`，与目录名无关）。

## 已应用的迁移不可修改

runner 会校验校验和：改动已应用的迁移文件会直接抛错并拒绝启动。
要改结构就新增一个迁移。
