# Tasks

> 本文件记录实施与验收状态。规划基线 main `e195946`，当前实施基点 `767184b`；规划时未修改业务代码。用户已授权持续实施，只有实现和实际证据齐备后勾选，无需逐步确认。

## 1. 统一插件边界与契约

- [x] 1.1 在现有 Provider Extension/Config/Probe 类型中落实 inspection、coverage、逐方法配置状态、引导动作和服务端方法描述；明确 ready 不等于真实登录、方法键独立于 kind、Runtime 为插件内部能力。验证 Contract 构建和安全输出，保持 SDK 核心无 React/DOM。
- [x] 1.2 接通统一部署插件登记，支持供应商多个内部 Driver 与多个供应商复用 OIDC；以独立第三方 fixture 验证新插件无需平台 providerKind 分支、重复/未授权登记拒绝及方法描述不能引用未登记 Runtime。

## 2. 供应商插件实现

- [x] 2.1 改造 Supabase 连接规范化、公共 Key 和原 Probe/Google Driver 的调用方，使用统一 `clientKey`，支持有效 Publishable/anon 公共类型、拒绝 service_role/secret/signing secret，不保留 publishableKey alias。验证正确公共 Key 请求、错误 Key、URL/issuer/回调固定、保存与输出脱敏，以及原 PKCE/本次 Google 证明验证不被削弱。
- [x] 2.2 Supabase inspection 返回 settings 可确认的开关、注册能力、时间/范围/缺项/官方后台动作；未知上游键可展示、未部署方式不可执行、不把 email 开关当作全部邮箱能力。用无管理 Token fixture 验证 enabled/disabled/unknown、缺 Key/超时/未知响应，以及检查不创建平台账号/Session、不发管理或上游写请求。
- [x] 2.3 实现 Auth0 的有界 OIDC Discovery/JWKS inspection，默认托管方法、内部目录 partial/unknown；明确 Google Connection 只能由插件配置声明并用原证据规则试登录。验证 issuer/端点/算法错误拒绝、缺 Client 配置准确、协议探测不冒充 Client Secret/方法验证，不调用 Management API 或抓取登录页面。
- [x] 2.4 Better Auth/标准 OIDC 接入同一检查契约与插件连接规范化，保留当前邮箱密码/OIDC 试点；验证无需管理 API、不虚构 Google 能力，并回归平台内置密码插件的现有配置/认证行为。

## 3. 平台编排与默认路径收敛

- [x] 3.1 改造现有来源编排接入 `inspection`/`inspect` API，统一缓存/显式刷新/安全快照持久化；GET methods 使用同一结果，不因已有旧目录跳过当前 Probe。通过 HTTP+SQLite 验证权限、固定实例、首次/过期/显式检查、同实例并发合并，以及删除后迟到结果不能复建来源。
- [x] 3.2 方法导入由插件描述生成 Runtime 配置，来源检查中的供应商条件移至插件，平台保留范围/凭据隔离、稳定指纹、准入和策略。验证同类多个方法分别接入、重复导入复用、配置更改失效、刷新时间/名称不失效、未知保留历史、明确关闭阻断；未试登录不阻止发布；未发布路径不得创建业务 Session。
- [x] 3.3 将管理 OAuth/Settings/周期 rediscover 从当前默认模块装配与路由移出，统一 UI/CLI 调用并删除旧端点别名/仅为旧流程存在的委托。逐项列出未来管理扩展保留代码与历史记录；验证主流程和默认后台均不访问 Management API，不依赖 provisioningCredentialRef、App Secret 或写权限。

## 4. 后台插件接入

- [x] 4.1 复用 React 注册表和现有字段控件建立「接入与检查」容器，按部署插件加载自定义组件，无设置读写 capability 也能显示；提供固定范围的连接保存/inspect、主题、busy、onChanged/onDirtyChange。验证第三方 fixture、缺组件/错误边界、来源切换迟到响应、未保存输入和新输入 Secret 清理。
- [x] 4.2 Supabase 插件界面提供项目地址/公共 Key/平台固定回调及项目后台入口，Auth0 插件提供运行应用配置、托管入口及可选准确 Connection。移除主页面的 OAuth 项目选择、Secrets Scope、Google Client ID/Secret 编辑、自动 Key 创建与供应商专用判断；验证安全外链、无重复录入上游 Google 凭据及外部导航不标记已配置。
- [x] 4.3 来源详情与项目发布消费统一状态，按探测/支持/试登录/本地开关/发布展示，插件通知后服务端重读；保持多供应商同类路径。通过界面行为测试验证未部署/未验证不可发布、试登录后刷新、暂停/恢复保留发布选择及结果 unknown 可解释。

## 5. 当前 dev 与消费端闭环

