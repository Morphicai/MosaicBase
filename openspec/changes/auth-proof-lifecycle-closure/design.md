# Design

## Context

平台拥有用户、Domain 和业务 Session；供应商拥有认证账号。现有联系方式别名存摘要，目录已有来源许可与冲突补证规则。见 proposal.md。

## Decisions

1. Driver 可实现 validateIdentityEvidence，声明 contactProofSources 并执行其协议特有核验。平台检查证明字段、来源/subject/时间与本次身份一致；没有能力的 Driver 不能返回额外证明。Google/Supabase 原有核验移回对应 Driver，删除 Runtime 的供应商品牌判断。
2. Better Auth 只输出本次真正验证的联系方式。OTP/链接/SMS 使用已完成端点与本次身份；社交使用官方 validateUserInfo 的当前映射结果和供应商目录的证据能力。Microsoft/Facebook 等不足够可信的信号不直接授予联系证明。普通 profile 始终不能关联账号。
3. 自动关联需要 Domain 许可，已有账号的所有路径均具有经适配器确认的安全关联资格；存在密码或本地凭据时仍要求主动绑定。该资格存于身份的内部快照，不能由浏览器提交。
4. readAccountSecurityState 是部署期可选能力。Better Auth 用用途隔离的 HMAC 对账号当前密码凭据形成不透明版本；变化与密码写入一致，无异步 webhook 漏送窗口。账号状态端点使用现有保密 Broker 客户端认证，不依赖管理授权。
5. 本次供应商 Session 固定认证时的安全版本，并签入 ID Token。平台完成认证时比对当前版本，签发 Session 保存 subject/version，读取及刷新时核验，失配撤销且不可刷新。不能联系供应商时 fail closed。不同供应商/Domain 的独立账号不受影响；同一供应商账号在多个 Realm 的会话均受其版本约束。
6. Better Auth 托管账号页读取真实账号能力。无密码用户只有完成近期可信认证后才能调用服务端 setPassword，接口校验 Cookie、Origin、时效和已验证身份；随后退出并重新认证。没有证明或密码的账号不提供虚假的用户名登录入口。
7. 统一 TypeORM 增量迁移保存新的服务端 Session 字段；无旧数据回填或旧端点委托。模型和安全操作不引入 auth-next/auth-native。

## Risks / Trade-offs

- 实时安全检查增加供应商依赖：采用固定来源、短超时和保密客户端认证，失败不当作注销或认证成功。
- 上游验证信号各异：供应商内部声明可信证据，未具备证据的登录仍可独立认证并通过已有补证机制绑定；不盲信 email_verified。
- 外部账号存在旧密码：禁止自动关联资格，保持旧账号补证，避免未验证预注册凭据被提升为高信任账号。
- 本轮真实外部 OAuth 与投递需要部署凭据；用受控传输验证真实库，单独记录云端验收。
