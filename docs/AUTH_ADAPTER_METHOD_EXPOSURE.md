# 供应商方法与项目暴露

日期：2026-10-02。实现基点：main `1901d3b`。变更 `auth-adapter-method-exposure`。

## 职责

| 适配器负责 | 平台负责 |
| --- | --- |
| 供应商已配置/开启哪些方式、可确认范围、默认列表 `listed` | 固定实例、凭据隔离、部署支持和安全输出 |
| 方法名称、可扩展 kind、交互、公开 Policy | 稳定唯一 Connection key、启停、排序 |
| 配置入口、供应商协议执行和本次身份核验 | 真实验证准入、Realm 发布、RCAM 与业务 Session |

Supabase 适配器只将“上游开关已开启且当前适配器有执行描述”的方式设为 `listed=true`。未配置、关闭或未实现项保持后台观测事实，但从默认方式表格隐藏；供应商配置链接和重新检查由插件提供。平台不按供应商名称、开关或是否保存路径决定列表。上游公开开关不能证明 Secret/回调全部有效，因此表格仍标“已开启”，不是“已完整验证”。当前 Supabase 默认方式表只有 Google；Microsoft、Apple、匿名、邮箱、手机号等由适配器知道上游状态，但没有对应执行描述时不展示。

## 唯一标识与调用

- `methodKey`：供应商实例内的方式标识，例如 Supabase 的 `google` 或 `azure`。
- `connectionKey`：平台稳定唯一可执行路径 ID；不同供应商的同名方式各自独立。复用原路径不重新生成 ID。
- `kind`：适配器给出的分组/展示类型，可扩展；不是必须传给 SDK 的供应商枚举。

```ts
const { data: config } = await auth.getConfig();
const selected = config.methods[0]; // UI 可以按名称/类型展示，再让用户选择
const result = await auth.beginRedirect({ connectionKey: selected.connectionKey });
```

SDK 精确 ID 选择只匹配此 Realm 的公开方法及交互；失败不选其它供应商，也不把凭据发到另一条路径。可选 kind 筛选仍可选择同类第一个已暴露方式。SDK 无 React、DOM 或供应商 SDK 依赖。

## 发布含义

发布是启用 Realm Binding，控制该项目公开 `GET /auth/realms/:realmKey/public-config`、SDK `getConfig()` 和登录准入。它不会复制供应商配置、密钥或创建用户。路径还必须满足已部署执行能力、有效配置、验证、来源/路径开关和准确的上游关闭证据。知道未发布路径的 ID 不能绕过服务端绑定校验。

安全公开方法由 `describePublicMethod` 返回；平台校验类型/形状和 Policy，自己添加唯一 ID、项目顺序及展示名称。公开 Runtime 清单已移除按 Google/password/federated 构造的分支。已有身份证明准入继续有效；新标签不授予任意 canonicalIdentity/verifiedEmail 信任。

## 本轮实际验收

- Provider Contract 20 tests、SDK 14 tests 通过。未知 `corporate-sso` 类型可按精确 ID 调用；错误 ID/交互不会调用替代路径。
- API 全认证 31 suites / 217 tests 通过，额外控制面 21 tests 通过；覆盖未知类型公开、缺描述拒绝发布及原密码/Google/OIDC/身份/会话行为。API TypeScript、Auth UI 和后台 production 构建通过。
- 后台 workflow 10 tests、原组件/登记 8 tests 通过。平台按插件 `listed` 渲染，即使 enabled=true 而 listed=false 也隐藏；已保存但插件隐藏的关闭路径不在默认列表。ID 可复制，官方外链安全，未实现项没有“接入此方式”按钮。
- 当前 dev Supabase 显式检查通过：适配器的默认列表只包含已实现的 Google；其余上游开关和关闭项保留在检查事实中，但不进入默认方式表。已部署且真实验证的 Google 在公共项目清单中保持同一 ID。
- 真实后台浏览器看到新列名、ID 和配置链接；默认方式表只显示适配器已实现的 Google，不再出现 anonymous_users、Apple、Microsoft 或关闭的 bitbucket/discord/facebook/snapchat 行。截图与布尔结果在忽略的 `.dev/auth-acceptance/method-exposure-admin*`。
- 共享 Auth UI 通过 SDK 精确选择原 Supabase Google ID；普通 Chrome 完成真实 Google 回调，返回 Portal。Session/刷新同用户/暂停隐藏及阻断新登录/暂停保留旧 Session/恢复/退出均通过；用户 UUID 与上轮相同。结果在忽略的 `probe-supabase-session-actions-result.json`。
- 本轮无管理 API、上游写入、数据结构迁移或历史配置回填。唯一一次首次 CLI 检查遇到开发 watch 重启，重读通过；没有用它判定供应商故障。真实后台验证首次选择器命中 Ant Design 的测量层，改用 columnheader 角色后通过，属于验收脚本问题。

代码/证据变更维护在当前 OpenSpec；旧管理流程仍暂缓。本轮临时浏览器测试 HTML 与本地测试 actor 已在验收结束清理，供应商与业务测试身份不随意删除。
