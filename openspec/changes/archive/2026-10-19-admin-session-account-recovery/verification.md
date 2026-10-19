# 验收记录

## 修复前基线

源码基线：`1aae46b`。仅使用随机测试口令、自建临时 SQLite 和媒体目录；Jest 配置禁止读取 `.env`，未访问体验数据或已有浏览器会话。

- `admin-session.sqlite.spec.ts` 修复前两项真实 HTTP 测试通过：固定同一秒的两次登录返回相同且无 sid 的 JWT；随机临时口令重置后可读取 `/api/user/me`，重置结果没有期限。
- Admin `session.test.ts` 修复前退出测试通过：DELETE `/api/session` 清 Cookie 时，上游请求计数不变；重放原 Cookie 仍可读取 `/api/me`。此项上游为测试 HTTP fixture，服务端无 sid 的事实另由真实 Core/SQLite 测试证明。
- 初次搭建测试时媒体目录尚未创建，启动明确失败；创建并使用规范化的临时目录后重跑通过，不修改存储实现绕过该边界。

调用盘点：UnifiedAuthGuard、旧 JwtAuthGuard/Passport、`UserService.verifyToken/isCurrentCredential`、`POST /update/token`、认证自省、WS 每条上传/合并消息、embed 签发及其自省、Admin BFF 和 SSR 入口。恢复 CLI 为 `packages/optimus-cli/src/commands/admin-recovery.mjs`，只支持本机 SQLite。

## 最终交付

2026-10-19，10/10任务完成。管理员具有独立持久 sid，当前/全部退出真实撤销；随机临时口令只允许限时改密。默认无Redis，C端Realm模型保持独立。

- Core认证相关20套件149项通过，其中本变更真实Core/SQLite HTTP有10项，包含旧JwtAuthGuard与Passport实际分类路由的故障/撤销，以及临近父会话过期时委托剩余期限准确。覆盖同秒独立登录、保持sid的刷新、当前/全部退出、委托父会话、状态故障503、拒绝无sid旧JWT、过期access仅允许撤销、受限恢复/期限、双请求改密、签发失败后的新密码登录，以及退出与8次刷新交错后完整应用重启。
- 账号管理、越权保护、表格导入和自省均已回归；个人工作区4项另补验不泄漏新增恢复字段。BFF57项，验证Origin/字段白名单、JSON不回JWT、拒绝业务访问时保留恢复Cookie、失败退出只声明本地清理、密码已经修改但新会话失败的明确信息。CLI20项通过。
- [生产浏览器报告](evidence/production-browser-verification.json)：当前源码构建并运行无 Redis、无测试绕过的 production Core/Admin，使用干净临时目录和新浏览器；包含真实 ALTCHA、重启、后台 UI 重置/临时口令登录/双语恢复页/键盘改密/真实工作区、双设备/标签页全部退出、受限或撤销身份的 WS 握手拒绝、Core 停机时明确未确认撤销。未修改体验库或借用已有登录。
- [MySQL/Redis报告](evidence/mysql-redis-verification.json)：自建 MySQL 8.4 和 Redis 7.4.11-alpine 容器，6 组测试通过。MySQL 完整历史迁移后升级/回退/重升，原哈希/版本保持、默认正常状态、既有状态过期索引保持；两种状态后端均验证独立 sid/固定截止/并发刷新退出和双恢复会话条件消费，Redis 故障明确 503。仅此轮容器及其匿名卷已清理；服务实例重建不冒称整容器保留卷验收。
- [默认无Redis生产报告](evidence/default-production-verification.json)：44组通过，包含实际T17受控管理、父sid续期、退出后旧委托拒绝和卷重建后仍拒绝；仓库外SDK/Node与browser MF、双用户SSR/CSR、故障映射恢复、应用升级、内容/媒体/词条/配置均通过。复用T17已独立构建的外部应用镜像，报告保留其源码、制品和镜像身份，未声称重发SDK或公共npm。
- [可选Redis生产报告](evidence/redis-production-verification.json)：33组通过，相同平台候选启用Redis；重置/受限改密、当前/全部退出及保留卷整体重建后有效/已撤销会话结果一致。无Redis组合使用数据库认证状态，不依赖Redis镜像存活。
- 两组容器候选运行于Linux/arm64，平台源码固定为`134df1d`，构建另包含报告中哈希锁定的两个包级README补丁；测试脚本启动时记录的7项哈希已与执行源码核对。Core/Portal/Admin为同一构建，无本地dotenv/数据库夹带、非root运行；使用两个本机HTTPS测试入口和专用证书。实际Core/迁移、ALTCHA、Cookie、API、前台消费及容器替换均执行，非仅构建检查。临时容器/网络/卷已清理。
- Core构建、Admin类型与生产构建、界面410键检查、权限码与目录对账、包名、文档引用、13项文档/包名检查回归、变更及82份正式规范校验、diff检查通过；真实ALTCHA状态测试8项通过。

恢复状态按用户主键查询；TTL 清理复用 `op_auth_state` 已有过期索引，不为无扫描需求增加用户恢复期限索引。

## 验证中修正的问题

- 临时目录使用规范路径，符合Local存储拒绝符号链接根目录的约束。HTTP并发测试显式启动监听服务器，避免Supertest自动关闭临时监听造成连接重置；用例独立账号保留真实登录限流。
- 首轮精简生产镜像发现`ms`仅能从开发依赖树解析，Core启动失败。将已有锁定版本`2.1.3`声明为直接生产依赖，保持锁定并重新构建，再以最终候选完整验收。失败镜像未作为交付证据。
- 恢复页错误定位限定表单，避免误匹配Next路由播报器；正常业务拒绝不会误清恢复Cookie。委托实际剩余时间同时用于JWT与`expiresIn`，不在父身份临期时固定宣称120秒。

## 复现与范围限制

从仓库根目录先构建Core，再运行`packages/mosaic-admin/scripts/setup-acceptance.mjs`、`scripts/admin-auth-backends-acceptance.mjs`和认证Jest套件。容器使用`scripts/build-cms-images.mjs --with-redis`生成构建状态，交给`scripts/production-install-acceptance.mjs`；默认组合和T17外部镜像按[开发kit指南](../../../../docs/DEVELOPER_KIT.md)生成。所有服务、端口、凭据与数据均由脚本创建，不连接已有体验会话；Next只在无私有dotenv的复制目录或构建上下文执行。

权限快照`perm-snapshot --check`仍受既有扫描器重复识别`GET /internal/shell/:appId/bootstrap`及`GET /public/site`影响；权限码与目录对账以及真实授权测试通过，不据此宣称全仓CI全绿。该既有项保留在开源准备待办。

本轮没有公网Zeabur/真实域名部署、MySQL整套业务容器、Redis集群/灾难恢复、设备枚举界面、外部云认证或存储凭据测试。SQLite/MySQL迁移及MySQL/Redis认证状态行为已验证；SDK消费者的自省缓存按各自TTL感知撤销，不承诺所有已加载页面零延迟卸载。应用运维聚合与工作台属于后续独立变更。
