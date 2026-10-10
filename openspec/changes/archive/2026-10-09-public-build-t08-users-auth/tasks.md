# Tasks：T08 用户与认证管理

> 需求：[docs/public-build/tasks/08-users-auth-management.md](../../../docs/public-build/tasks/08-users-auth-management.md)；验收场景 A-06、A-07、A-09 账号部分。

## 1. 后端：C 端用户管理（新缺口）
- [x] `GET /client-user/admin/list` 分页列表（账号、外部身份、绑定关系、状态），`platform:client-user:read`
- [x] `GET /client-user/admin/:id` 单个查看（脱敏个人信息），同上权限
- [x] `PUT /client-user/admin/:id/status` 启停（停用后其受保护访问失效），`platform:client-user:write`
- [x] 权限目录 `packages/platform-permissions` 增加 `client-user` 资源（read/write）

## 2. 后端：管理员恢复 CLI（新缺口）
- [x] `optimus-cli` 新增 `admin reset-password <account>`：仅本机执行、直连 SQLite 校验后重置为随机密码并输出一次（已实现 `packages/optimus-cli/src/commands/admin-recovery.mjs`，接入 `cli.mjs`；无预设通用密码、无新增 HTTP 接口）
- [x] verification 记录恢复 → 重新登录闭环

## 3. BFF（mosaic-admin）
- [x] contracts 增加 `AdminUserRow/Page`、`RoleRow`、`PermCatalogEntry`、`ClientUserRow/Page`、`AuthConnection*` 类型
- [x] core.ts 适配：平台用户列表/创建(register)/编辑/启停/重置密码/角色绑定；角色 CRUD/权限写入/grantable-catalog；C 端用户列表/启停；auth control summary/启停/凭据状态
- [x] server-api 路由：`users*`、`roles*`、`client-users*`、`auth-providers*`，按 `platform:user:*`/`platform:role:*`/`platform:permission:write`/`platform:client-user:*`/`platform:auth:*` 门控

## 4. 新后台页面
- [x] `/users` 运营账号列表：账号/姓名/状态/角色/启停开关/停用自己保护/重置密码/新建账号
- [x] `/roles` 角色列表 + 新建/编辑（名称、备注、权限码从 grantable-catalog 勾选）、删除（有绑定用户时后端拒绝的错误透传）
- [x] `/client-users` C 端用户列表（只读 + 启停）：区分内部/外部身份与绑定来源
- [x] `/auth-providers` 认证来源面板：方式列表（含启停状态）、启用/停用（pause|revoke 选择）、秘密"已配置/未配置"展示不回显、检测按钮
- [x] 导航加"用户与访问"组（用户/角色/C 端用户/认证来源），按各自 read 权限门禁

## 5. 权限与验收
- [x] A-06 编辑者：授予 content 后可编辑文章；`platform:user:read` 越权请求 403（CLI 具名 actor 验证）
- [x] A-07：基础登录 → 用户/来源可查 → 停用该用户 → 其受保护访问失效 → CLI 恢复管理员 → 重新登录成功
- [x] 秘密类字段任何读路径不回显；启停发布与方式列表一致
- [x] verification.md：端点、错误码、CLI/浏览器闭环记录
