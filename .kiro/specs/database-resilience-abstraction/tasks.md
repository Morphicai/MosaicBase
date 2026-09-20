# Implementation Plan: database-resilience-abstraction（方向 a：多引擎可切换）

## Overview

本轮只交付方向 (a)：`@optimus/database-config` 共享包，三个服务都消费它，
列类型改造与多引擎端到端验证只针对 `optimus-api`。方向 (b)（隔离强制）
用户明确要求本轮不做，设计已保留在 requirements.md/design.md 的"未来方向
（暂缓）"一节，不在本任务列表里。每一步都要能独立验证，不要求一次性全部
完成才能看到进展。

- [x] 1. Column_Compatibility_Audit：产出 23 个 JSON 字段的风险分级清单
  - [x] 1.1 逐一列出 `packages/optimus-api/src/**/*.entity.ts` 里
        `type: "json"` 的字段（文件:行号），标注该字段的用途
  - [x] 1.2 对每个字段，grep 是否存在使用 MySQL 原生 JSON 查询函数
        （`JSON_EXTRACT`/`JSON_CONTAINS`/`->`/`->>` 操作符）对该列做过
        WHERE/ORDER BY 查询——有则标"高风险，本轮不动"；没有则标
        "低风险，可迁移到 simple-json"
  - [x] 1.3 对 10 个 `enum` 字段、6 个 `tinyint`（布尔用途）字段做同样的
        清单
  - [x] 1.4 把清单写成本 spec 目录下的 `column-audit.md`，交给用户确认
        "低风险"部分的判定，再进入任务 4
    - _Requirements: 2.4, 2.5_

- [x] 2. 搭建 `@optimus/database-config` 包骨架并实现 Database_Config_Factory
  - [x] 2.1 创建 `packages/database-config` 目录，对齐 `@optimus/cache-contract`
        的模板编写 `package.json`（`name`/`main`/`types`/`publishConfig`）与
        `tsconfig.json`
    - _Requirements: 5.1_
  - [x] 2.2 新建 `database-config.mysql.ts`——把 `optimus-api` `app.module.ts`
        里现有的 mysql 配置对象字面量原样搬过来（含连接池/keepalive 调优），
        包裹成 `buildMysqlConfig(synchronize?: boolean)`；`synchronize`
        字段的值完全来自这个参数，函数内部**不**读取 `DB_SYNCHRONIZE` 环境
        变量或任何 YAML 配置来决定这个值——决定值的逻辑属于调用方职责
    - _Requirements: 1.1, 1.7_
  - [x] 2.3 新建 `database-config.sqlite.ts`——`buildSqliteConfig()`，
        `type: "sqlite"`，`database` 取自 `SQLITE_DATABASE_PATH`，
        `synchronize: true`（固定值，忽略调用方传入的 `synchronize`，不接受
        这个参数）
    - _Requirements: 1.3, 1.5_
  - [x] 2.4 新建 `database-config.postgresql.ts`——`buildPostgresConfig(synchronize?: boolean)`，
        `type: "postgres"`，连接参数取自 `POSTGRES_*` 环境变量，
        `synchronize` 字段的值完全来自这个参数，函数内部**不**读取
        `DB_SYNCHRONIZE` 环境变量来决定这个值（与 2.2 同理，职责边界一致）
    - _Requirements: 1.2, 1.6, 1.7_
  - [x] 2.5 新建 `database-config.factory.ts`：`createDatabaseConfig(options:
        DatabaseConfigOptions)` 按 `DATABASE_PROVIDER` 三路分支，非法值回退
        mysql 并记录警告；`options.entities` 必填、`options.logger`/
        `options.synchronize` 可选；mysql/postgresql 分支把
        `options.synchronize` 原样传给 `buildMysqlConfig()`/
        `buildPostgresConfig()`，未传时这两个 builder 内部默认为 `false`
        （Requirement 1.8，最安全默认值，不能静默变成其它值）；sqlite 分支
        不传递 `options.synchronize`（该分支固定为 true，见 2.3）
    - _Requirements: 1.4, 1.7, 1.8, 5.3_
  - [x] 2.6 `index.ts` 汇总导出 `createDatabaseConfig`/`DatabaseConfigOptions`
  - [x] 2.7 编写 `database-config.factory.test.ts`：mysql 默认/显式、
        postgresql、sqlite、非法值回退，共 4+ 条测试，断言 postgresql/
        sqlite 分支不含 mysql2 专属字段，且断言 `entities`/`logger` 透传
        正确；另外补充 `synchronize` 相关测试点：断言 mysql/postgresql
        分支下传入的 `synchronize` 值被原样透传到返回结果（true 和 false
        各测一次)，断言 mysql/postgresql 分支下未传 `synchronize` 时返回
        结果里该值为 `false`（不会被静默赋予非预期默认值），断言 sqlite
        分支下即使调用方传入 `synchronize: false` 结果仍强制为 `true`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7, 1.8_

