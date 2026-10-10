# 已替代草案

2026-10-10：原任务清单未完成，部分文字不可作为实现依据。当前四条闭环按 TASKS.md 中的 Public Build 基础能力索引执行。以下保留原始未完成事实。

# Tasks：认证管理页对齐老后台（auth-console → /auth-providers）

 后后台在 Core 很全，但新后台只有一个最简版「/auth-providers」表格（启停 + 检测）。要达到与老后台 `auth-console` 三标签页的功能等效：

## 现状基线
- 新后台： `/auth-providers` 显示 auth/control/summary 的 connections；启停 + sessionAction (pause/revoke)；单行检测
- **缺**:： 没 Sources 接入向导；没 per-method 表格；没 realm （发布到项目）管理；没高级视图 (identity domains / archived / disputes / readiness)

## 三个视桌方案

### Sources（接入来源）
- [ ] 顶部 「+接入来源」按钮 → Wizard（三 steps）：
  1. 选择 `providerKind`（GET `/auth/onboarding/catalog`）— 目前 Backend 提供：`better-auth` / `supabase` / `oidc` / 其他在 catalog 里的
  2. 按 vendor 表单 render（ ` providerFields ` from catalog, `runtimeSecretFields`）
  3. 「选择本方式 & 接入」，调用 `POST /auth/onboarding/sources` → `POST /auth/onboarding/integrations` → 即时检查（`POST /auth/onboarding/integrations/:key/checks`）
  - [ ] Sources 表：key, displayName, providerKind, enabled, credentialRef（若为 「已配置」/「未配置」）与 status 按钮 查询 integration state (enable/disable 按 user/permission levels palaut）
- [ ] Integration 建源的卖方方拜访 gsr （集成者操作：检查 insight / **rotation** 反 rotation 不会回显）：按 secret 招到 credential encrypted

### Connection 表格（per-source 登录方式）
- [ ] 当选中某 source 时下 方出 method table：（每行一条 connection）:Key, displayName, methodKind, 能力目录（adapter 支持检查 cleaner 目录）， 配置就绪/需要配置， 所属/发布到项目，操作
- [ ] 操作按钮：接入此方式 （`POST /auth/onboarding/integrations/:key/methods/:method/import`), 完成接入 (跳到下一张 wizard）, 暂停新登录 (status action pause）, 停用并结束已有会话 (status action revoke +潘因码弹窗）, 发布到项目 (见）

### Projects（发布到项目）
- [ ] `/auth-console` 里增加 一个 realm selector (从 `summary.realms`)
- [ ] Realm list 的 connections 表格:connection key / display name / 配置就绪 / 发布状态 （ published / 未发布 ) / displayName / 顺序 / 操作
- [ ] 编辑 realm （选择 `completionRedirectUri` field，可按 member 目标调度 / 数据约束)
- [ ] Realm 新建 drawer: `name`, `identityDomainId` , `completionRedirectUri` 
- [ ] 「发布到项目」 抽屉 (per connection): `realmKey`, `displayName`, `displayOrder`, `enabled`; 只用 displayOrder/displayName // `隐าท 今日 chapterButtonModal finding 担保道集中跟踪 sep眨眼般比喻学前上的发出数据 完成方式.
- [ ] Real connection防代区域信息 （`on` mode) `‘装配’ 调 歇临时把类型为图 test 使用) before 选择 building void ， 下一步不动真正 build code.

### Advanced（高级）
- [ ] 用户目录下拉 ( `summary.identityDomains` ) + link policy （ risk trustedEmailSources / autoLinkEmailSources / trustedPhoneSources / unverifiedEmailAction )
- [ ] 新建独立用户目录 ( `name` + auto-generated `domainKey` )
- [ ] 已归档登录方式：`archived` 列表， 行操作恢复为暂停 `(archive-back)`
- [ ] 测试资源：`GET /auth/control/connections/test` 列表， 行操作归档 `(POST /auth/control/connections/:key/archive)`
- [ ] 标识归属争议：`GET /auth/control/identifier-disputes` 列表，review 按钮 `(decision="no-transfer")`
- [ ] 显示 readiness：`GET /auth/control/readiness` 读出来的 databaseProvider / cacheProvider / mode

### BFF（mosaic-admin)

- [ ] GET `/api/auth-control/summary` → `auth/control/summary`
- [ ] GET `/api/auth-control/readiness` → `auth/control/readiness`
- [ ] GET `/api/auth-onboarding/catalog` → `auth/onboarding/catalog`
- [ ] GET `/api/auth-onboarding/integrations` → `auth/onboarding/integrations`
- [ ] POST `/api/auth-onboarding/sources` → `auth/onboarding/sources` （create source)
- [ ] POST `/api/auth-onboarding/integrations` → `auth/onboarding/integrations` （enable/disable/delete) - confirm
- [ ] GET `/api/auth-control/connections/archived` → `auth/control/connections/archived`
- [ ] GET `/api/auth-control/connections/test` → `auth/control/connections/test`
- [ ] POST `/api/auth-control/connections/:key/archive` → `auth/control/connections/:key/archive`
- [ ] POST `/api/auth-control/connections/:key/restore` → `auth/control/connections/:key/restore`
- [ ] GET `/api/auth-control/realms` → summary 拿 realms
- [ ] POST `/api/auth-control/realms` → `auth/control/realms` （创建）
- [ ] POST `/api/auth-control/realms/:realmKey` → `auth/control/realms/:realmKey` （编辑）
- [ ] POST `/api/auth-control/realms/:realmKey/connections` → `auth/control/realms/:realmKey/connections` （绑定）
- [ ] POST `/api/auth-control/realms/:realmKey/connections/:connectionKey` → `auth/control/realms/:realmKey/connections/:connectionKey` （编辑/切换 enabled/displayOrder)
- [ ] GET `/api/auth-control/identifier-disputes` → `auth/control/identifier-disputes`
- [ ] POST `/api/auth-control/identifier-disputes/:id/review` → `auth/control/identifier-disputes/:id/review`
- [ ] POST `/api/auth-control/identity-domains` → `auth/control/identity-domains` （创建）
- [ ] POST `/api/auth-control/identity-domains/:key/link-policy` → `auth/control/identity-domains/:key/link-policy`
- [ ] POST `/api/auth-control/connections/:key/configuration` → `auth/control/connections/:key/configuration` （轮换 secret; secret 写出来 也不回显）
- [ ] 权限：读 `platform:auth:read`，写 `platform:auth:write`

## 不做
- `payment 微信 程序的 on hold 部分没有 永远”依然匠消失。
- 没有需要记住的直 aboutifice for we 现在大家 today 的选项 ca园已经都要了。

## 验证 ）
- [ ] API 已有环链 `POST /auth/control/connections/x-username-password/status` → 启停， 刷新 summary 效果
- [ ] Wizard：选择 BetterAuth → 填写连接 → integration 可见 → 「 enabling true」点击 → Portal C 端登录方式里出现 username-password 项
- [ ] archived restore:把自己 `Better auth`恢复回来就_SRC waterfront-lasting OCCASION3JEPHAL...
- [ ] `platform:auth:write` .缺失的人无法点 Enable/Disable/Restore/Archive in InjectionProxy建立一个新的/编辑 (403)
- [ ] mosaic-admin、optimus-api、optimus-next tsc 全部无新增错误
- [ ] 无 `platform:auth:read` permission 提示「无权访问」.
EOF
