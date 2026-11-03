# Design

## Context

见 proposal.md 的 Why。技术现状(2026-10-21 只读盘点):C 端身份源框架(Realm/Connection/Driver/Integration、`op_auth_credential` 密钥库、事务 state 一次性消费、sessionVersion 吊销)已验收;管理端只有 `POST /login` 密码登录 + altcha,会话由 `admin-session.service` 签发(sid + credentialVersion,JWT + atomic cache);两套体系在模型与代码上完全分离。`system/federation` 是前端 Module Federation,与本变更无关。

## Goals / Non-Goals

**Goals:**
- 管理端登录页可按配置出现飞书等 SSO 入口,走统一认证链完成登录;
- 管理员身份链接显式、可审计,不自动注册;
- SSO 会话与密码会话同权同责(吊销/自省/权限链);
- 配置全部后台动态化,无需重启;真实飞书凭据只影响联调,不影响仓库内验收。

**Non-Goals:**
- 平台对外 IdP(OIDC Provider/JWKS/动态注册)、SAML;
- C 端登录行为与归属语义(不动);
- 钉钉/企业微信 Driver(只留同构扩展点,不实现);
- auth-service-extraction 的搬迁(维持延期)。

## 架构总览

一句话:**协议一份、配置两套、身份两册、会话各归各——域是数据,不是代码。**

```
┌─────────────────────────────────────────────────────────────┐
│ 入口层                                                        │
│   管理端登录页(SSR public-config)        C 端登录页(现状不动)     │
└──────────────┬──────────────────────────┬───────────────────┘
               │ begin(admin 域 Realm)     │ begin(client 域 Realm)
               ▼                           ▼
┌─────────────────────────────────────────────────────────────┐
│ 事务/回调管线(域无关,一份)                                      │
│ state/nonce/PKCE 一次性消费;begin 时把 Realm 的                  │
│ entry_domain 写进服务端事务记录                ← 域=数据          │
└──────────────┬──────────────────────────┬───────────────────┘
               ▼ callback(固定路由)         ▼
┌─────────────────────────────────────────────────────────────┐
│ Driver 层(协议一份,域盲)                                       │
│ generic-oidc │ feishu-web(新) │ wechat-* │ …(registry)        │
│ 输出统一: NormalizedIdentity(issuer, subject, profile)        │
└──────────────┬──────────────────────────┬───────────────────┘
               │ 按【事务记录】的 entry_domain 分发 ← 唯一分叉点
               │ (不读 URL 参数,防伪造)
       ┌───────┴────────┐         ┌───────┴────────┐
       ▼ admin           ▼ client ▼(现有逻辑原位不动)
┌──────────────────┐        ┌────────────────────────┐
│ 管理域完成处理器(新) │        │ C 端完成处理器(现有)      │
│ op_admin_auth_    │        │ external_identity 归属  │
│ identity 链接判定   │        │ canonical 合并→C端会话  │
│ →AdminSession     │        └────────────────────────┘
└──────────────────┘
```

**域隔离四道关卡(每环 fail-closed):**
1. Connection 创建定域——管理域配置界面只建、只列 admin 域 Connection;
2. Realm 绑定校验——只能绑同域 Connection,跨域绑定拒绝;
3. 事务域锁定——域来自服务端 Realm 记录,回调分发只信事务记录,不读请求参数;
4. 完成处理器分治——C 端 Realm 永远到不了 AdminSessionService。

**"协议一份"的保障:** 域只是数据列与事务字段(协议层代码零分支);唯一分叉点在完成分发;依赖单向(协议层禁止 import 域处理器,CI 用 import 规则锁);测试矩阵同一 fixture 双域各跑 + 跨域负例进 CI。

**协议覆盖:**

| 供应商类型 | 路径 | 状态 |
| --- | --- | --- |
| 一切标准 OIDC IdP(Keycloak/Authing/Casdoor/Azure AD/Okta…) | `generic-oidc`(现有) | 管理域直接绑,零新增协议代码 |
| 飞书 | `feishu-web` 内置 Driver(非 OIDC) | 本次新增,wechat-web 同构先例 |
| 钉钉/企业微信 | 同构扩展点 | 留位不实现 |
| SAML/LDAP/CAS | 前置 Keycloak 转 OIDC | 明确 deferred,不自己做 |

**新增 vs 复用:** 复用(零/近零改动)=driver registry、generic-oidc、wechat-*、事务/回调管线、密钥库、onboarding 控制面管线、AdminSessionService、守卫与权限链;新增=entry_domain 两列+域过滤+绑定校验、op_admin_auth_identity+链接判定+完成处理器、feishu-web Driver、登录页 SSO 入口、后台管理域分区。

## Decisions

### D1:管理域建模——Realm 与 Connection 都按域隔离,不建平行表
`op_auth_realm` 与 `op_auth_connection` 迁移均增加 `entry_domain` 列(`client` | `admin`,默认 `client`,既有行向后兼容)。Connection 创建时定域,Realm SHALL 只绑定同域 Connection;两域的供应商配置、凭据与审计物理分开——修改任一域的配置不可能影响另一域。事务与回调路由按事务记录中的域分发:管理端 begin/callback 只接受 `admin` 域(域只信服务端事务记录,不读请求参数)。
- 明确不支持同一 Connection 两域共用:同一供应商(如飞书)两域都要用时,各自建 Connection(管理端建议用单独的自建应用),凭据各管各的。
- 备选:新建 `op_admin_auth_*` 平行表栈——拒绝,等于复制整个框架,审计/密钥库/事务都要双份。
- 备选:只在 Realm 层分域,Connection 允许跨域绑定——拒绝,一份配置两处生效,轮换/审计互相牵连。
- 备选:不加列,靠 realmKey 约定区分——拒绝,约定不可强制,跨域串用会成为安全事故。

