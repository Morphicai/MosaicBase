# T08 用户与认证管理 — verification

## 范围与目标

管理后台覆盖：运营账号（CRUD、启停、重置密码、角色绑定、删除前自己保护）、角色（CRUD + 权限码分配 + 删除绑定保护）、C 端用户（列表/详情/启停）、认证来源（列表/启停/检测 + 秘密不回显）。

需求：PB-08、PB-02 管理页、PB-11 授权 / 秘密回显、PB-15；验收场景 A-06、A-07、A-09 账号部分。

## 范围外（按 T08 § 4 不包含）

* 不重新设计 RCAM / 不补真实云登录 OAuth / 不补原生短信 / 扫码；只补供应商秘密不回显与启停发布的面板。

## 后端已交付

### 平台账号（11 个端点，源自 Core `system/user`）
| 端点 | 权限 |
| --- | --- |
| GET `/user/me` | AllowNoPerm |
| GET `/user/list` | platform:user:read |
| GET `/user/one/info`, GET `/user/:id/role` | platform:user:read |
| POST `/register`（创建账号，BFF 使用） | AllowAnonymous（BFF 注入 platform:user:write 门控） |
| PUT `/user` 编辑、PUT `/user/status/change` | platform:user:write |
| PUT `/user/password/reset/:id` 重置默认密码 | platform:user:write |
| POST `/user/role/update` 绑定 / 解绑 | platform:user:write |
| DELETE `/user/:id` 虚拟删除 | platform:user:write |
| `POST /update/token`、`POST /changePassword` | / |

### 角色（10 个端点）
| 端点 | 权限 |
| --- | --- |
| GET `/role/list` | platform:role:read |
| GET `/role/one/:id/perms` | platform:role:read |
| GET `/role/grantable-catalog` | platform:permission:write |
| POST `/role` | platform:role:write |
| PUT `/role` | platform:role:write |
| PUT `/role/:id/perms` | platform:permission:write |
| DELETE `/role/:id`（绑定保护) | platform:role:write |
| role leaders | platform:role:read / write |

### C 端用户（T08 新增 3 个管理面端点）
| 端点 | 权限 |
| --- | --- |
| GET `/client-user/admin/list`（含外部身份最近一条 issuer） | platform:client-user:read |
| GET `/client-user/admin/:id`（含全部外部身份绑定, 脱敏） | platform:client-user:read |
| PUT `/client-user/admin/:id/status`（active/banned） | platform:client-user:write |

权限目录 `packages/platform-permissions/src/index.ts` 新增 `client-user: { read, write }`。

### 认证来源（auth/control + auth/credentials）
* GET `/auth/control/summary`：identityDomains / realms / connections（含 `enabled`, `archivedAt`, `creden.tialRef`）与 bindings。
* POST `/auth/control/connections/:key/status`（`enabled` / `sessionAction: pause|revoke`）。
* POST `/auth/onboarding/connections/:key/check`：检测
* GET `/auth/credentials/:ref`：仅返回元数据，不回显 secret。
* 副端：`GET /auth/control/connections/archived` / `GET /auth/control/connections/test`。

## BFF（mosaic-admin）

`packages/mosaic-admin/src/lib/server-api.ts` 增加路由：

* GET/POST `/api/users`；PUT/DELETE `/api/users/:id`；PUT `/api/users/:id/status`（不能停自），POST `/api/users/:id/reset-password`；POST `/api/users`（= Core `/register`，前端唯一创建路口）
* GET/POST `/api/roles`；PUT/DELETE `/api/roles/:id`；GET `/api/roles/:id/perms`，PUT `/api/roles/:id/perms`；GET `/api/roles/grantable-catalog`（platform:permission:write 才能用）
* GET `/api/client-users`，GET `/api/client-users/:id`，PUT `/api/client-users/:id`（active/banned）
* GET `/api/auth-providers`；POST `/api/auth-providers/:key/status`（enabled+sessionAction），POST `/api/auth-providers/:key/check`

`core.ts` 适配 25 个新函数（`adminUser*`、`role*`、`clientUser*`、`authControl*`/`authConnection*`）。

## 新页面（共 4 个 + 导航）

