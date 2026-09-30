# Better Auth 接入调研（2026-09-30）

> 只读调研。未安装依赖、修改运行代码、连接真实供应商或执行集成试点。
> 项目基准：`e6e7991f40584d3f5fa22c9cee97ff4179d56c95`。
> Better Auth：npm 查询与源码 tag 均为 **1.7.6**；源码提交 `229a02a652185ed32e87eab0c77c09d58532e0f1`。研究副本位于被忽略的 `tmp/`，不进入项目依赖或交付。
> 结论与决策见[最终架构](AUTH_BROKER_FINAL_DESIGN.md)。

## 1. 能力与接入边界

| 核对项 | 核对结果 | 对本项目的影响 |
|---|---|---|
| 服务器 API | `auth.api` 可在服务端调用端点，支持获取返回 Header/Response | Better Auth Provider 微服务内部调用；平台优先作为标准 OIDC RP 接入；库 Cookie 留在供应商 origin，业务只用平台 Cookie |
| 核心模型 | User、Account、Session、Verification；User.email 为非空字符串，库的默认 schema 标记唯一 | 不直接替代 `ClientUser`、Domain 级多别名和平台 Session |
| 用户名 | 官方插件扩展邮箱密码认证；标准注册仍通过 `signUp.email`，要求 email | 不能把“支持用户名登录”说成“无需邮箱注册”；现有用户名专用方式继续作为有效功能 |
| 手机号 | 有 OTP/密码插件；手机注册配置使用 `getTempEmail` | 不默认开启短信；内部临时字段不能成为平台已验证邮箱，更不能影响跨供应商归属 |
| 外部身份键 | OAuth 账号按 `providerId + accountId` 识别，先查准确账号，再处理邮箱匹配 | 方法实例需要稳定 providerId；不能只按 `google` 这一全局名称区分所有配置 |
| 账号关联 | 默认存在邮箱隐式关联；可关闭，显式链接另有条件 | 平台 RCAM 是跨供应商归属权威；内置实例关闭隐式关联，显式链接由平台补证结果编排 |
| 同邮箱未关联 | 关闭隐式关联后，回调可在创建新账号前返回 `account not linked` | “只取回最终 session”不足以实现所有补证场景；必须验收回调桥接及新旧账号证明，不能假设 Hook 已提供所有可信材料 |
| 关系数据写入 | 库会创建自己的 User/Account/Session，不是只返回第三方身份的无状态验证函数 | 身份域、库的账号模型及平台目录之间需要明确映射和事务失败处理 |
| 数据适配 | 官方支持 `createAdapterFactory` 和事务／原子操作契约 | 先核验官方数据库运行 Adapter；结构迁移只用 TypeORM。跨 Domain scoped Adapter 不在首个试点 |
| 模块格式 | 发布包为 ESM，使用 `.mjs` / `.d.mts` | 微服务使用独立 ESM 工具链，现有 CommonJS 主服务只调用 HTTP，不加载库的类型或模块 |
| NestJS 接入 | 官方文档介绍社区集成，其示例改变 body parser 并注册全局 AuthGuard | 不照搬该全局守卫；继续使用项目 `UnifiedAuthGuard`，仅在专用 Provider 路由处理协议请求 |
| 作为 IdP | OAuth Provider 插件可提供 OIDC 身份服务 | 评审后优先采用的独立 IdP 模式；启用 OAuth Provider/JWT 插件，以 JWKS 验证 |

## 2. 源码审查定位

以下均基于固定 tag；链接指向上游源码，不在地图中声称它们属于本项目实现。