- [x] 3. 三个服务的 `app.module.ts` 接入 `@optimus/database-config`
  - [x] 3.1 `optimus-api`：把 `TypeOrmModule.forRootAsync` 的 `useFactory`
        替换成调用 `createDatabaseConfig({ entities, logger:
        new SentryTypeOrmLogger(), synchronize: dbConfig.synchronize })`；
        环境变量映射与连接信息日志打印逻辑保留在 `useFactory` 里（不属于
        共享包职责）；**必须把现状从 YAML 解析出的 `dbConfig.synchronize`
        值传入 `createDatabaseConfig()` 的 `synchronize` 参数，不能遗漏
        这一步**——遗漏会导致 mysql/postgresql 分支下 `synchronize` 静默
        变成工厂默认值 `false`，即使这恰好和 prod/e2e 现状一致，也会破坏
        dev 环境下 `DB_SYNCHRONIZE:true` 的现状默认行为
    - _Requirements: 1.7, 3.1, 5.2_
  - [x] 3.2 `partner-service`：同样替换成调用 `createDatabaseConfig({
        entities, synchronize: false })`，删除现有手写的连接池调优对象
        字面量；**必须显式传入 `synchronize: false`，这是保持现状行为
        不变的关键一步，不是可选项**——即使工厂未传时默认也是 `false`
        （Requirement 1.8），仍要显式写出来，避免这条依赖"默认值恰好一致"
        这种脆弱的隐式耦合
    - _Requirements: 1.7, 5.2, 5.4, 5.5_
  - [x] 3.3 `marketing-service`：同样替换成调用 `createDatabaseConfig({
        entities, synchronize: false })`，**这一步顺带修好现状缺口**——
        迁移后它会第一次真正拥有 `enableKeepAlive`/`connectionLimit`/
        `keepAliveInitialDelay` 这组连接池调优（现状审计发现它之前一直
        没有）；同 3.2，**必须显式传入 `synchronize: false`，这是保持
        现状行为不变的关键一步，不是可选项**
    - _Requirements: 1.7, 5.2, 5.4, 5.5_
  - [x] 3.4 三个服务各自回归验证：`DATABASE_PROVIDER` 不设置或设为 `mysql`
        时逐一起一次真实进程，确认各自现有全部功能行为不变——三个服务都要
        验证，不能只验证 `optimus-api` 就当作方向 (a) 完成
    - _Requirements: 3.1, 5.5_

- [x] 4. 按审计结果迁移列类型（只处理任务 1 标记为"低风险"的字段）
  - [x] 4.1 低风险 JSON 字段：`type: "json"` → `type: "simple-json"`
    - _Requirements: 2.1_
  - [x] 4.2 ENUM 字段：`type: "enum"` → `type: "simple-enum"`
    - _Requirements: 2.2_
  - [x] 4.3 布尔用途 TINYINT 字段：→ `type: "boolean"`
    - _Requirements: 2.3_
  - [x] 4.4 高风险字段：不做代码改动，只在 `column-audit.md` 里保留
        "待跟进"状态
    - _Requirements: 2.5_
  - [x]* 4.5 对任务 4.1 改动的、MySQL 生产库已有数据的字段，编写一次性
        `ALTER TABLE ... MODIFY COLUMN ... TEXT` 迁移 SQL
    - _Requirements: 2.4_

