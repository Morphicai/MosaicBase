# Design

## Context

ClientUser.userId 是 bigint 自增主键；外部身份、规范身份、登录别名、平台会话、联系标识审计和一个冻结的旧外部账号表引用它。SDK 有 string | number 联合类型，其余消费者已按不透明字符串处理。后台管理员使用独立的 UserEntity。

## Goals / Non-Goals

目标：真正替换业务用户主键及引用，注册和外部登录均得到 UUID v4，重复登录和跨来源归属保持稳定。

不扩展到管理员或 Connection 等配置记录主键；不改变供应商 subject、Better Auth 私有用户模型、邮箱验证与 RCAM 决策。

## Decisions

1. 使用 `@PrimaryGeneratedColumn("uuid")`。本仓 TypeORM 0.2.45 的 InsertQueryBuilder 在 SQLite/MySQL 插入时调用 UUID v4，实体自动取得生成值。采用单个主键；无需额外 publicId/numericId 映射。
2. 用户引用统一 varchar(36)，SDK AuthUser.userId 为 string。JWT sub、会话和资料查询传递相同值，不能转换为数字。
3. 冻结历史迁移不重写；新增一套 TypeORM 迁移，先检查所有受影响表为空，临时移除用户外键，修改列，再恢复原始约束。SQLite 表重建期间延迟外键检查，完成后验证整个引用图。
4. 清理通过单独的开发脚本执行：删除客户端用户、身份、凭据、别名、审计、会话及认证事务；保留管理员和认证配置。不做旧 ID 数据回填。清理在事务内完成，保留外键检查，存在未覆盖引用时失败回滚。
5. `(Provider)` 是资料页展示，接口 `email` 是纯邮箱，`emailSource` 独立表示来源；来源提示不代表可用于账号归属的已验证别名。

## Risks / Trade-offs

- 旧客户端会话及注册账号失效 → 记录清理范围，供应商用户重新登录即可生成 UUID；用户名密码测试用户重新注册。
- UUID 不能代替授权 → 保留服务 grants、Realm/Domain 和资源权限检查。
- MySQL DDL 不提供整体事务回滚 → 在临时数据库先运行完整历史及引用验证，dev 操作前保存备份；结构迁移拒绝在非空账号表上执行。

## Migration Plan

实现并测试 → 保存 dev SQLite 备份并停止 API → 显式清客户端测试数据 → TypeORM migration:run → 构建重启 → CLI 注册/登录/资料/刷新/退出，以及可用的供应商登录复测。旧客户端 Cookie 需要通过重新登录更新。
