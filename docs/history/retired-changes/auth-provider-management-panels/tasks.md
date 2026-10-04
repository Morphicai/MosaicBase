# Tasks

> 2026-10-02 当前执行方向已收敛到 [auth-provider-probe-consumption](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/tasks.md)。本清单剩余管理/上游写入任务暂缓，插件容器与探测基础由新任务复用；下方勾选项表示历史完成事实，不表示新流程已经完成。不要继续以 Secrets Write 或真实上游写入作为首期消费接入前提。

## 1. 契约与授权前置

- [x] 1.1 在现有 Provider Contract 中增加可选管理面板标识、设置操作描述、受控供应商后台入口与读取/校验/更新结果类型；同步当前注册与调用方，验证 Contract 构建、重复/不匹配注册拒绝及无设置能力 Provider 的原行为，区分管理支持与 Runtime 支持，确保认证 SDK 不引入 React/DOM。
- [x] 1.2 复用当前管理授权/凭据刷新与原 Integration 重连，归一设置调用中的 401、403、权限不足和未知状态；用失效/缺 Scope fixture 验证拒绝写入、保留摘要、提供重新授权动作，并在旧变更中记录共享生命周期实际完成范围。

## 2. 服务端设置与 Supabase 管理

- [x] 2.1 实现 Supabase 安全设置读取与 `google.configure`、`redirects.ensure-platform-callback` 的操作校验；验证 Auth Config 含其他 Secret 时只返回白名单字段、已有 Secret 只返回存在性、空 Secret 保留、固定回调只追加且不覆盖原列表。
- [x] 2.2 实现 Integration 范围内的 settings/preview/update API，使用现有管理授权注入和审计，保存前校验 revision，保存后读回；通过 HTTP+实际 SQLite fixture 验证匿名/无权/跨项目/未知字段拒绝、预览无写入、并发冲突、部分字段更新、超时待确认以及响应/日志/审计无密钥。
- [ ] 2.3 将已验证设置更新接入现有目录与 readiness：保留本地开关/Realm 发布，Google 凭据或执行配置变化使旧试登录失效；验证未发布方式不自动发布、不创建业务用户/Session、上游关闭证据阻止新登录、未知结果不推断关闭或认证成功。
- [x] 2.4 实现 `runtime.prepare`：读取现有 Publishable Key，缺失时仅创建 publishable 并加密保存到原 Integration；验证读取复用、Secrets Write 403、空输入/固定项目、同授权并发合并、响应丢失不盲目创建、原 Google 草稿和试登录门槛保留；后台提供自动准备与精确权限/重新授权引导。

## 3. React 组件接入与后台

- [ ] 3.1 建立部署期组件注册表和来源详情的上游设置容器，按 providerKind/panelKey 加载，提供安全 props、固定 Integration 的 API client 和普通回调；验证 Provider fixture 可接入、重复键/缺组件可解释并保留供应商后台入口、来源切换与迟到响应隔离、面板故障不影响父应用。
- [ ] 3.2 编写 Supabase 自定义 React 面板，本地只提供 Google 开关/Client ID/Secret 替换和固定回调补齐，其余方式展示目录状态、项目级供应商后台入口及同步动作；验证受控链接指向当前项目且不携带 Token、输入校验、Secret 留空保留与提交后清理、权限不足与重新授权、可读回结果不同于真实登录通过。
- [ ] 3.3 父应用依据操作通知或管理员从供应商后台返回后的同步动作重新读取来源、方法目录和项目状态，处理未保存修改与 source 切换；用界面测试验证打开供应商页面/组件通知不能直接标记已开启/已验证/已发布，未实现管理不冒充上游不支持，同类多来源仍逐条管理。

## 4. 当前 dev 的闭环验收

- [x] 4.1 使用现有 Optimus CLI 通用 API 调用验收读取、预览、保存、结果重读和错误路径；记录 HTTP/业务结果、固定来源、差异及脱敏证据，验证预览不写入、revision 过期拒绝、父/子界面与 CLI 使用同一后端，不引入 CI 或重置当前 dev 数据。
- [ ] 4.2 使用已授权 Supabase 测试项目完成真实上游写入与读回验收（Google 配置及平台回调），并从管理后台验证面板交互与父应用刷新；记录授权读取与实际写权限结果、操作前后安全摘要和配置影响，不以预览、幂等无变化或 fixture 代替真实写入证据。
- [ ] 4.4 当前 Supabase 项目自动创建运行凭据的真实验收：读取现有 Key → 缺失时 POST 创建 → 加密保存 → 目录/后台刷新。当前实际 POST 返回 Secrets Write 403，待用户为原来源补齐权限并重新授权，不能以 fixture 代替真实创建成功。
- [ ] 4.3 使用实际 Google 应用凭据完成对应 Connection 的真实试登录和指定项目的 SDK/UI 验收；检查成功前不能发布，Google 控制台回调指向 Supabase、Supabase 允许平台业务回调。缺凭据时明确记录未验收并保持此项未完成，后续验收清理只处理本轮明确创建的测试资源。