- [x] 5. SQLite / PostgreSQL 端到端验证
  - [x] 5.1 新增 SQLite 驱动依赖（`better-sqlite3`，见 design.md Open
        Question 1）
  - [x] 5.2 编写真实起 NestJS TestingModule（`DATABASE_PROVIDER=sqlite`,
        `SQLITE_DATABASE_PATH=:memory:`）的集成测试，对至少一个改造过的
        entity 做增删改查
    - _Requirements: 4.1, 4.2, 4.3_
  - [x] 5.3 本地/CI 用 Docker 临时起一个 PostgreSQL 实例
        （`DATABASE_PROVIDER=postgresql`, `synchronize: true` 仅用于此次
        验证），跑同样的增删改查验证，确认 entity 在 PostgreSQL 下工作
    - _Requirements: 4.4_

- [x] 6. 收尾
  - [x] 6.1 `.env.example` 新增 `DATABASE_PROVIDER`/`SQLITE_DATABASE_PATH`/
        `POSTGRES_*` 变量及注释
  - [x] 6.2 `optimus-api` 全量 `jest.unit.config.js` + `tsc --noEmit` 回归
        （对照现有 16 个存量编译错误基线，确认无新增）
  - [x] 6.3 `docs/INFRASTRUCTURE_ABSTRACTION.md` 更新 Spec 5 状态（路线图
        表格 + §五开放问题 2 标注：方向 a 已完成，方向 b 移到暂缓）
  - [x] 6.4 `TASKS.md` 追加交付摘要
  - [x] 6.5 `CLAUDE.md` 新增一条一方服务接入范式（Requirement 6），照抄
        "新拆一个 embed 服务 = Caddyfile 加一个站点块 + 服务目录登记一条"
        这条既有写法的风格：**"新拆一个共用平台数据库的一方服务 =
        `app.module.ts` 调 `@optimus/database-config` 的
        `createDatabaseConfig()`，不允许手写 TypeORM 配置对象字面量。"**
        ——同一句话里标注一句"这条只管一方服务，三方服务是完全相反的规则，
        见 `docs/THIRD_PARTY_ONBOARDING.md` §四"，避免两条规则被读者搞混
  - [x]* 6.6（建议，非强制）评估是否要给 `scripts/check-sdk-usage.mjs`
        加一条新规则，机械化检测"新服务的 `app.module.ts` 出现裸
        `type: "mysql"` 字面量而不是 `createDatabaseConfig()` 调用"——
        这条和该脚本已有的"裸写 HTTP 调平台接口"规则同构，可以参照它的
        `RULES` 数组模式扩展；不是本 spec 的硬性交付物，先靠 code review
        执行 Requirement 6，机械检查作为后续加固

## Notes

- 标记 `*` 的子任务是建议/可选任务，跳过不影响核心交付，但强烈建议做
- 任务 1（审计）必须在任务 4（改列类型）之前完成且经用户确认
- 方向 (b)（隔离强制）的任务分解（建 Service_Db_Account、切换服务凭据、
  隔离验证）已从本文件移除，设计保留在 requirements.md/design.md 的
  "未来方向（暂缓）"一节——以后真要做时，从那两份文档接着写一版新的
  tasks.md 任务分解，不需要重新讨论方案本身

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 1, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2", "2.3", "2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["2.6"] },
    { "id": 7, "tasks": ["2.7"] },
    { "id": 8, "tasks": ["3.1", "3.2", "3.3"] },
    { "id": 9, "tasks": ["3.4"] },
    { "id": 10, "tasks": ["4.1", "4.2", "4.3"] },
    { "id": 11, "tasks": ["4.4"] },
    { "id": 12, "tasks": ["4.5"] },
    { "id": 13, "tasks": ["5.1"] },
    { "id": 14, "tasks": ["5.2", "5.3"] },
    { "id": 15, "tasks": ["6.1", "6.2", "6.3", "6.4", "6.5"] },
    { "id": 16, "tasks": ["6.6"] }
  ]
}
```
