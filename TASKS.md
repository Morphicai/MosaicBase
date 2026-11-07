# 当前待办索引

本文件只保留未完成与明确延期事项；详细执行清单复用对应 OpenSpec。历史流水见 [归档索引](docs/history/README.md)，全局目标见 [ROADMAP](ROADMAP.md)。状态以源码和真实证据核对，不按旧文档中的完成比例推断。

## 当前进行中变更

Public Build 的后台板块、Portal SDK、独立应用/Skill与Docker干净安装/卷重建已有独立验收；开源准备的许可/安全扫描/CI基线（MySQL结构、权限快照、Auth夹具）已收口并于2026-10-21归档，剩余私密渠道启用、公网与同版候选按T10–T12在最终部署环节验收。当前优先级与部署决策见[迭代方向2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md)。

无头Shell/MF、独立参考站点、Notes用户业务和默认生产部署已完成仓库内验收，使用方式见[应用接入](docs/APPLICATIONS.md)与[自部署](docs/SELF_HOSTING.md)。仓库外独立安装、业务SDK和第二Next消费者已通过实际部署验收，接入见[开发kit](docs/DEVELOPER_KIT.md)；管理员会话与应用运维已闭环，剩余变更按下表推进。

恢复开发先读[恢复入口](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口)和[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。公网演示及整版候选按[部署后置决策](docs/public-build/ITERATION_DIRECTION_20261021.md)在最终环节单独验收。

| 变更 | 真实剩余范围 |
| --- | --- |
| [身份架构重构](openspec/changes/identity-source-method-application/tasks.md) | **当前主线**：P1 消费策略归位与 P2 应用一等公民+统一链已完成并实证（2026-11-02 Keycloak 双线 probe、迁移 sqlite/MySQL 双重重放；2026-11-03 两轮深度 review 26 条发现处置完毕 + Air/Hermes 独立黑盒 E2E 复验 3 次 21/21 零 flaky，见 [verification](openspec/changes/identity-source-method-application/verification.md) 与 [E2E 归档](docs/history/auth-e2e-2026-11-03/report.md)）；P3 中微信 spec 入库与 adapter 契约固化完成，4.3/4.4 留档与仓库级检查已收口。剩余：3.1/3.2 抽 `@mosaic-base/auth` / `auth-providers` 包（工作量大，可单独立项）、3.5 StorageAdapter SPI 为延期期权、4.1 文档三段式重写 |
| [租户 SSO 域名路由](openspec/changes/archive/2026-11-02-tenant-sso-domain-routing/tasks.md) | 已交付并归档（2026-11-02）；Keycloak 线真实联调已通过，Entra ID 线待用户侧租户提供后复用同一流程验证 |
| [云对象存储验证](openspec/changes/storage-cloud-provider-verification/tasks.md) | 用户决定先交付代码/环境变量；R2、Supabase S3、AWS S3与火山引擎TOS的测试桶和真实请求验证留待后续 |
| [账号标识归属](openspec/changes/archive/2026-11-02-auth-account-identifier-ownership/tasks.md) | 已交付并归档（2026-11-02）；仅余真实多供应商 Google 原始主体/证明对照（3.3，真实租户凭据未就绪，fixture 不代替实际对照） |
| [原生身份方式](openspec/changes/auth-local-identity-providers/tasks.md) | 原生短信厂商、phone OTP/换绑/恢复及投递验收；Supabase OTP 已独立交付；微信 Driver 已实现且其 spec 已随身份架构重构（3.3）入主规范 |
| [Auth Core 独立部署](openspec/changes/auth-service-extraction/tasks.md) | 尚未实施，排期让位于身份架构重构提案；目前 Core 在 optimus-api，Better Auth 微服务是供应商 |
| [Gateway 收口](openspec/changes/gateway-runtime-hardening/tasks.md) | 真实管理员/非超管交互与合并后路由边界验收 |
| [订单域拆分](openspec/changes/extract-order-service/tasks.md) | 真实/沙箱支付回调与功能等价性收口，不能把 Mock 支付当真实渠道 |
| [平台能力闭环](openspec/changes/platform-closed-loop/tasks.md) | 真实 AI/翻译等剩余验收按其清单，不复用过期完成数字 |
| [模块微前端](openspec/changes/micro-frontend/tasks.md) | module loader/sharedPeers/mount 生命周期与首个真实模块；iframe/Zone 不等于 module 完成 |
| [密钥管理](openspec/changes/archive/2026-11-05-secrets-management/tasks.md) | 已完成并归档（2026-11-05，G1/G2 全过）：Secret 分组×键×按环境值版本、write-only、ref 解析 SPI、管理端 /secrets 页；轮换传播与外部 SPI 对接留待二期（见部署控制面） |
| [部署控制面](openspec/changes/deployment-control-plane/tasks.md) | 实施中(2026-11-05):契约/投影/manifest/编排/集成闸/权限码/巡检告警/交付与安全文档已落地并测试(证据见 change 内 verification.md);待办=真实 GitHub/GitLab/SMTP 实证、sidecar 规格实测、九步零账号复演、管理端 UI 验收;真实 Coolify 全闭环改为开发者自带 sidecar 场景复演(2026-11-06 范围调整,语义覆盖由编排测试与集成闸承担);push 自动部署与 Dokploy 二期 |

## 明确延期与实施条件

- 合伙人、营销、订单业务：敬请期待，暂不默认登记或在后台展示；保留源码与业务数据。后续逐个核对旧功能、完善真实操作和中英文界面、完成业务验收后重新接入。订单的支付专项仍见上方变更清单。
- 可选供应商管理 OAuth：标准化 revoke/scope/reauthorization、Supabase 上游配置写入/自动 Key 创建。普通接入不依赖它；旧计划在 [历史计划区](docs/history/retired-changes)。后续按当前插件边界重新立项。
- 匿名 Runtime 与真实扫码/设备确认供应商尚未实现；协议与自定义组件扩展点不是实际登录能力。
- 更广的真实云社交、邮件/SMS 投递、跨供应商同邮箱归属分别按配置和证明验收；具体条件见 [验收指南](docs/AUTH_ACCEPTANCE.md)。
- 管理端 SSO 真实联调：飞书（2026-11-04，11/11）与 Slack（2026-11-05，13/13）真实租户/工作区全链已闭环并归档，见 [飞书验收](openspec/changes/archive/2026-11-05-feishu-live-verification/verification.md) 与 [Slack 验收](openspec/changes/archive/2026-11-05-slack-oidc-onboarding/verification.md)。仅余飞书侧负向实测（邮箱不匹配拒绝），待第二个真实飞书成员账号；负向逻辑已由单测覆盖，且同构负向路径已在 Slack 线真实 IdP 下实测。
- Better Auth 多实例设置同步与密钥轮换方案；当前运行切换主要面向单供应商进程。
- Mosaic 作为 IdP（对外 OIDC/SAML Provider，供飞书企业 SSO 与自家项目「用 Mosaic 账号登录」）：2026-11-05 探索后用户判断复杂度高、优先级低，明确暂缓。重启前已知事实：平台签发令牌全对称（无 RS256/ES256、JWKS、密钥轮换）；`op_auth_application` 无 OAuth client 概念（无 client_id/secret、redirect URI 白名单）；无平台 hosted 登录/同意页；`auth-provider-better-auth-service` 虽自带 OIDC Provider，但账号库独立、与 Core 身份域/RCAM 链接脱节；飞书企业 SSO 的协议要求（SAML/OIDC）尚未查证。重启时先立项探索，不直接实现。
- PostgreSQL：迁移类的临时空库验证不等于应用可启动。Entity datetime 等运行类型仍需统一审计；当前主线为 SQLite/MySQL 同一 TypeORM 迁移。
- 自定义OTP认证表单曾出现一次HTTP404，独立与完整复跑通过，原因未确认；已补阶段诊断，证据见[分片安全验收](openspec/changes/archive/2026-10-15-public-build-chunk-upload-security/verification.md)。
- API 全库类型检查：现存 Sentry/TypeORM 依赖类型冲突、旧 OSS/装饰器测试引用与部分类型问题。保留独立技术债，不因认证定向测试通过宣称全库通过。

## 平台与前端债务

- 新后台/API/SDK、C端参考与独立扩展/Skill已有独立验收；发布前继续开源资料/安全、公网和同版候选复验。详细证据见[后台清单](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md)，顺序见[执行计划](docs/public-build/EXECUTION_PLAN.md)。
- Public Build 部署与整版发布：新后台基础能力已按独立变更验收，Docker/Caddy、公开指南、实际演示和整版候选验收继续按[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)推进。AI 翻译等待 Agent 基础，备份恢复明确延期。
- CLI、SDK导出、变量、请求头、状态与身份中的Optimus遗留迁移：自有包scope已统一@mosaic-base/*；其余按[技术标识清单](docs/NAMING.md#后续顺序与验收)建立独立变更，区分显示文案与持久化/密码学影响。
- order-service 运营角色的 order/product 权限范围需业务决策，不能仅因其他资源成对授权而自动加权。
- 权限快照扫描器、MySQL结构差异与Auth夹具CI已于2026-10-20全绿收口，随开源准备变更归档。
- 旧 RolesGuard 及两个调用点待清理，统一权限链已先执行；按源码实际调用核对。
- Activity 管理的写按钮与只读 Controller 不一致，需要单独决定写能力或下线入口。
- 前端死页/备份路由/menuMigration、业务 ArticleSDK 双实现、共享编辑器按钮权限按具体调用检查后处理。
- dashboard 数据源、Ant Design 版本清理、i18n 内部模块化按后续产品范围推进。
- harness-fe 类型导出/默认 WS 地址已有项目侧配置绕过，上游修复另行跟踪。

## 文档维护

已完成的变更同步主规范并归档，停止或替代计划保留原未完成事实。不要把旧进展重新复制到这里。维护入口：[文档索引](docs/README.md)、[治理规则](docs/DOCUMENTATION.md)。
