# better-auth-provider-service Specification

## Purpose
以可独立运行的 Better Auth OIDC 服务检验自定义供应商接入平台的完整边界，使供应商保有自己的认证账号和会话，而平台继续拥有稳定业务用户、Domain 归属、安全策略与业务会话。

## Requirements

### Requirement: 独立标准身份服务

Better Auth SHALL 作为独立进程 OIDC IdP，通过 Code/PKCE、固定客户端/回调及非对称 JWKS 接入；平台 SHALL 保留 ClientUser/RCAM/Session，不把库 Cookie/token 当业务凭据。平台无需私有 callback ticket 桥。

#### Scenario: 本地供应商闭环
- **WHEN** 用户在真实固定版本供应商服务完成本地登录并标准回调
- **THEN** 平台核验供应商 issuer/sub，再归属稳定 userId 和发业务 Cookie

#### Scenario: 平台归属拒绝
- **WHEN** 供应商已成功但 RCAM 因冲突拒绝
- **THEN** 没有平台业务会话，记录失败；合法供应商账号不自动删除

### Requirement: 私有存储与域边界

供应商 SHALL 自管 core/插件账号、会话、授权和签名密钥数据；结构 SHALL 只由统一 TypeORM 迁移维护。平台 Domain SHALL 分别映射业务账号；凭据隔离需求 SHALL 用独立供应商实例，不以未验收 scoped Adapter 承诺隔离。标准 email 要求 SHALL NOT 改变原生 username 能力。

#### Scenario: 相同账号在不同 Domain
- **WHEN** 两个 Realm 指向不同 Domain 但用同一供应商账号
- **THEN** 平台分别归属，不把供应商 email 唯一范围提升为全平台唯一

#### Scenario: 数据库启动
- **WHEN** SQLite 或 MySQL 已运行同一 TypeORM 迁移
- **THEN** 完整 core/OIDC/JWT 插件 schema 可用，不再执行库 migrate/synchronize

#### Scenario: 原生用户名
- **WHEN** 原生仅用户名用户登录
- **THEN** 无需新增邮箱或 Better Auth Account

### Requirement: 真实方式与公开能力

首个入口 SHALL 在只证明供应商身份时标作托管供应商登录。独立 Google 路径及原始锚点 SHALL 在精确方式/当前证明验收后发布；hint 或历史 linked list SHALL NOT 作为该证据。库侧未经验证的邮箱隐式关联 SHALL 不被提升为平台可信联系方式。

#### Scenario: 不透明 IdP
- **WHEN** OIDC 仅能证明 Better Auth account
- **THEN** 展示供应商入口，不宣称独立 Google 已有效

#### Scenario: 同邮箱未关联
- **WHEN** 保守关联策略下供应商拒绝新的未链接身份
- **THEN** 提供供应商安全补证或受控拒绝，不从错误页创建平台身份证明

### Requirement: 可信证明与无密码账号建立
供应商 SHALL 签署本次联系证明和账号安全版本，SHALL NOT 把历史验证标记或客户端字段当成本次证明。无密码账号 SHALL 根据真实能力提供近期认证后的密码建立入口。

#### Scenario: OTP 用户建立密码
- **WHEN** 用户完成近期邮箱 OTP 并在账号页建立密码和用户名
- **THEN** 新用户名密码可登录并归属相同账号，未验证或过期请求被拒绝