### D2:管理员身份链接——新表,不复用 C 端身份目录
新建 `op_admin_auth_identity`:(user_id → op_sys_user, connection_id, issuer, subject, link 状态, 审计字段),唯一键 (connection_id, issuer, subject)。管理员不是 ClientUser,不进入 `op_auth_external_identity`/canonical 体系,避免把管理身份纳入 C 端归属/争议语义。
- 链接策略(管理域级配置,显式声明):
  - **预绑定(默认)**:超管在用户管理界面为管理员登记身份源标识(或发出带有时效的绑定邀请),首次 SSO 登录命中即绑定;
  - **首次登录绑定(可选开启)**:未链接身份完成身份源验证后进入 pending link(沿用 C 端 pending-link 事务思路),用该管理员的密码再认证一次完成绑定——密码仍是最初的所有权证明。
- 备选:SSO 自动注册管理员——明确拒绝(安全红线,见 spec)。

### D3:会话桥接——复用 admin-session 签发,不改 payload 契约
身份验证+链接判定完成后,调用既有 `AdminSessionService.create()` 签发;会话记录扩展记 `authMethod`/`connectionId`(审计与"按来源吊销"用),JWT 结构与 credentialVersion 语义不变。`credential_version` 递增(改密/重置/停用/删除)天然使 SSO 会话失效,无需新增吊销通道。来源停用沿用 sessionVersion 思路:连接 session_version bump 时校验失败。

### D4:feishu-web Driver——内置,按 wechat-web 先例
飞书网页登录为 OAuth2 授权码 + 自有 userinfo(非 OIDC,无 discovery/id_token)。Driver 实现:构造授权跳转(app_id + redirect_uri + state)→ 回调以 app_access_token 换 user_access_token → 拉取用户信息 → 产出标准化身份(issuer=feishu 租户, subject=union_id 或 open_id,按配置)。防重放依赖一次性 state(平台事务);飞书不支持 PKCE 时不得伪造该声明。配置字段经 onboarding manifest 声明,secret 走 `op_auth_credential`。
- 备选:经 generic-oidc 接飞书——拒绝,协议形态不匹配;经 Auth0/Auth0-like 中转——增加无必要的外部依赖。

### D5:登录页与管理界面
- mosaic-admin 登录页:SSR 读取管理域 `public-config`(新公开路由或既有路由按域参数),有启用来源则渲染 SSO 按钮(redirect 模式),无则不渲染;登录保护限流覆盖 SSO begin。
- 管理界面:`/auth-providers` 增加"管理域"分区(与 C 端 sources/projects 并列但隔离),复用 onboarding 的 catalog/inspect/import 管线;写操作维持超管+Origin 校验白名单代理。

### D6:验收分层
仓库内:SQLite/MySQL 迁移、域隔离负例、链接流程、会话等价性、登录页展示、fixture 级 Driver 单测与本地模拟 IdP E2E。仓库外:真实飞书自建应用凭据联调(用户侧提供),单独记录,不阻塞归档前的仓库内验收。

## Risks / Trade-offs

- [Realm 加列影响 C 端运行时查询] → 迁移默认值 `client`,既有查询路径显式带域过滤前不改行为;回归跑 C 端认证 E2E。
- [管理域误发布到 C 端入口导致管理身份泄漏到 C 端会话] → D1 域过滤 fail-closed;spec 有跨域拒绝场景;新增权限快照扫描项覆盖新路由。
- [首次登录绑定把密码当所有权证明,弱于预绑定] → 默认关闭,仅显式开启;绑定写审计;争议审查界面可见。
- [飞书接口形态变化或字段差异(union_id/open_id/tenant 维度)] → Driver 配置显式选择 subject 字段;真实联调前不声称飞书可用。
- [与 auth-account-identifier-ownership 相邻] → 本变更不改 C 端归属语义;其剩余真实对照验收不受影响。
- [未来 auth-service-extraction 搬迁] → 本变更所有新代码集中在 client-auth/user 模块边界内,无散落业务侧调用,降低搬迁成本。

## Migration Plan

1. TypeORM 迁移:`op_auth_realm` 加 `entry_domain`(默认 `client`,NOT NULL);新建 `op_admin_auth_identity`。SQLite/MySQL 双跑;`DB_SYNCHRONIZE=false` 不变。
2. 运行时先行兼容:域过滤默认只放行 `client`,管理域功能随配置发布逐步开放;无配置时登录页无变化。
3. 回滚:迁移可逆(drop 表/列);代码层域过滤回退即恢复仅密码登录。已有管理会话不受影响(吊销语义未变)。

## Open Questions

- 飞书 subject 选 union_id 还是 open_id 作为默认(联调时按真实租户定,配置可切);
- 绑定邀请的投递方式(站内提示 vs 邮件,依赖邮件投递能力现状);
- 钉钉/企业微信 Driver 的排期(同构扩展点已留,待业务需要)。
