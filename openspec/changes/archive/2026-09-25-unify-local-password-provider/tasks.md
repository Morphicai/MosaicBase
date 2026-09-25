# Tasks

## 1. Auth 数据模型与安全基线

- [x] 1.1 在 `auth-provider-contract` 定义 `local-password` capability、强类型 LocalPasswordPolicy、公开 credential-request descriptor 与平台不可降低安全边界；验证 contract conformance 覆盖非法 Policy 与敏感字段不外泄。
- [x] 1.2 新增 Auth-owned local identifier 与 credential TypeORM entities/repositories，使用受保护查找指纹、验证状态、版本化单向密码哈希与凭据变更时间；验证业务 ClientUser 查询不再读取或返回新凭据表内容。
- [x] 1.3 编写 MySQL/SQLite migration：创建 canonical `username-password` Connection 所需本地身份数据，并幂等迁移历史 ClientUser 的 password hash、username/email/phone 标识与固定 local issuer/subject；验证迁移前后 userId、可登录性和身份映射计数一致。
- [x] 1.4 增加迁移 dry-run/冲突报告与回滚保护；验证规范化 identifier 冲突不会自动合并用户，且失败不会半写入新 Auth 数据。

## 2. 内置 Provider Runtime

- [x] 2.1 实现并部署期注册 `LocalPasswordDriver`，使 begin 返回 policy 驱动的 credential-request、complete 只返回 VerifiedExternalIdentity；验证未注册、未绑定、停用或归档 Connection 均无法认证。
- [x] 2.2 实现 Auth-owned local identifier/credential store 与固定的密码验证安全基线（自适应 hash、统一错误、Realm/IP/identifier 限流、transaction 过期与重放防护）；验证错误密码、枚举尝试、暴力尝试、重放和过期均 fail closed 且日志无密码。
- [x] 2.3 实现 native enrollment：原子创建 ClientUser、local External Identity、identifier 和 credential，并按 Policy 决定立即登录或返回验证下一步；验证任何一步失败都不遗留半成品记录。
- [x] 2.4 将本地密码认证纳入 ClientIdentityDirectory 与 ClientSessionService；验证历史本地用户保持原 userId，新本地/外部身份不按 email/phone 自动合并，Connection 停用立即撤销相应 session。

## 3. 公开 API、兼容入口与管理配置

- [x] 3.1 增加 Realm-scoped 安全登录方式 discovery 与内置注册/credential complete API；验证响应只含可展示 Connection、交互种类和公开 Policy，不含 Secret、账号存在性、测试/归档 Connection 或内部 URL。
- [x] 3.2 删除 `/client-user/login`、`register`、`refresh`，统一使用 Provider Runtime、native enrollment 与 `/auth/session/refresh`；验证 ClientUser Controller 不再读取 `ClientUser.passwordHash` 或直接签发 session，Portal/SDK 迁移明确归入后续 change。
- [x] 3.3 在 Provider Catalog、Onboarding validation 与 Auth Control Plane 接入 LocalPasswordPolicy 版本化校验和预览；验证不安全策略被 API 拒绝、最后有效版本不变且不产生敏感审计内容。
- [x] 3.4 在 Auth Console 提供用户名密码 Provider 的引导式表单、平台安全底线说明和启停/归档状态；验证管理员不能提交自由 JSON、哈希参数、关闭限流开关或读取密码内容。
- [x] 3.5 标准化 Auth0/OIDC 与 Supabase 展示资料，首次补空初始化 ClientUser.nickname/avatar，并提供来源明确的 Profile View；验证资料不参与授权、自动合并或平台登录标识写入。

## 4. 文档与后续消费端边界

- [x] 4.1 更新 C 端 Auth 架构图、Auth 文档、环境变量说明与迁移运行手册；验证文档明确 ClientUser 与 Auth-owned credential 的职责，以及旧认证端点已移除，并将 Portal/SDK 消费端重构明确列为后续 change。

## 5. 闭环验收与旧路径退出证据

- [x] 5.1 补齐单元/集成测试：Policy 边界、identifier 规范化、hash migration、注册原子性、session 撤销、主动绑定、Secret/log redaction 与旧直连入口移除；验证全 API suite 73/73、583/583 通过。
- [x] 5.2 在隔离 SQLite + Memory 以及全新 MySQL + Redis 原子 Cache 环境执行本地密码注册/登录/刷新/登出/停用/归档/恢复闭环；Auth0 与 Supabase 真实租户浏览器 E2E 均通过。
- [x] 5.3 增加管理后台浏览器 E2E 与 API E2E：管理员配置用户名密码 Policy，API discovery 与新用户注册/历史迁移用户登录均获得平台 Cookie，受保护业务接口读取同一 ClientUser；验证密码与 token 不出现在响应 JSON 或审计内容中。
- [x] 5.4 完成旧 `/client-user/login|register|refresh` 调用方审计：当前 API、权限基线与正式文档无可用入口声明；尚未迁移的 Portal/auth-ui 引用逐文件登记到 `portal-auth-consumption` 并由自动审计阻止扩散；历史 ClientUser 物理字段删除另建 schema cleanup change。
