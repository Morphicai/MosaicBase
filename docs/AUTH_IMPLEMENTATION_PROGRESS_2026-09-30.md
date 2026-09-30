# Auth 实施进展（2026-09-30）

## 已实现与实际验证

- Integration 共用配置和凭据；Catalog / Management Adapter 发现方法；路径和项目发布独立控制。
- 管理员试登录不建立业务用户/会话，发布校验相同 Runtime 指纹。导入 Binding 未发布；Binding 暂停保持已有会话，撤销增加来源版本并撤销会话。
- Auth0 已使用现有管理凭据真实读取到 Google 和两个密码方式。此次未指定登录 Application，因此上游分配状态为 unknown；不作为真实登录验收。
- Supabase Google 服务端 PKCE、当前 Google UserInfo 与该次 Supabase 身份相互核对；本地 HTTP/JWT fixture 通过，真实外部授权未完成。
- Better Auth 1.7.6 / OAuth Provider / JWT 独立 ESM 服务，12 张私表，唯一 TypeORM 迁移。SQLite 和临时 MySQL 库的真实 Signup→PKCE→OIDC→JWKS→UserInfo→拒绝 code replay 均通过，临时 MySQL 库已删除。
- 实际平台 Runtime/RCAM/Session 与 Better Auth 验证重复 subject 稳定 userId、不同 Domain 隔离、身份冲突不发业务会话、暂停保留会话/refresh、安全撤销。
- 最后 API 回归：28 suites / 155 tests；SDK 10 tests；CLI 16 tests。API build、spec strict validate、git diff --check 通过。
- 浏览器实测管理登录页、C端 /auth 页面和首页登录弹窗，页面与弹窗显示一致的用户名密码面板。

## 当前 dev 环境

用户授权完全重新初始化 dev 数据，不保留旧测试数据。旧 SQLite 文件及 WAL/SHM 已删除，现有统一 TypeORM migration 全链执行成功，API 已重新启动。CLI GET /api/setup/status 返回 200：isInitialized=false、database connected=true。专用 Auth 清理脚本已撤掉。项目全局规则已明确不为旧测试数据增加兼容分支；本次新增的旧 Session 回填、bootstrap 旧标签转换已删除。

- 管理后台：http://localhost:8082/setup
- C端：http://localhost:8086
- API：http://localhost:8084

需要通过正常 /setup 创建新的管理员，然后重新配置认证路径。原 dev 管理员、C端用户和旧配置已经失效。CLI 的 AUTH_E2E_ADMIN_ACCOUNT / AUTH_E2E_ADMIN_PASSWORD 应对应新建管理员，通过 mx-env 本地编辑器填写，不在对话中传递。

## 尚未闭环

- dev 后台登录后的页面行为检查和 CLI 配置→导入→试登录→发布→登录→刷新/退出→暂停/撤销。
- Better Auth 的 Linux frozen 安装/构建门槛与长期 dev 服务配置。
- 当前事实架构图、活动和最终验收记录收尾；变更未归档。
- 真实 Google/Auth0/Supabase OAuth、同 Google 多路径与可信邮箱的外部授权验收。

工作仍在本地 main 工作树，当前本轮变更尚未提交。之前的通过记录不能替代以上未完成项。

## 2026-10-01 后台配置收敛

新的认证来源向导、方式与验证、独立项目发布和高级设置已实施。最终 API 29 suites / 160 tests、后台交互 3 tests、浏览器 HTTP fixture 与相关构建通过；名称迁移 SQLite/MySQL 和重复运行通过。方法管理任务 3.1 已勾，3.2 的真实 dev CLI 链仍需 /setup 新管理员。详细记录见 AUTH_ADMIN_CONFIGURATION_VERIFICATION_2026-10-01.md。

实现提交：本地 main / f139c02。新的后台配置实现与此前 Auth Broker 基础、Better Auth 试点一并保存。

## 2026-10-01 真实 dev 闭环完成

正常初始化、管理员实际 CLI/浏览器登录、原生 19 项和 Better Auth 35 项验证、C端两条路径和 Linux frozen/运行均完成。三变更的规范已同步并归档，先前记录中的 dev 管理员/CLI 阻塞已解除。当前服务保持运行供体验；外部社交 OAuth 保留独立清单。详见 AUTH_DEV_ACCEPTANCE_2026-10-01.md。