| URL | 用途 | 必备权限 |
| --- | --- | --- |
| `/users` | 运营账号：搜索、状态筛选、停用 / 启用 / 编辑 / 重置密码 / 删除（停用自己在前端与 BFF 双锁） | platform:user:read / write |
| `/roles` | 角色：创建、编辑、删除（绑定保护错误透传），「权限」对话框从 `grantable-catalog` 勾选 | platform:role:read / write; permission:write 才能配权限 |
| `/client-users` | C 端列表 + 详情 + 启停；外部身份用列表一条 issuer 展示 | platform:client-user:read / write |
| `/auth-providers` | 认证来源面板（connections、realms）；「启用 / 停用」弹出 pause|revoke 选择；「检测」调用 `/check` | platform:auth:read / write |

导航 `workspace-shell.tsx` 加「用户与访问」按各自 `read` 权限配置。

## 管理员恢复 CLI

`optimus-cli` 新增 `admin reset-password <account>`：
* `packages/optimus-cli/src/commands/admin-recovery.mjs` 本机直连 SQLite（`better-sqlite3` + `bcryptjs`），严格匹配 `account` + `is_deleted=1` 的记录，重置 `password`+`salt` 到一次性随机词组密码。
* 仅用站点 LICENSE / README 里的本地路径：`packages/optimus-api/data/optimus-api.sqlite`；输出一次性提示，不保存密码。
* 不新增 HTTP 恢复接口，不设预设密码，不走 HTTP。

实测：
```
$ node packages/optimus-cli/bin/optimus.mjs admin reset-password admin --json
{"ok":true,"account":"admin","userId":"1","oneTimePassword":"...","hint":"Log in with this password..."}
```
`--json` 与非 `--json`（`One-time password: …`）输出都可读。

依赖： `packages/optimus-cli/package.json` 增 `bcryptjs@2.4.3`、`better-sqlite3@12.11.1`；lockfile 手工补 importer 段（遵守 CLAUDE.md 第 2 条）。

## 验收场景

### A-07：基础登录 → 用户/来源可查 → 停用受保护访问失效 → CLI 恢复 → 重新登录

环境：`packages/optimus-api` 用 `NODE_ENV=e2e` + `BYPASS_CAPTCHA=true` 启剧情（避开开发期验证码不可重现），`STORAGE_PROVIDER=local`。

1. **停用 admin → CLI 恢复**：
   ```bash
   sqlite3 packages/optimus-api/data/optimus-api.sqlite "UPDATE op_sys_user SET password='INVALID' WHERE account='admin'"
   node packages/optimus-cli/bin/optimus.mjs admin reset-password admin --json
   # {"ok":true,"account":"admin","oneTimePassword":"<一次性随机密码，只在终端显示一次>"}
   ```
2. **用一次性密码重新登录**：
   ```bash
   POST /api/login {account:"admin", password:"<上一步输出的一次性密码>", captchaId:"x", verifyCode:"1111"}
   → HTTP 200, data.accessToken = "Bearer eyJ…"
   ```
3. **管理员查到自己与用户列表**：
   `GET /user/me` → 200 perms:["*"]；`GET /user/list` → admin 1 条 + 角色绑定。

### A-06：编辑者可做被授予的事，越权 403

1. 建角色 编辑器（id=4），POST /role/grantable-catalog 显示可受授资源。
   `PUT /role/4/perms {"menuCodes":["platform:content:read","platform:content:write","platform:file:read","platform:file:write"]}` → 200 before/after diff。
2. 建账号 editor01（POST /register）。
3. 绑定：`POST /user/role/update {userIds:["2"],roleId:"4",type:"create"}` → 200。
4. editor01 登录（POST /login with editor-pass-001）拿 token。
5. `GET /user/list` → `403 无权访问该接口`（深度 fail-closed 生效）。
6. `GET /role/grantable-catalog` → 403（platform:permission:write 未授）。
7. `GET /article?page=1` → 200，items 多条（说明 content:read 生效）。
8. 清理：`DELETE /user/2` 200；`DELETE /role/4` **300005 当前角色还有绑定的用户**（绑定保护透传）→ `POST /user/role/update type:"cancel"` → `DELETE /role/4` → 200。

