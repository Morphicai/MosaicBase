# 后台认证配置验收（2026-10-01）

## 本轮交付

认证来源、项目登录、高级设置三个入口；来源四步向导；按 Adapter 表单配置；来源/路径名称与技术 key 分离；统一来源创建/编辑原子保存凭据；方式导入不自动发布；平台支持依据实际 Driver 部署与允许列表；一条路径可发布到多个项目；试登录验证和实际发布分开。旧重复后台接入向导、原始 Credential/Connection 主操作及仅供它们使用的前端委托已删除。

主要接口：

- POST /api/auth/onboarding/sources：providerKind、displayName、values、可选 managementCredential；返回自动生成的稳定 sourceKey。
- POST /api/auth/onboarding/sources/:type/:key/configuration：同一来源编辑，运行凭据留空保留，名称不改变 Runtime 指纹。
- GET /api/auth/onboarding/sources/:type/:key/checks：只返回白名单状态/时间/事务引用，不回传 metadata、nonce、code、密码或 token。
- POST /api/auth/onboarding/integrations/:key/methods/:method/import：技术路径 key 可由平台生成，不自动发布。
- 现有试登录、Realm Binding 发布、实例/路径暂停与撤销接口继续承担实际操作。CLI 的已存在控制面能力仍是有效接口，没有添加旧 API 别名。

表单：Auth0 的登录应用凭据与管理凭据分区；Supabase 从项目 origin 推导 Auth/JWKS；Better Auth 从独立服务 origin 推导 /api/auth issuer 并要求已注册 RP Secret；Google 固定协议；原生只发布已支持的用户名方式，邮箱/手机号验证能力未接入时不能开启。AUTH_PUBLIC_ORIGIN 可指定平台可信公开 origin；开发环境回调按 APP_PORT 生成，生产需配置真实地址。

## 实际检查

| 检查 | 结果 | 证据边界 |
|---|---|---|
| API Auth 回归 | 29 suites / 160 tests 通过 | 含配置服务的真实 SQLite 加密存储、未验证禁止发布、跨项目复用、改名不改变指纹与真实供应商本地 fixture |
| 后台交互 | 3 tests 通过 | 实际 React/AntD 组件；HTTP 调用使用受控返回值 |
| 后台/API 构建 | 通过 | 当前源代码可构建 |
| 浏览器配置→保存→第二项目发布 | 通过；创建 1 来源，脚本错误 0 | Chrome HTTP fixture，不代表真实 dev 管理员、真实外部 OAuth |
| Better Auth 回归 | 2 个真实服务测试通过 | SQLite 本地 OIDC 与平台实际 Runtime/RCAM/Session |
| 显示名称结构迁移 | dev SQLite、MySQL 临时库及重复运行通过 | TypeORM 同一迁移；MySQL 临时库已清理 |
| OpenSpec / diff / 端口 | 通过 | 不作为外部授权完成证明 |

新建来源的显示名称和技术 key 已分离；编辑时 Secret 清空但后台保留凭据。向导的 providerKind 使用 preserve 的 Form.useWatch，切换步骤不会丢失表单类型。发布 Drawer 切换目标项目后不会被默认项目覆盖；发布后项目视图跟随目标项目。

本地浏览器截图：.dev/auth-console-review/sources-desktop.png、source-form.png、projects-desktop.png、sources-mobile.png。浏览器脚本和 result.json 位于同目录，仅作为本次开发验收记录，未接固定 CI。

## 实际 dev 后续闭环

管理后台 8082、API 8084、C端 8086、Better Auth 独立服务 8106。用户授权重建 dev 库后，正常初始化与管理员登录已完成；原生 19 项、Better Auth 35 项实际 CLI/浏览器检查，以及真实后台配置编辑与 C端登录/退出已通过。Linux frozen 安装/构建/独立服务运行也通过。详细数据影响与操作范围见 [真实 dev 验收](AUTH_DEV_ACCEPTANCE_2026-10-01.md)。

方法管理 7/7、Better Auth 5/5 与联邦基础 6/6 已同步规范并归档。真实 Google/Auth0/Supabase OAuth 和跨供应商外部邮箱证明继续单独待验收。

事实图已更新到 r15，目标职责图 r22；旧 r13/r14/r20/r21 快照保留，已有活动按原修订验证。约束图沿用此前部分语义审查（15 条基础规则），不宣称整个仓库所有约束已重新审核。

实现代码已提交本地 main：f139c02。架构图的代码修订引用该提交；真实 dev 初始化/控制面 CLI 已按后续记录完成，真实外部授权继续独立验收。