- [x] 5.1 用现有 Optimus CLI 通用 API 在当前 dev 验收连接保存、inspection/inspect、方法导入/重复复用、权限拒绝、错误 Key 和未知结果；记录 HTTP、业务码、范围和安全前后差异，不加 CI/专用场景引擎，不打印凭据。只读操作及断言自动化，真实连接输入通过受保护配置。
- [x] 5.2 当前 Supabase 项目提供有效公共客户端 Key 后完成无管理授权的真实 Probe→原 Google 路径试登录→Realm 发布→SDK/Auth UI/Portal 登录→Session/退出/暂停；记录实际外部请求与浏览器证据。无需提供管理 App 或重配已存在 Google；外部回调/算法不满足时记录确切缺项，不用 fixture 代替通过。
- [x] 5.3 当前 Auth0 运行应用完成无 M2M 的 OIDC Probe→托管试登录→项目发布→SDK/UI 登录/Session/退出；明确托管与具体 Google 证据区别。回归精确路径失败不转移、SSR 请求隔离/订阅及 Better Auth 现有托管路径；测试只覆盖本轮具体风险。
- [x] 5.4 运行相关 Contract/API/UI/SDK 行为测试和构建、OpenSpec strict 校验；更新技术说明、当前架构与真实验收证据，标注旧管理变更暂缓和剩余事项，提交可审查代码。必需真实验收未通过则保持任务未完成，不归档。

## 阶段交付与依赖

| 阶段 | 前置 | 可交付结果 |
| --- | --- | --- |
| 1 | 已确认的职责方案 | 契约与第三方注册 fixture 可审查 |
| 2 | 1 | 两个真实供应商 inspection 的无管理 API 行为可验证 |
| 3 | 1、2 | 后端可通过 CLI 完成保存、检查、导入与准入判断 |
| 4 | 1、3 | 管理后台完成插件引导和发布操作 |
| 5 | 2、3、4 | 当前 dev 的外部认证和 C 端消费证据 |

先完成 1→2→3 的后端小闭环，再接 4 的界面。每阶段独立记录结果，用户不必逐步确认。规划完成不表示实施任务完成。

## 验收准备和数据范围

- Supabase：现有固定项目地址、有效公共客户端 Key、已配置的 Google 和允许的平台 callback，以及可完成授权的测试账号。运行 Key 已通过受保护环境注入并保存；用户已在上游配置带 state 的平台回调。不是管理 OAuth 的前提。
- Auth0：现有运行 Application 的 issuer/Client ID/对应运行凭据及 Allowed Callback URLs；没有 M2M 也可验收托管路径。
- Better Auth：现有本地服务和运行 Client，沿用受保护环境配置；Google 尚未实施，不纳入本轮成功宣称。
- 数据：先盘点当前来源/路径/用户引用，优先就地保存当前字段。必要的 auth 测试基线清理必须有明确来源和影响记录，不能重置 Setup 或业务数据；有用户关系的来源遵循既有删除/身份安全规则。
- 没有新表预期；若必须修改结构，补充具体设计并使用统一 TypeORM 迁移，SQLite/MySQL 同一逻辑。

## 当前检查点（2026-10-02）

- Contract 18、后台 16、SDK 13、CLI 16、Better Auth service 2 项通过。API 全认证模块 31 suite/213 项通过，最终准入/检查调整 3 suite/24 项通过；Supabase Google 19 项包含严格 HS256 Auth 服务验证和非对称拒绝路径。Contract/API TypeScript/后台 production 构建通过，OpenSpec strict 校验通过。
- Supabase：无管理授权的当前项目公共 Key 保存、公开 Probe、原路径复用、真实 Google 试登录、项目发布、共享 SDK/Auth UI/Portal 业务 Session、刷新同用户、暂停隐藏/拒绝新登录/保留已有 Session、恢复及退出通过。首次返回原 Site URL 的证据保留，用户修改 Redirect URLs 后完成真实平台回调。
- Auth0：只读备份复用同租户原 RP 配置，无管理 API，托管 Probe/试登录/发布/真实 Portal Session/刷新/退出通过。没有恢复旧账号或身份，也不把托管证据当作所有社交方式的成功。
- Better Auth：真实本地 OIDC/密码链路通过；第一次缺 Realm 返回地址与两个供应商用户的实际影响已记录，第二次正确回跳并退出。没有新增 Google。
- Native：真实 CLI 注册/登录/Session/刷新/退出及 Portal 共享 UI 登录通过；新增一个明确命名的测试用户。
- 清理：旧管理协调器/页面/默认端点、未使用的管理发现 DTO、重复默认 Probe Registry 装配、旧管理字段与指纹分支已移出/删除；独立 Adapter/Probe/纯设置及其测试作为未来扩展保留，不是默认流程。没有 API alias、旧字段转换或 dev 数据回填。
- 管理员密码与当前 Setup 不匹配；使用 dev 签名配置建立 15 分钟本地测试 actor 经真实 Gateway 权限校验，不修改账号密码，不把它当作管理员密码登录证据。验收结束清理本轮 actor。

详细请求/结果、上游失败、安全边界与数据影响见 [实际验收记录](../../../../docs/history/auth/records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。其它管理变更未完成事项继续暂缓。