## 5. 文档与交付

- [ ] 5.1 运行相关 API/后台可观察行为测试、Contract/API/UI 构建与 OpenSpec strict 校验，更新架构、接口、第三方组件接入示例及真实验收记录；提交代码，只有全部必需任务和真实证据齐备后才归档，旧授权变更的剩余任务单独如实跟踪。

## 执行顺序与准备信息

执行顺序：1 → 2 → 3 → 4 → 5。每个编号任务均有验证要求，跨层验收集中在第 4 组。已有实现读取后可复用，不重做授权服务或创建重复来源。

- Supabase：沿用当前已接入项目与 OAuth App，检查 Auth Read/Write；Publishable Key 自动读取使用 Secrets Read，缺失时自动创建另需 Secrets Write；扩大 App Scope 后原来源必须重新授权。
- 真实 Google：所选 Google OAuth 应用 Client ID、配对 Secret、Google 允许的 Supabase callback，以及一次可完成浏览器授权的测试账号。值通过本地受保护配置/界面提供，禁止进入文档和日志。
- 第三方扩展：使用一个测试 Provider 面板和操作 fixture 验证注册与父应用边界，本轮不新增生产供应商。
- 第一批第三方设置管理与真实登录只验收 Google；其他方式通过供应商后台配置与目录同步处理，未部署 Runtime 的方式保持不可发布。
- 数据：保持现有 Setup、来源、用户及会话；真实上游修改明确记录范围与前后差异。没有计划中的新表或数据回填。

## 2026-10-02 当前交付与停止点

用户将本轮收敛为完成当前小闭环后停止。已完成实际 Supabase 回调“读取→预览→写入→读回验证→后台同步”，不归档整个变更。真实 Google 配置写入和登录未验收；不继续扩大实施范围。

- 2.3：Google 设置 revision/readiness 接入已实现并有 Secret 变更失效测试；跨来源、发布状态及未知结果的完整验收保持待续。
- 3.1–3.3：React 注册表、统一容器和 Supabase 面板已经可用，10 项后台测试与真实页面检查通过；缺组件/面板故障、完整未保存输入和 Google 表单验收按原任务保持待续。
- 4.2：真实固定回调从空列表追加、API verified、后台显示已允许且按钮禁用；未进行真实 Google 配置写入，此项保持未完成。
- 4.3：Google 未配置配对 Client ID/Secret，上游保持关闭；按用户指示暂缓，不把当前管理授权/回调验收当作登录成功。
- 5.1：本轮 Contract 15、API 44、UI 10、CLI 16 项测试通过；API build 配置类型检查、后台构建通过。小闭环验收与组件接入文档已更新，提交形成检查点；剩余验收完成前不归档。

证据：[当前闭环验收](../../auth/records/AUTH_PROVIDER_MANAGEMENT_ACCEPTANCE_2026-10-02.md)，[组件接入](../../../AUTH_PROVIDER_ADMIN_COMPONENTS.md)。

## 2026-10-02 自动准备运行凭据

后续用户明确要求自动化获取 Key，不把手动创建/复制作为默认路径。OAuth 项目选择和 `runtime.prepare` 已共用可选 Management Adapter 准备能力；后台缺 Key 时引导到上游设置，保存后父应用重读。代码、规范与 fixture 已完成；当前原来源真实 GET /api-keys 为 200 且只有 legacy Keys，POST 创建为 403 / secrets:write，原 Integration/草稿保留，没有保存运行凭据或发布。真实成功验收 4.4 保持未完成。

后续暂停：用户确认仅完成当前代码/错误路径闭环后暂停，重新讨论认证供应商的控制边界。上次 OAuth callback 失败、旧 grant 保留，4.4 仍未完成；已新增安全的 callback 阶段提示与相关测试，不继续重复请求授权或创建上游 Key。
