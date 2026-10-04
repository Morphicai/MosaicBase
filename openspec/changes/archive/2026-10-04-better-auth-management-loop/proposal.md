# Proposal

## Why

Better Auth 已作为 OIDC 微服务接入，但不能在现有后台配置其登录方式；托管入口也不能满足 SDK 精确选择社交方式。需要完成配置、实际生效、能力目录、项目发布和平台会话闭环。

## What Changes

- 现有后台注册 Better Auth 管理面板；第一批配置邮箱密码、Google、GitHub、Microsoft，配置目录可扩展。
- 微服务拥有配置、加密的上游凭据和版本，以同一套 TypeORM 迁移维护 SQLite/MySQL；保存后原子替换认证实例，重启保留配置。
- 受保护的管理 API 使用专用服务端管理凭据；平台只按适配器代理，界面与日志不回显已有 Secret。
- 适配器发现实际开启的方式，并返回 name/icon/slug/redirect 和精确路径。
- 精确路径仍走标准 OIDC，选中方式绑定本次实际供应商 Session，并经签名 claim 校验；不将 hint 或历史账号列表当成证明。
- 验证后让 Better Auth 成为默认 Realm 的默认入口；保留现有来源、用户和平台身份模型。
- 以 CLI、HTTP/SQLite、浏览器完成配置→生效→目录→发布→登录→刷新/退出验收，真实社交云授权另记录。

## Capabilities

### New Capabilities
- `better-auth-method-management`: 供应商侧持久化在线设置、后台面板和方式目录。

### Modified Capabilities
- `better-auth-provider-service`: 支持可证明的本次精确方式选择与默认供应商接入。

## Impact

Better Auth service、TypeORM migration、Onboarding settings 接口、Better Auth Adapter/Driver、Auth Console 插件、默认入口初始化、文档和自动验收。不引入云 Dashboard/Studio，不复制账号模型，不添加假定外部消费者兼容层。完整用户管理、统计、组织和短信/邮件插件留待后续。
