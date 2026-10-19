# 验收记录

## 修复前基线

源码基线：`1aae46b`。仅使用随机测试口令、自建临时 SQLite 和媒体目录；Jest 配置禁止读取 `.env`，未访问体验数据或已有浏览器会话。

- `admin-session.sqlite.spec.ts` 修复前两项真实 HTTP 测试通过：固定同一秒的两次登录返回相同且无 sid 的 JWT；随机临时口令重置后可读取 `/api/user/me`，重置结果没有期限。
- Admin `session.test.ts` 修复前退出测试通过：DELETE `/api/session` 清 Cookie 时，上游请求计数不变；重放原 Cookie 仍可读取 `/api/me`。此项上游为测试 HTTP fixture，服务端无 sid 的事实另由真实 Core/SQLite 测试证明。
- 初次搭建测试时媒体目录尚未创建，启动明确失败；创建并使用规范化的临时目录后重跑通过，不修改存储实现绕过该边界。

调用盘点：UnifiedAuthGuard、旧 JwtAuthGuard/Passport、`UserService.verifyToken/isCurrentCredential`、`POST /update/token`、认证自省、WS 每条上传/合并消息、embed 签发及其自省、Admin BFF 和 SSR 入口。恢复 CLI 为 `packages/optimus-cli/src/commands/admin-recovery.mjs`，只支持本机 SQLite。

## 实施状态

正在实施；完整 Docker 与 T17 管理委托回归完成前，不表示本变更已经闭环。

- 真实 Core/SQLite HTTP：8 项覆盖同秒独立登录、保持 sid 的刷新、当前/全部退出、委托父会话、状态故障 503、拒绝无 sid 旧 JWT、过期 access 仅允许撤销、受限恢复/期限、双请求改密、签发失败后的新密码登录，以及退出与 8 次刷新交错后完整应用重启。
- 账号管理、越权保护、表格导入和自省：5 套件 52 项；旧个人工作区 4 项。BFF 57 项，验证 Origin/字段白名单、JSON 不回 JWT、拒绝业务访问时保留恢复 Cookie、失败退出只声明本地清理、密码已经修改但新会话失败的明确信息。
- [生产浏览器报告](evidence/production-browser-verification.json)：当前源码构建并运行无 Redis、无测试绕过的 production Core/Admin，使用干净临时目录和新浏览器；包含真实 ALTCHA、重启、后台 UI 重置/临时口令登录/双语恢复页/键盘改密/真实工作区、双设备/标签页全部退出、受限或撤销身份的 WS 握手拒绝、Core 停机时明确未确认撤销。未修改体验库或借用已有登录。
- [MySQL/Redis报告](evidence/mysql-redis-verification.json)：自建 MySQL 8.4 和 Redis 7.4.11-alpine 容器，6 组测试通过。MySQL 完整历史迁移后升级/回退/重升，原哈希/版本保持、默认正常状态、既有状态过期索引保持；两种状态后端均验证独立 sid/固定截止/并发刷新退出和双恢复会话条件消费，Redis 故障明确 503。仅此轮容器及其匿名卷已清理；服务实例重建不冒称整容器保留卷验收。
- Core 构建、Admin 类型检查、界面键检查、文档引用检查及 diff 检查通过。CLI 本机恢复测试通过；更广 CLI 和后续生产组合验收继续。

恢复状态按用户主键查询；TTL 清理复用 `op_auth_state` 已有过期索引，不为无扫描需求增加用户恢复期限索引。
