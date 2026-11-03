# Proposal

## Why

当前本地登录标识按 Connection 唯一，跨 Auth0、Supabase、直连 Google 或未来手机 OTP 路径无法保证一个邮箱／手机号在共享身份域中只归属一个平台用户。把手机号等同永久用户主键还会让号码换主、短信不可达及不同项目配置变成账号安全问题。

## What Changes

- 引入 Identity Domain 级的当前账号标识归属：邮箱、手机号、用户名分别唯一映射到 `ClientUser.userId`，允许一个用户拥有任意组合；待验证 claim 与历史解绑记录不参与登录查找。
- 明确一个账号可绑定多个不同的已验证邮箱；不同邮箱的账号不因推测属于同一自然人而自动合并，平台不建立自然人唯一键。
- **BREAKING**：本地标识从 `(domain, connection, kind, value)` 归属迁移到 `(domain, kind, value)`；迁移存量冲突并同步修改所有内部调用方，不保留仅用于旧范围的归属层。
- 区分准确外部身份、可信 Google `iss + sub`、邮箱／手机号候选匹配；定义证明门槛、冲突停止、号码换主和并发唯一约束。
- 支持不同社交 Provider 的同一已验证邮箱归属同一个平台用户；可信来源通过 Domain Policy 自动关联，证明不足时要求补验证，已有不同用户归属时进入冲突处理。
- 允许管理员按项目自行创建和配置 Realm，选择登录方式、顺序与 Identity Domain；系统只使用实际配置的 Realm，也不要求所有 Realm 使用手机。未验收短信投递不发布手机方式。
- 明确多个自定义 Realm 共享或分离 Identity Domain 的两种拓扑，并让目标业务资源校验可接受的 Realm 与认证强度。

## Capabilities

### New Capabilities

- `account-identifier-ownership`: 当前已验证邮箱／手机号／用户名别名的 Domain 级唯一归属、绑定生命周期与每个 Realm 的发布策略。

### Modified Capabilities

- `client-identity-directory`: 增加受证明约束的跨 Provider 归属顺序和冲突语义；允许可信 Google 规范身份自动指向同一用户。
- `native-password-provider`: 本地密码标识查找改为 Domain 级账号别名，并在正式绑定时与其他登录路径共用唯一归属。
- `client-session-management`: 目标业务资源需显式核对会话 Realm 和认证强度，不能把会话有效等同于可访问任意 Realm 的数据。

## Impact

主要涉及 Auth identity directory、local identifier store、Provider Runtime 结果契约、Realm 公共方式发布、Auth Console 策略和统一 TypeORM 迁移。目标关系与竞态示例见 [`docs/AUTH_ACCOUNT_IDENTIFIER_MODEL.md`](../../../docs/AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。本 change 仅提供设计与 spec；实施和真实短信／供应商回调验收另按 tasks 执行。
