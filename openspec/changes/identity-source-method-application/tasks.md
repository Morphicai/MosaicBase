# Tasks

## 1. P1 消费策略归位（来源 → 方式，零兼容）

- [x] 1.1 控制面与 onboarding 写入路径拒收来源层 loginDomains/ssoEnforced，读取侧移除合并回退（collectLoginDomainClaims 删除）；方式层校验（格式/应用内唯一/防锁死护栏/管理域拒受理）为唯一权威；`AuthProviderSourceService.resolve` 返回拆 protocolConfig/policyConfig 两段，`configFingerprint` 改为只哈希来源层协议键白名单（含 redirectUri；防锁死护栏的字段对比同属该白名单）；验证：auth-control-plane 与 auth-source-configuration 套件通过 + 新增拒写用例 + 指纹白名单用例（策略变更不作废在途事务、协议变更作废）
- [x] 1.2 来源层存量 loginDomains/ssoEnforced 一次性迁移到派生方式（幂等脚本，dry-run + 执行两阶段），移除清单写实：来源 publicConfig JSON 键 + onboarding manifest 的 runtimePublicFields 两项；验证：迁移前后有效声明逐行一致的对账报告
- [x] 1.3 管理 UI：来源表单移除「登录域名/强制 SSO」字段，方式（连接）编辑承载策略（P1 阶段管理域仍建直连连接，OIDC 派生入管理域见 2.4/2.5）；验证：mosaic-admin typecheck/test/build + check:admin-ui
- [x] 1.4 应用间隔离用例：同域名跨应用互不冲突、admin-app enforced 不约束 C 端账号（identity-application-model 新语义）；验证：auth-sso-discovery/auth-sso-enforcement 新增用例通过

## 2. P2 应用一等公民 + 统一链

- [x] 2.1 `AuthApplicationEntity`（key/name/入口语义/`sessionIssuerRef`/`completionPolicyRef`；**不持封闭类型枚举、无 entryKind**；入口配置值存 Realm 行）+ 内置 `client-app`/`admin-app` 迁移；**Realm 增加标量 applicationKey 引用，方式不持标量 applicationKey——方式对应用的关联只经发布关系**（既有 binding 表演进为「方式 × 应用入口」发布记录）；entryDomain 存量行映射内置应用后删列（TypeORM 迁移，幂等）；验证：迁移在 sqlite/MySQL profile 下可重放 + 代码基线无按 applicationKey 值分支（`=== 'admin-app'` 之类）的静态检查用例
- [x] 2.2 统一链事务携带应用归属；关卡③由 entryDomain 相等判定改写为「事务 applicationKey ∈ 方式已发布应用集合」（begin/complete/challengeStatus 等各处统一替换）；begin/callback 按事务应用分流；C 端 begin 语义不变；configFingerprint 重定后「协议配置变更使旧事务失效、纯策略变更不误伤在途事务」用例固化；验证：统一链 HTTP+SQLite 套件全绿 + 新增应用归属与事务失效用例
- [x] 2.2a 应用注册与方式发布/解绑控制面端点：创建应用（受授权管理员、审计）、方式向应用发布/解绑（启停/排序/会话处置语义沿用既有 binding）；验证：新端点的 HTTP+SQLite 验收用例 + 权限基线快照更新
- [x] 2.3 admin-app 完成策略处理器：预绑定判定、不自动注册、一次性票据、绑定令牌逻辑迁入统一链完成策略（逻辑迁移不新写）；既有 admin-sso begin 端点直接删除（零兼容，不留别名），exchange 保留为 BFF 边界；AdminAuthIdentity 查找键由 connectionId 演进为方式引用，既有预绑定行幂等重挂（唯一索引语义不变，迁移可重放）；验证：管理端 SSO Keycloak probe 复跑通过（scripts/auth-admin-sso-probe.sh），admin-sso-completion/admin-identity-link 套件通过，预绑定行迁移对账一致
- [x] 2.4 importMethod 演进为按（上游方式 × 目标应用）派生方式；派生方式 credentialRef 置空回落来源行（D3 语义）；验证：同一 Keycloak 来源派生两个方式分别发布 client-app/admin-app 的验收用例
- [x] 2.5 管理 UI 三段式重排：供应商来源 / 登录方式（含发布目标应用与策略）/ 应用；管理域对话框删除 sourceKind 白名单，OIDC 类供应商全域可选（依赖 2.4 派生语义）；auth-sdk/auth-ui 内部字段名随方式/应用模型演进（对外形状不变）；验证：界面约定检查 + 双语 + 键盘/错误态 + auth-sdk node --test + auth-ui 构建与 SSR 检查

## 3. P3 能力萃取（组合式包先行，存储适配为延期期权）

- [ ] 3.1 抽 `@mosaic-base/auth` 能力包（实体与迁移 + 统一链 + 控制面 + providers），TypeORM 共享宿主 DataSource；暴露组合 API `createAuthCapability({ dataSource, auditSink, userDirectory, sessionStore })`，Core 经其完成初始化并挂载；验证：包内闭环验收（sqlite HTTP 套件收口到包内）+ Core 集成 smoke
- [ ] 3.2 供应商实现迁出为 `@mosaic-base/auth-providers`（registry + adapter + driver），依赖 auth-provider-contract；构建与部署同步：pnpm workspace、Docker COPY、compose、CI 打包校验；验证：`pnpm check:ports`、compose 构建、licenses 检查
- [x] 3.3 随包化盘点补齐 auth-local-identity-providers 微信 Driver 的 spec delta 入主规范；验证：openspec validate --specs --strict
- [x] 3.4 供应商契约以 spec 固化：adapter 契约（manifest/inspect/checkRuntime/describeMethod/normalize）与来源目录形态在 auth-provider-extension spec 补 requirement（后台开发者视角的可验收承诺）；验证：openspec validate --strict + 契约单测对照
- [ ] 3.5（延期期权，不启动）StorageAdapter SPI + 独立开源分发：触发条件=出现真实第二个消费者且需独立数据库/ORM；届时立项评估 semver/发布流程

## 4. 文档与收尾

- [x] 4.1 AUTH_ARCHITECTURE.md 架构图重写、AUTH_ADMIN_CONFIGURATION_DESIGN.md 三段式重写、AUTH_ADMIN_SSO.md 与 AUTH_REALM_DOMAIN_EXAMPLES.md 按新模型更新并保留旧版指针；验证：check:docs + check-docs.test
- [x] 4.2 主需求 §9 与 TASKS.md 登记状态；验证：链接有效
- [x] 4.3 联调复验：Keycloak 双线（C 端 alice@corp.test 域名路由 + 强制；管理端 alice→admin 预绑定登录）在新模型下复跑通过；验证：scripts/auth-sso-probe.sh 与 scripts/auth-admin-sso-probe.sh 输出留档
- [x] 4.4 `pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`pnpm check:ports`、`pnpm check:licenses`、`openspec validate --strict`、`git diff --check` 通过；权限基线快照复跑无意外 diff