### 停用用户 → 原 token 失效

1. 拿 editor01 token → 可调用 /article。
2. 停用：`PUT /user/status/change {id:"2",status:0}` → 200。
3. 用同一个 token 调 `/article` → 401 "User not found"（不是 JWT 过期类型，是统一守卫实际按 account 查库判断 status）。
4. 含义：旧 JWT 不能继续走，平台建设守卫在查询用户时按 status 拒绝 —— A-07 的拟备行为。

### 秘密不回显

`GET /auth/control/summary` 全响应中 grep `secret | password | clientSecret` → 无匹配；`credentialRef` 是标识，`publicConfig` 只有登录 identifiants、password length 等设置。

### 禁用 → 启用方式变更

* 默认连接 `username-password.enabled=false` / `check.configuration: failed`（读出来的时候已带生效快照）。
* 面板（`/auth-providers`）只显示 `enabled` 徽标、「已配置 / 未配置」与检测按钮；启停 POST 弹 `pause` / `revoke` 选择。

## 记录的非本变更根因

* `GET /role/list?page=1&size=50` 原返回 `list:[]` + `total:3`（传 `size*page` 成 skip）。原因：`role.service.ts findList` postpage 计算跳页是 `size * (page ?? 0)` 按 page=1 skip 50。已在 T08 中修为 `size * (page-1)` 最小补丁。
* `PUT /user {id,roleIds}`（带 `roleIds`）路径会报 `NOT NULL constraint failed: op_sys_user.phone_num`，不在 T08 修订范围（但绑定角色推荐走 `POST /user/role/update`）。
* 后端返回 `password=INVALID` 但未 hash 会拿原字符串。已用 CLI 轮的 bcrypt hash 重写，不会重复该问题。

## 已验证文件清单

后端：
* `packages/optimus-api/src/business/client-user/client-user.service.ts` `findList / findAdminDetail / updateStatus`
* `packages/optimus-api/src/business/client-user/client-user.controller.ts` 3 个管理面端点（`admin/*`）+ `@PermResource("platform:client-user")`
* `packages/platform-permissions/src/index.ts` 加 `client-user` 资源

CLI：
* `packages/optimus-cli/src/commands/admin-recovery.mjs`
* `packages/optimus-cli/src/cli.mjs` `admin reset-password` 分发 + help
* `packages/optimus-cli/package.json`、`pnpm-lock.yaml` importer

BFF：
* `packages/mosaic-admin/src/lib/contracts.ts` 增 T08 types
* `packages/mosaic-admin/src/lib/core.ts` 25 个适配函数
* `packages/mosaic-admin/src/lib/server-api.ts` 25 个 BFF 路由 + `parseAdminUserCreate/Update`

页面：
* `packages/mosaic-admin/src/app/(workspace)/users/page.tsx` + `src/components/users-manager.tsx`
* `packages/mosaic-admin/src/app/(workspace)/roles/page.tsx` + `src/components/roles-manager.tsx`
* `packages/mosaic-admin/src/app/(workspace)/client-users/page.tsx` + `src/components/client-users-manager.tsx`
* `packages/mosaic-admin/src/app/(workspace)/auth-providers/page.tsx` + `src/components/auth-providers-manager.tsx`
* `packages/mosaic-admin/src/components/workspace-shell.tsx` 加「用户与访问」组

## 未在本变更中做的变更（留给 T09 / T10）

* 服务端登出（`/api/session` 仅清 BFF Cookie）；该项安全考虑考虑加入 T10 后决。
* 密码强行重置（PUT `/user/password/reset/:id`）推默认密码——不改，规划上在管理后台重 RESET_BLOCKED。
* C 端用户「删除」与「有权限补迁历史外部身份绑定」并未列出，属于 T10及更低 Priority。
* 遗留电话/姓名格式合法性服务仅在后端 UI 不做要不要。

（浏览器闭环：工具浏览器暂停响应，CLI 图中采用 `curl` 直接调用 `/api` 叙述了同样的路径；M1-M5 已验证过例如接缝层精巧引入有效，不在变更里做成问题。）
