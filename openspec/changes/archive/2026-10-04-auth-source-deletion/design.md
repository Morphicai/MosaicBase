# Design

## Context

当前来源管理提供暂停与撤销会话，没有删除。Integration 与 Connection 的数据库关系采用 RESTRICT，身份/会话引用 Connection；测试来源可能还没有任何登录路径。凭据由引用共享，接入 run/plan 属于对应 Integration Key。

## Goals / Non-Goals

本次让管理员删除没有被实际用户消费的供应商来源。上游项目/OAuth App、用户、身份与会话不属于删除范围。关联登录路径本身不是阻止删除的条件；存在用户身份、供应商账号 canonical 锚点或用户会话时才拒绝删除，管理员继续使用暂停/撤销操作。

## Decisions

- `DELETE /api/auth/onboarding/integrations/:integrationKey` 使用当前超级管理员 Controller 权限，返回删除结果的安全摘要。
- 同一 TypeORM 事务重新查询来源及全部路径（包括归档路径），检查 external identities、user sessions 和按原 Integration ID 固定的 provider-account canonical anchors。没有用户关系时删除路径对应的绑定/认证事务/登录路径、所属 plans/runs/Integration，然后清理不再被其他 Integration 或 Connection 引用的凭据全部版本。Realm/Domain 和操作日志保留，删除不依赖外部 API 在线状态。
- mysql 对目标行使用写锁，SQLite 使用其事务机制；沿用现有 FK RESTRICT，不新增结构。
- 后台按钮确认文本显示来源与本地影响；删除后刷新并回退到其余来源。未指定来源时不批量清理用户已有配置。
- 同步与探测使用 UPDATE 写入已有记录，已删除来源不会被迟到结果 SAVE 重新插入。设置状态写入也使用 UPDATE，并在记录缺失时拒绝。

## Risks / Trade-offs

- [共用凭据被误删] → 删除来源后在事务内查询所有引用，存在引用则保留。
- [已有账号关系被误删] → 用户身份/供应商账号锚点/历史会话均阻止删除，包括归档路径下的用户关系；成功试登录只产生验证记录而没有用户时可清理。
- [上游授权误解] → 文案明确只删除本地配置；不自动撤销供应商 OAuth App 的授权或修改上游项目。
- [操作与同步并发] → 来源删除检查在事务中，已有记录异步更新不允许回退为插入。
