# Design

## Context

已有 Integration 安全快照但创建 Connection 未完整关联；发现服务写死供应商分支；Session 当前停用即撤销且 refresh 不保留上游期限。见最终设计和 proposal。

## Goals / Non-Goals

Goals：实例配置、方法管理、运行与管理可用性解耦及准确前台清单。Non-Goals：不远端写供应商配置、不新增 Microsoft/SMS、不开新 Registry。

## Decisions

- 复用现 Integration/Connection/Binding 与 Credential Store，补统一外键和本地状态；稳定来源改变创建新实例。目录先用白名单 JSON 快照，检查记录按路径/能力/指纹保存，避免不必要细表。
- 统一部署期 Management Adapter 执行发现/检查/计划；失败保留范围和历史事实。Auth0 针对具体 application assignment；Supabase settings flags 与授权详细检查独立。
- public-config/begin/complete 用同一可用性函数。Runtime 指纹的首次成功发布证据保持，管理 stale 不是 Runtime 配置无效。完整明确关闭证据持续阻止，unknown 不擅自覆盖关闭；strict freshness 为显式策略。
- 后台主要操作是实例→方式→项目发布。四状态与准确 reason 可展开；使用现有权限按钮。SDK/UI 保留全部路径和请求级 SSR，不按供应商去重。
- pause 与 revoke 明确，关闭实例不覆写子 enabled。Session 记录仅实际依赖的租约；不再把所有短期证明统一当持久 lease。

## Risks / Trade-offs

[测试数据] → 项目未上线，按授权直接重建 dev 数据库并正常初始化；不新增身份或 Session 回填。
[管理状态不及时] → 时间/范围明确，定时/手动同步；严格策略显式提示代价。
[会话边界] → 暂停保旧会话、安全撤销立即拒绝和 lease refresh 分别测试。

## Migration Plan

SQLite/MySQL 同 QueryRunner 迁移，在 SQLite/MySQL 验证统一结构变更和约束，旧测试数据可清理；同步后台/SDK/Portal 调用方和 fixture，不增加旧接口委托。CLI 通过真实控制面 API 验证，外部 OAuth 不作为此变更完成门槛。

## 已确认的后台流程

采用 [后台配置方案](../../../../docs/history/auth/designs/AUTH_ADMIN_CONFIGURATION_DESIGN.md)：认证来源→方式与验证→项目发布。统一来源创建与编辑，补显示名称和 provider 表单描述，移除重复旧后台入口。来源导入与 Realm 发布分离，提供可复制稳定 key；状态使用中文原因而非原始 reasonCode。
