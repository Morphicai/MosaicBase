# 供应商来源删除验收

日期：2026-10-02。范围：本地供应商 Integration 删除入口和用户消费判断。用户明确：没有对应用户时，即使已经配置登录方式，也可以一并清理。

## 规则

- 已有关联用户身份、provider-account canonical 锚点或用户会话（含历史会话）：返回 409，所有记录保留。
- 没有用户关系：允许删除来源及其登录路径、项目绑定、认证事务、接入 plans/runs 和独占凭据的全部版本；已归档或已有试登录记录本身不阻止删除。
- 共用凭据、Realm、Domain、用户和操作审计保留；不删除上游 Supabase/Auth0 项目，不撤销或删除 OAuth App。
- 异步同步/探测/设置状态使用 UPDATE 更新已有来源，来源删除后不会通过 SAVE 重新插入。

## 自动检查

- API：5 suite / 35 项测试通过，包含实际 SQLite HTTP 权限、删除独占凭据全部版本和接入计划、保留共用凭据、无用户的已绑定/发布/归档路径清理、用户身份/历史会话/canonical 锚点阻止删除、迟到同步不能重建，以及现有来源配置/OAuth 回归。
- 后台：6 项 workflow 测试通过，包含取消不删除、调用当前选定 Key、成功刷新、失败保留来源并展示原因。
- API build 配置 TypeScript 检查、后台 production build、OpenSpec strict 校验通过。
- 未执行真实 MySQL 数据库验收；没有新增表或迁移。删除沿用 TypeORM 事务和现有 FK RESTRICT，MySQL 使用目标来源与路径的写锁。
- 浏览器自动化桥接检查发生超时，未宣称实际浏览器点击确认删除通过；真实 dev API 闭环和后台交互测试分别记录如下。

## 当前 dev CLI 实际闭环

本轮创建临时 OIDC 来源 `oidc-5ab3ce34`，导入 `hosted-login` 路径并绑定现有 `default-client` 项目（绑定关闭，未执行真实登录）。没有对应用户后调用 DELETE。

| 检查 | 结果 |
| --- | --- |
| 匿名 DELETE | HTTP 401 |
| 管理员 DELETE | HTTP 200 / businessCode 200，deleted=true，deletedConnections=1 |
| 删除后读取来源方法 | HTTP 404 |
| 登录路径与项目绑定 | 列表中均已移除 |
| 用户现有来源 | 删除前后 Key 集合一致，原 3 个供应商来源未被操作 |
| 外部供应商配置 | 临时 OIDC fixture 无外部写入，没有调用供应商删除 API |

验收只创建并删除本轮临时来源；用户现有重复来源留给管理员在后台明确选择删除。

入口：`http://localhost:8082/#/auth-console` → 选择供应商来源 →「删除来源」。确认框说明会清理无用户的本地登录配置；后台继续使用原「暂停来源 / 撤销会话」动作处理已有用户的来源。
