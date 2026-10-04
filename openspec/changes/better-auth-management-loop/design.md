# Design

## Context

现有 Better Auth 1.7.6 ESM 微服务提供邮箱密码和 OIDC，使用独立 op_ba_* 表及统一 TypeORM 迁移。平台保有 RCAM/Realm/Session，后台有部署期 React 面板。当前适配器仅返回 hosted-login；标准 OIDC discovery 不描述内部社交方式。

## Goals / Non-Goals

Goals：在线方式配置、加密凭据、原子生效、当前真实能力目录、精确登录方式证明、默认供应商与自动验收。
Non-Goals：不安装官方付费 Dashboard 或 Beta Studio，不实现完整账号/组织/统计后台、SMS/邮件 OTP，不放宽邮箱/原始身份归属信任。

## Decisions

1. 微服务内增加单例 Auth 设置与 TypeORM migration，保存加密配置和各方式版本。运行时读取同一份配置，候选 Better Auth 实例初始化成功且乐观版本提交成功后才切换；进程重启恢复。邮箱密码默认开启，Google/GitHub/Microsoft 首批配置；扩展点是明确的部署期方法目录，不接受用户输入执行代码或任意端点。
2. 管理凭据与 OIDC RP Secret 分离；专用管理 Key 仅部署和服务端 Credential Store 持有。微服务固定 `/internal/auth/settings` read/update，未授权拒绝；公开 `/auth/methods` 只提供安全描述与版本。Secret 已保存仅返回 Configured 标记，更新留空保留、明确停用，审计不记录 input。运行凭据不能由浏览器读回。
3. OnboardingAdapter 可提供 readSettings/updateSettings，以固定来源 context 访问；平台新增受保护 settings 路由分发，不解析供应商字段。Better Auth React 面板通过现有平台管理员权限调用固定来源 API，服务器只访问配对 issuer origin；保存后刷新目录。
4. 首批所有方式走 redirect，邮箱密码的实际表单由微服务托管页提供。Better Auth OIDC Driver 复用通用 Code/PKCE/nonce/JWKS，引入精确方法参数 `optimus_method` 与 prompt=login；供应商会话创建 Hook 从服务端已完成的邮箱或社交回调确定本次方法和版本。
5. OAuth Provider 官方 claims extension 取得 sessionId，签入命名空间 method/revision 声明。平台完成时核验已签名声明、所选方法和当前能力版本；hint/浏览器成功通知/历史账号列表均不能代替证明。错误方式或配置修改不发平台会话，不重新实现 OAuth。
6. 精确方式 proof 只表示已选方式完成认证，不自动授予 Google 原始 canonicalIdentity 或可信邮箱。BA subject 仍映射相同 Integration/Domain 的 provider-account；供应商隐式邮箱关联保持关闭。
7. 安装默认供应商采用显式部署配置和稳定平台来源 key；复用现有安全来源创建/导入/绑定服务。配对及检查成功后才发布默认托管入口，不在代码/seed 内写密钥，不覆盖管理员发布选择。当前 dev 通过 CLI 配置与验收后设默认；保留原账号和供应商。

## Risks / Trade-offs

- 多实例配置切换：首版单进程 dev；保存版本与重启持久化验证，不宣称分布式实时同步完成。
- 社交云凭据：fixture 验证真实库/本地上游流程，真实 Google 等需操作者已有合法应用与授权，分别记录，不强制试登录发布。
- 管理面调用泄露：专用 Key、固定来源/无重定向、限量 JSON、超时、write-only 配置与权限测试。
- in-flight 登录与设置变化：本次会话记录方式版本，平台兑换时再次检查当前目录，不静默采用新旧配置。
- 禁用供应商方式仅停止新认证；既有平台 Session 使用既有平台暂停/撤销规则，不把供应商停用冒充全平台撤销。

## Migration Plan

运行供应商统一 TypeORM migration，建立设置表和服务端 Session 方法/版本字段，启动加载当前配置。平台无需身份迁移/回填/旧接口别名。默认配置由服务端部署值配对；本地测试可以生成专用管理 key，但值不输出或提交。无需清理现有用户或重置管理员。

## Verification

设置 read/update 权限、密钥不回显、输入/乐观冲突/候选初始化失败、重启/迁移重复运行；公开方法与 schema 就绪；实际 Better Auth 的邮箱和受控社交 OAuth fixture 及 OIDC 方法签名；平台完整目录/导入/发布/精确认证/UUID/会话/停用；后台保存与实际 Portal 页面；CLI 当前 dev config→登录→refresh/logout/default，文档实际记录。
