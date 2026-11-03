# Tasks

## 1. 数据模型与迁移

- [x] 1.1 `op_auth_realm` 与 `op_auth_connection` 迁移均增加 `entry_domain` 列(`client`|`admin`,默认 `client`,NOT NULL,可逆);SQLite 与 MySQL 迁移均通过,既有数据不受影响(schema:log 无新增 diff)
- [x] 1.2 新建 `op_admin_auth_identity` 实体与迁移(user_id→op_sys_user、connection_id、issuer、subject、链接状态、审计字段,唯一键 connection_id+issuer+subject);SQLite 与 MySQL 迁移均通过
- [x] 1.3 迁移回滚验证:down 迁移后恢复仅密码登录路径,已有管理会话不受影响(本地双库验证)

## 2. 管理域运行时

- [x] 2.1 Realm 绑定与事务创建按 `entry_domain` 过滤:Realm 只能绑定同域 Connection,管理端 begin/callback 只接受 `admin` 域 Realm,跨域绑定/跨域请求 fail-closed;单测覆盖域不匹配与跨域绑定拒绝场景
- [x] 2.2 回调路由按域分发:管理域回调进入管理会话建立流程,不得落入 C 端会话建立路径;单测+集成测试验证
- [x] 2.3 管理域 public-config 公开路由(只返回已发布启用来源的展示名与跳转地址,不含任何配置细节/密钥);无来源时返回空集

## 3. feishu-web 内置 Driver

- [x] 3.1 实现 `feishu-web` Driver(授权跳转 → app_access_token → user_access_token → userinfo → 标准化身份 issuer/subject),注册进内置 allowlist 与 onboarding catalog;单测以模拟飞书接口覆盖正常/错误分支
- [x] 3.2 配置 manifest:app_id/app_secret/redirect/subject 字段选择(union_id|open_id),secret 走 `op_auth_credential` 只写不读;读取 API 不回显明文(单测断言)
- [x] 3.3 上游错误映射:飞书故障返回可重试通用反馈,不回显上游敏感细节,审计记录真实原因;单测覆盖

## 4. 管理员身份链接与预授权

- [x] 4.1 链接判定服务:SSO 身份命中 `op_admin_auth_identity` 且账号启用才放行;未链接/停用/无权限返回明确中英文反馈,不建会话;单测覆盖全部分支
- [x] 4.2 预绑定:超管在用户管理界面为管理员登记身份源标识(issuer+subject),写审计;管理界面与接口验收通过
- [x] 4.3 首次登录绑定(管理域级可选配置,默认关闭):pending link 事务 + 密码再认证完成绑定,写审计;关闭时该路径不可达(测试断言)

## 5. 会话桥接

- [x] 5.1 SSO 完成判定后复用 `AdminSessionService.create()` 签发会话,会话记录扩展 authMethod/connectionId;JWT 结构与 credentialVersion 语义不变(现有会话测试不回归)
- [x] 5.2 吊销等价性:改密/重置/停用/删除使 SSO 会话与密码会话一并失效;连接 session_version bump 时对应 SSO 会话失效;E2E 验证
- [x] 5.3 登录保护限流覆盖管理域 SSO begin;越权调用按既有权限规则拒绝(权限快照扫描覆盖新路由)

## 6. 登录页与管理界面

- [x] 6.1 mosaic-admin 登录页 SSR 读取管理域 public-config,按发布配置渲染 SSO 按钮(redirect 模式);无来源时只显示密码登录(页面测试)
- [x] 6.2 `/auth-providers` 增加管理域分区:配置、发布、启停,沿用 onboarding 管线与修订冲突 409 语义;写操作维持超管+Origin 白名单代理(界面与接口验收)
- [x] 6.3 管理界面中英文文案、错误态按界面约定维护(对照 ADMIN_UI_COMPONENT_AUDIT)

## 7. 验收与文档

- [x] 7.1 仓库内验收:新增单测/集成/E2E 全绿;C 端认证 E2E 回归无变化;`openspec validate --strict` 通过
- [x] 7.2 运行仓库校验:`pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`pnpm check:ports`、`git diff --check` 全绿
- [x] 7.3 文档:AUTH.md 增加管理端 SSO 章节(配置契约只写 key 名),ADMIN_UI 约定核对,主需求§9 与 TASKS.md 状态更新
- [ ] 7.4 真实飞书自建应用凭据联调(仓库外,凭据由用户侧提供):记录联调结果,不阻塞仓库内验收与归档
