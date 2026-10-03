# 供应商方法与项目暴露

日期：2026-10-02。实现基点：main `1901d3b`。变更 `auth-adapter-method-exposure`。

## 目标职责模型（2026-10-02 review）

后台的“登录方式”表是**供应商能力目录**，不是前台可登录清单。适配器负责告诉平台当前供应商已经配置/开启哪些方式，以及每种方式采用哪种通用交互；平台再叠加适配器是否有执行 Runtime、是否创建了本地 Connection、是否试登录通过和是否发布到项目。

| 适配器负责 | 平台负责 |
| --- | --- |
| 供应商已配置/开启的方式与检查范围 | Connection、Realm、Domain、凭据隔离 |
| `methodKey`、显示名称、通用交互类型 | 唯一 `connectionKey`、排序、启停 |
| 供应商控制台入口与配置引导 | 试登录、发布、会话、RCAM、业务 Session |
| 内部 Runtime 构造、供应商身份核验 | 通用事务、重放防护、公开 API/SDK 准入 |

适配器返回的交互类型只有三类：

- `redirect`：跳转供应商，完成 OAuth/OIDC/PKCE 回调。
- `credential-request`：根据适配器提供的安全字段描述收集输入，例如邮箱/密码。
- `challenge`：验证码、OTP、设备确认等挑战流程。

`supabase-google`、`supabase-social`、`auth0-driver` 等是适配器内部实现名称，不能进入平台公开 API、SDK 或 UI 协议。平台核心只按交互类型调度，不能根据供应商名称写分支。

## 两个目录必须分开

1. **供应商能力目录**：展示适配器探测到的已开启方式。Apple、Microsoft、GitHub、邮箱、手机号等可以出现在这里，即使当前还没有平台 Runtime。
2. **项目公开登录清单**：只包含已经创建 Connection、适配器有执行描述、配置检查通过并发布到 Realm；试登录结果是可选状态的方式。只有这部分返回给 C 端 API 和 SDK。

因此“适配器暂不支持”表示供应商已经开启，但当前部署缺少可执行 Runtime。它不能发布，但应该留在后台能力目录中，让管理员知道供应商已经具备该能力。

## 唯一标识与调用

- `methodKey`：供应商实例内的方式标识，例如 Supabase 的 `google` 或 `azure`。
- `connectionKey`：平台稳定唯一可执行路径 ID；不同供应商的同名方式各自独立。复用原路径不重新生成 ID。
- `kind`：适配器给出的分组/展示类型，可扩展；不是必须传给 SDK 的供应商枚举。

```ts
const { data: config } = await auth.getConfig();
const selected = config.methods[0]; // UI 可以按名称/类型展示，再让用户选择
const result = await auth.begin({ connectionKey: selected.connectionKey });
```

SDK 精确 ID 选择只匹配此 Realm 的公开方法及交互；失败不选其它供应商，也不把凭据发到另一条路径。SDK 的核心调用是 `begin({ connectionKey })`，根据返回的 `interaction` 选择跳转、输入或挑战界面。`kind` 只作为适配器提供的展示标签，核心不得依赖它。SDK 无 React、DOM 或供应商 SDK 依赖。

## 发布含义

发布是启用 Realm Binding，控制该项目公开 `GET /auth/realms/:realmKey/public-config`、SDK `getConfig()` 和登录准入。它不会复制供应商配置、密钥或创建用户。路径还必须满足已部署执行能力、有效配置、来源/路径开关和准确的上游关闭证据，试登录可选。知道未发布路径的 ID 不能绕过服务端绑定校验。

项目管理表展示 summary 的全部可见标准路径，不维护 Google/password/federated 白名单。按钮预览直接读取当前 Realm 的公开配置，配置检查和可选试登录分别展示；API/SDK/预览/默认 Auth UI 使用 displayOrder、connectionKey 的稳定顺序。发布与取消发布的自动闭环见 [2026-10-03 验收](AUTH_PROJECT_PUBLICATION_ACCEPTANCE_2026-10-03.md)。

安全公开方法由 `describePublicMethod` 返回；平台校验类型/形状和 Policy，自己添加唯一 ID、项目顺序及展示名称。公开 Runtime 清单已移除按 Google/password/federated 构造的分支。已有身份证明准入继续有效；新标签不授予任意 canonicalIdentity/verifiedEmail 信任。

## 本轮实际验收

- Provider Contract 20 tests、SDK 15 tests 通过。未知 `corporate-sso` 类型可按精确 ID 调用；错误 ID/交互不会调用替代路径。
- API 全认证 32 suites / 220 tests 通过，额外控制面 21 tests 通过；覆盖未知类型公开、缺描述拒绝发布及原密码/Google/OIDC/身份/会话行为。API TypeScript、Auth UI 和后台 production 构建通过。
- 后台 workflow 10 tests、原组件/登记 8 tests 通过；HTTP/SQLite generic redirect import 13 tests 通过。平台按插件 `listed` 渲染，即使 enabled=true 而 listed=false 也隐藏；已保存但插件隐藏的关闭路径不在默认列表。ID 可复制，官方外链安全；未实现的输入/挑战方式没有“接入此方式”按钮，已实现的 redirect 方式可以接入后试登录。
- 当前 dev Supabase 显式检查通过：适配器目录包含上游已开启的多种方式；Google、Apple、Microsoft 等 redirect 方式由通用 Runtime 标为“已支持”，邮箱/手机号/匿名方式仍等待各自 Runtime。已部署且真实验证的 Google 在公共项目清单中保持同一 ID。
- 真实后台浏览器看到供应商能力目录、适配器支持、平台路径、登录验证和已暴露项目列；Supabase 的 Google、Apple、Microsoft 等已开启方式均可见，关闭项不显示。截图与布尔结果在忽略的 `.dev/auth-acceptance/method-exposure-admin*`。
- 共享 Auth UI 通过 SDK 精确选择原 Supabase Google ID；普通 Chrome 完成真实 Google 回调，返回 Portal。Session/刷新同用户/暂停隐藏及阻断新登录/暂停保留旧 Session/恢复/退出均通过；用户 UUID 与上轮相同。结果在忽略的 `probe-supabase-session-actions-result.json`。
- 本轮无管理 API、上游写入、数据结构迁移或历史配置回填。唯一一次首次 CLI 检查遇到开发 watch 重启，重读通过；没有用它判定供应商故障。真实后台验证首次选择器命中 Ant Design 的测量层，改用 columnheader 角色后通过，属于验收脚本问题。

代码/证据变更维护在当前 OpenSpec；旧管理流程仍暂缓。本轮临时浏览器测试 HTML 与本地测试 actor 已在验收结束清理，供应商与业务测试身份不随意删除。


## Runtime 实施进度

已完成通用 SDK `begin({ connectionKey })` 和 Supabase 跳转型第三方 Runtime。Supabase 适配器对 Google 使用专用证明，对 Apple、Microsoft、GitHub、Kakao 等跳转方式使用统一 PKCE 交换和 Supabase Auth 用户验证。公开协议不包含 `supabase-social` Driver 名称，只返回 redirect 交互。邮箱、手机号/OTP、匿名方式仍只保留能力目录，等待后续 Runtime。
