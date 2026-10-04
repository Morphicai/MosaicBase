# Auth Broker 评审核对与采纳记录

> 2026-09-30；基准 e6e7991，包含本轮工作树原型。有效方案见 [最终设计](../designs/AUTH_BROKER_FINAL_DESIGN.md)。
> 结论：采纳主要改进，校正事实与信任范围；不把原型单测当运行集成或真实供应商证据。

## 1. 逐项核对

| 反馈 | 判断 | 依据与处理 |
|---|---|---|
| 平台是 Broker，账号/归属/会话归平台 | 正确，保留 | ClientIdentityDirectoryService 和 ClientSessionService 是当前权威；供应商账号不成为业务外键 |
| 五层配置运维复杂 | 合理 | 以实例→方式→项目发布为主要操作；四状态和一条不可用原因可展开，内部实体不必全部向管理员暴露 |
| 私有 begin/ticket/complete 重复 OAuth/OIDC | 对跳转认证成立 | 改为 OIDC 首选；平台 SDK 的 begin/complete 保留，供应商无需照搬。管理发现和非联邦凭据验证仍需 Adapter |
| HS256 使平台也能签供应商 proof | 密钥性质正确，影响需限定 | 新 proof 仅为未接入原型，不是已运行漏洞；撤回该原型。新增第三方证明用独立非对称私钥/JWKS；原内部服务 token 不因此迁移 |
| 非对称签名防止平台伪造业务登录 | 不能这样承诺 | 能隔离供应商私钥，平台仍可签发自己的业务 Session；被攻破的平台不是由此排除的攻击者 |
| 只有 Google 的部分原始锚点已实现 | 基本正确 | GenericOidcProvider 有直连/受约束 Auth0 Google；SupabaseJwksProvider 只核验供应商 subject 和展示资料；新 provider-account 准入未接通 |
| Microsoft iss+sub 模型不能用 | 过度结论 | 同 RP 的 issuer+sub 可用；不同 RP 的 pairwise sub 不同。同租户跨应用可审核 tid+oid，不能跨租户或推断自然人 |
| Microsoft email 不可直接关联 | 正确 | 普通 email/UPN 不可信。平台独立验证邮箱，或未来审核实际供应商验证证据后，再按 Domain Policy 处理 |
| Microsoft 未实现是本轮交付缺陷 | 不成立 | 首批只 Google 已明确；未来来源可以不同锚点扩展，未实现方式不能发布 |
| Better Auth 定制 Adapter/回调桥成本过高 | 合理 | 缩为独立 OIDC IdP 试点；先使用官方数据库运行适配能力和一套 TypeORM 迁移；暂不做跨 Domain scoped Adapter 和私有 callback ticket |
| 管理检查过期停新登录导致可用性耦合 | 指出设计矛盾，采纳 | 原设计明确超期阻断；修为默认 unknown/stale 不独自停登录，严格新鲜检查仅管理员显式选用。明确禁用与 Runtime 信任失效仍拒绝 |
| 供应商/平台没有跨系统原子性 | 正确，OIDC 也不消除 | 记录归属失败、不发业务会话；保留合法供应商账号，重试归属，不按失败就自动删账号 |
| 大变更被真实凭据阻塞 | 合理 | 拆基础、方法管理、Better Auth OIDC 三个变更；外部验收另记，fixture 不代替真实结果 |
| 别名只存摘要 | 不准确 | AuthAccountIdentifier 还保存 encryptedValue；lookupDigest 用于唯一查询，加密值用于受控展示 |
| 冲突统一 link_required | 不准确 | 证据不足可补证；多个已归属身份/别名冲突也会 ConflictException 拒绝，不能自动合并业务数据 |

## 2. 两个代码问题

### accessTokenType 误拒：已修复

service-protocol.ts 原子串正则把安全的 evidence.accessTokenType 当作 token。已抽出 identity-output.ts 共用检查，序列化/解析/Driver conformance 使用同一规则。

只允许该明确路径的有界字符串元数据；真实 accessToken/refresh_token/password/secret/credential/cookie/authorization 等字段仍拒绝。规则是约定数据边界，不声称能判断供应商把 secret 填入合法显示字段的所有情况。

实际检查：`pnpm --filter @optimus/auth-provider-contract test`，8 项通过；包括元数据正向、实际凭据负向和 conformance。修改前误拒已复现。

### provider-account 未接通：反馈正确，保持待实现

契约原型能表达 provider-account，Runtime 和 IdentityDirectory 仍仅允许既有 Google 证明；只改 assertIdentity 的 issuer 白名单不足以安全接通。

后续基础实现已验证供应商 proof、当前授权和平台固定 namespace，再构造内部 providerAccountIdentity 交给目录；供应商不能直接填该内部字段。原始 Google canonicalIdentity 可同时保存，冲突拒绝。实际检查见基础变更验收记录；未新增 Microsoft 证明。

## 3. 原型与任务状态

- 原 2.1 是未集成协议形状，尚未具备新方案要求的完整行为；不标完成。
- 原 2.2 只有 HS256 签发/辅助验证原型测试，无平台 Runtime 接入。server-sdk 的 provider-proof.ts、测试和导出已撤回，不作为交付。
- 撤回后 server-sdk 构建成功，17 项既有测试通过。第一次检查被已删除源文件留下的 dist 测试干扰；清除对应生成文件后复验通过。
- service-protocol.ts 随后已收敛为必要凭据协议 optimus.auth-credential/v1，取消私有 redirect/ticket；服务以自己的非对称私钥签完整上下文/身份。真实 Google/Supabase/Microsoft 尚无本轮新增验收。

## 4. 采纳后的实施顺序

1. auth-federation-foundation：复用/评估成熟 OIDC 与 JOSE、来源锚点准入和必要的 Remote 凭据证明，以本地 fixture 验证失败边界。
2. auth-provider-method-management：实例关系、方法目录、检查与登录解耦、后台/SDK 多路径。
3. better-auth-oidc-pilot：独立真实服务，OIDC 账号映射和平台会话闭环；先发布供应商托管入口，有明确本次方式证明再发布独立 Google。
4. [真实外部验收](../designs/AUTH_PROVIDER_ACCEPTANCE_PLAN.md)：真实 Google/Auth0/Supabase 凭据、用户授权与证据，单独保持状态。

已更新设计、spec 和目标图不代表新协议已实现。用户随后确认继续实施；联邦基础正在验收，其它变更尚待执行。源记录和检查结果分别维护。

## 5. 来源

- 本地：providers/generic-oidc.provider.ts、providers/supabase.provider.ts、providers/auth-provider-runtime.service.ts、client-identity-directory.service.ts、entities/auth-account-identifier.entity.ts、client-session.service.ts。
- [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html)、[Microsoft claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)。
- [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)、[Supabase Azure](https://supabase.com/docs/guides/auth/social-login/auth-azure)。
