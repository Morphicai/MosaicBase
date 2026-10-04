# Tasks

## 1. 微服务配置与执行
- [x] 1.1 以统一 TypeORM 迁移增加加密设置及服务端 Session 方法/版本字段；测试迁移重复运行、重启恢复、无明文密钥。
- [x] 1.2 实现专用管理凭据授权、设置 read/update/乐观冲突、候选实例原子切换、公开方式目录；测试未授权、无效输入、配置失败和停用。
- [x] 1.3 托管页渲染已启用方式，真实会话 Hook 与官方 OIDC claim 扩展证明本次方法/版本；真实库及受控社交 fixture 验证邮箱与社交 OIDC、错误方式拒绝。

## 2. 平台与后台
- [x] 2.1 接入通用 Adapter settings 路由与 Better Auth 能力目录、精确 OIDC Driver；HTTP/SQLite 验证权限、密钥脱敏、检查→导入→发布、版本/方式拒绝及稳定 UUID。
- [x] 2.2 注册 Better Auth React 管理面板，支持邮箱与首批社交配置、只写密钥、回调引导和保存后目录刷新；组件与浏览器验收。
- [x] 2.3 显式部署默认供应商初始化与幂等默认发布，现有管理员选择不被覆盖；测试首次/重试/失败保留拓扑，dev 配对后用 CLI 验收并选择默认入口。

## 3. 闭环交付
- [x] 3.1 CLI/浏览器完成配置→运行生效→目录→发布→精确登录→平台 Session→刷新/退出及停用恢复；真实云社交凭据缺口独立记录，不冒充真实 Google 验收。
- [x] 3.2 更新技术/架构文档与 spec、执行必要回归/构建/strict 校验、提交代码并保持 dev 服务运行；保留当前用户与其它来源。

## 验收记录

- Contract 32、SDK 24、后端回归 94、后台 28、实际微服务 5 项通过；补充最终 API 29 项（与回归重叠）通过。后台 production build、API 编译、Next 类型检查、Auth UI build、SSR、strict spec 校验通过。
- 微服务和平台 HTTP/SQLite 测试覆盖配置权限、加密持久化/重启、乐观冲突、实际 Google 签名/回调 fixture、精确方式拒绝、方式版本变化、停用清单与旧 SDK 缓存拒绝、稳定 UUID 和 CLI 会话。
- 当前 dev 已复用 better-auth-653b0acc 并配对专用管理凭据，默认托管路径和精确邮箱都已发布；CLI 设置保存→目录→导入/发布→认证→Session→刷新/退出→默认选择，以及真实 Portal→供应商页→回调→资料→退出通过。
- Google/GitHub/Microsoft 有可配置面板，但当前 dev 尚未填写应用凭据或真实云授权；Google 自动测试仅上游 HTTP 为 fixture，认证库、JWT 验签与 OIDC 为真实实现。
- 未重置管理员或删除已有账号；保留本轮 testing.invalid 本地验收账号及身份记录，日志明确标记 testAccountRetained=true。SQLite 迁移实际执行，MySQL 使用同一机制但本轮没有真实运行证据。
- 架构及技术文档：docs/AUTH_BETTER_AUTH_MANAGEMENT.md。四个 dev 服务均返回 HTTP 200。