- [User schema](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/core/src/db/schema/user.ts)：email 为字符串；源码还明确提示将来版本才考虑 nullable。
- [Account schema](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/core/src/db/schema/account.ts)：账号识别键与显示资料分离；credential 账号保存密码材料。
- [OAuth 账号识别与链接](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/better-auth/src/oauth2/link-account.ts)：准确账号优先，邮箱候选及 implicit linking 策略随后；拒绝已归属其它用户的绑定。
- [OAuth callback](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/better-auth/src/api/routes/callback.ts)：state、PKCE、provider、授权码与身份获取在库内部完成，再执行链接／建账号及 Cookie 操作。
- [DB Adapter 类型](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/core/src/db/adapter/types.ts)：事务回调和模型／字段映射边界。
- [包格式](https://github.com/better-auth/better-auth/blob/v1.7.6/packages/better-auth/package.json)：ESM 发布入口及版本。

本项目核对：`packages/optimus-api/tsconfig.json`、`src/main.ts`、`client-auth.module.ts`、`AuthProviderDriver`、`LocalPasswordEnrollmentService`、`ClientIdentityDirectoryService`、`ClientSessionService`、`AuthAccountIdentifierEntity`。这些检查证明接口边界存在，不证明新 Adapter 已运行。

## 3. 评审后采用的模式

**独立 ESM Better Auth 服务作为标准 OIDC IdP；平台是 RP、账号归属和业务会话权威。** 这修订了早先优先私有 flow/ticket/complete 的建议。

- 首个试点使用固定 core + OAuth Provider + JWT 插件，Code/PKCE、discovery、ID token/JWKS；不使用关闭 JWT 插件后 HS256 的降级模式。官方能力存在不等于本项目已验收。
- 供应商拥有自己的账号、内部 session、托管登录页和链接流程；库 Cookie 不转交平台业务，平台不筛选/代理整个 Handler。
- 平台只接已验证供应商 issuer/sub。标准 OIDC 不天然给出它后面的 Google 原始 subject 或本次方式，不把 hint/linked list 当证据。
- 首批可先发布 Better Auth 托管入口；命名为独立 Google 需额外验收精确方法与本次认证，不预先宣称多路径控制已通。
- 保持保守邮箱关联策略；同邮箱未关联由供应商自己的安全补证或拒绝。RCAM 负责跨供应商归属，不绕过库侧账号限制。
- Domain 是平台账号范围。共享供应商实例在不同 Domain 分别映射；需要凭据存储隔离时配置独立实例。暂不构建自定义 Integration+Domain scoped Adapter。
- 原生无需邮箱的用户名密码保留；不能把库 email 必填要求施加给平台所有用户。
- 优先使用官方 SQLite/MySQL 数据库运行 Adapter 和 model/field 映射；统一 TypeORM 迁移承担 op_ba_* 结构，包括启用插件的 OAuth Client/授权/密钥表。禁止 Better Auth migrate/synchronize 与之并行。实际映射支持需在固定版本试点验证。

供应商默认账户链接属于其信任边界；平台审查配置及证据质量，不承诺一个 OIDC wrapper 能完成所有第三方补证。未来内联密码验证或平台编排库链接是额外能力，不是首个试点的前置条件。

## 4. 试点门槛与成本

1. 固定版本服务在独立 Node/ESM 工具链运行；主服务 CommonJS 只调用标准 HTTP OIDC，不升级全仓或导入库类型。
2. 使用固定插件的完整 schema；统一 TypeORM 迁移在 SQLite/MySQL 建库/重复执行/升级后可运行官方数据库 Adapter。官方不支持的映射明确记录，不能用第二套迁移掩盖。
3. 实际 Code/PKCE 与非对称 JWKS 可验，issuer/audience/nonce/state/重放失败不发平台 Session；本地完整登录可以作为试点证据。
4. 同一供应商 subject 经平台多路径仍归属同一业务用户；pairwise sub 需固定 RP 应用范围，不推断跨应用相同。
5. 供应商认证成功而 RCAM 拒绝时没有业务会话；供应商合法账号可以保留，记录失败而非宣称原子回滚。
6. Google 原始身份和本次具体方式另验；同邮箱未关联、库侧安全链接、平台双账号冲突有明确结果，不拿失败页资料生成身份。
7. 原生用户名、SSR/订阅、多 Domain 归属不受影响。供应商内部邮箱唯一范围不成为平台跨 Domain 约束。

这仍是技术试点，尚未安装插件、建库或运行真实服务；OIDC 路线减少自有桥接工作，不消除托管 UI、数据库、版本和账号链接的维护成本。

## 5. 官方资料

- [服务器 API](https://better-auth.com/docs/concepts/api)
- [数据库模型](https://better-auth.com/docs/concepts/database)
- [自定义数据库 Adapter](https://better-auth.com/docs/guides/create-a-db-adapter)
- [用户名插件](https://better-auth.com/docs/plugins/username)
- [手机号插件](https://better-auth.com/docs/plugins/phone-number)
- [账号关联](https://better-auth.com/docs/concepts/users-accounts)
- [NestJS 集成](https://better-auth.com/docs/integrations/nestjs)
- [OAuth/OIDC Provider](https://better-auth.com/docs/plugins/oauth-provider)
- [Options：路由、Token 加密和关联开关](https://better-auth.com/docs/reference/options)

资料按 2026-09-30 查阅；未来实现固定精确版本，并重新核对发布说明。已公开的框架能力不等于满足本项目的默认策略。
