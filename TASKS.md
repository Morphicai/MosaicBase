# 当前待办索引

本文件只保留未完成与明确延期事项；详细执行清单复用对应 OpenSpec。历史流水见 [归档索引](docs/history/README.md)，全局目标见 [ROADMAP](ROADMAP.md)。状态以源码和真实证据核对，不按旧文档中的完成比例推断。

## 当前进行中变更

Public Build 的后台板块、Portal SDK、独立应用/Skill与Docker干净安装/卷重建已有独立验收；当前剩余的开源资料、安全渠道、公网和同版候选范围见[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，不重复开发已交付基础。

无头Shell/MF、独立参考站点、Notes用户业务和默认生产部署已完成仓库内验收，使用方式见[应用接入](docs/APPLICATIONS.md)与[自部署](docs/SELF_HOSTING.md)。后续较大改造为[外部应用/package/MF交付](docs/public-build/tasks/17-external-developer-extension.md)，不把workspace示例当作仓库外安装/部署证明。

恢复开发先读[恢复入口](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口)和[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。公开渠道、真实公网及整版候选仍按T10–T12单独验收。

| 变更 | 真实剩余范围 |
| --- | --- |
| [文章编辑与发布安全](openspec/changes/content-editing-publication-safety/tasks.md) | 实施中：编辑修订/快照/命令协议及隔离并发、生产源码浏览器已通过；当前Docker镜像验收和归档未完成 |
| [词条/站点/MF配置变更安全](openspec/changes/managed-configuration-change-safety/tasks.md) | 方案已准备，未实施：资源CAS、导入差异预览/确认、语言影响及SDK显式刷新 |
| [T17外部应用交付](openspec/changes/external-application-delivery/tasks.md) | 方案已准备，未实施：实际制品闭包、外部生成/安装、独立容器与双端MF/真实业务验收 |
| [管理员会话与恢复](openspec/changes/admin-session-account-recovery/tasks.md) | 方案已准备，未实施：持久sid、当前/全部退出及限时受限改密；C端Realm模型保持 |
| [应用运维与工作台](openspec/changes/application-operations-workspace/tasks.md) | 方案已准备，未实施：显式应用关联、单条目配置保护、阶段诊断和按权限的真实待办 |
| [开源准备](openspec/changes/public-build-open-source-readiness/tasks.md) | 默认组合安全/分发材料已核验；MySQL结构、权限快照与Auth夹具CI待收口，公开私密报告渠道、公网与同版交付仍需验收 |
| [云对象存储验证](openspec/changes/storage-cloud-provider-verification/tasks.md) | 用户决定先交付代码/环境变量；R2、Supabase S3、AWS S3与火山引擎TOS的测试桶和真实请求验证留待后续 |
| [账号标识归属](openspec/changes/auth-account-identifier-ownership/tasks.md) | 真实多供应商 Google 原始主体/证明对照；fixture 不代替实际对照 |
| [原生身份方式](openspec/changes/auth-local-identity-providers/tasks.md) | 原生短信厂商、phone OTP/换绑/恢复及投递验收；Supabase OTP 已独立交付 |
| [Auth Core 独立部署](openspec/changes/auth-service-extraction/tasks.md) | 尚未实施；目前 Core 在 optimus-api，Better Auth 微服务是供应商 |
| [Gateway 收口](openspec/changes/gateway-runtime-hardening/tasks.md) | 真实管理员/非超管交互与合并后路由边界验收 |
| [订单域拆分](openspec/changes/extract-order-service/tasks.md) | 真实/沙箱支付回调与功能等价性收口，不能把 Mock 支付当真实渠道 |
| [平台能力闭环](openspec/changes/platform-closed-loop/tasks.md) | 真实 AI/翻译等剩余验收按其清单，不复用过期完成数字 |
| [模块微前端](openspec/changes/micro-frontend/tasks.md) | module loader/sharedPeers/mount 生命周期与首个真实模块；iframe/Zone 不等于 module 完成 |

## 明确延期与实施条件

- 合伙人、营销、订单业务：敬请期待，暂不默认登记或在后台展示；保留源码与业务数据。后续逐个核对旧功能、完善真实操作和中英文界面、完成业务验收后重新接入。订单的支付专项仍见上方变更清单。
- 可选供应商管理 OAuth：标准化 revoke/scope/reauthorization、Supabase 上游配置写入/自动 Key 创建。普通接入不依赖它；旧计划在 [历史计划区](docs/history/retired-changes)。后续按当前插件边界重新立项。
- 匿名 Runtime 与真实扫码/设备确认供应商尚未实现；协议与自定义组件扩展点不是实际登录能力。
- 更广的真实云社交、邮件/SMS 投递、跨供应商同邮箱归属分别按配置和证明验收；具体条件见 [验收指南](docs/AUTH_ACCEPTANCE.md)。
- Better Auth 多实例设置同步与密钥轮换方案；当前运行切换主要面向单供应商进程。
- PostgreSQL：迁移类的临时空库验证不等于应用可启动。Entity datetime 等运行类型仍需统一审计；当前主线为 SQLite/MySQL 同一 TypeORM 迁移。
- 自定义OTP认证表单曾出现一次HTTP404，独立与完整复跑通过，原因未确认；已补阶段诊断，证据见[分片安全验收](openspec/changes/archive/2026-10-15-public-build-chunk-upload-security/verification.md)。
- API 全库类型检查：现存 Sentry/TypeORM 依赖类型冲突、旧 OSS/装饰器测试引用与部分类型问题。保留独立技术债，不因认证定向测试通过宣称全库通过。

## 平台与前端债务

- 新后台/API/SDK、C端参考与独立扩展/Skill已有独立验收；发布前继续开源资料/安全、公网和同版候选复验。详细证据见[后台清单](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md)，顺序见[执行计划](docs/public-build/EXECUTION_PLAN.md)。
- Public Build 部署与整版发布：新后台基础能力已按独立变更验收，Docker/Caddy、公开指南、实际演示和整版候选验收继续按[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)推进。AI 翻译等待 Agent 基础，备份恢复明确延期。
- CLI、SDK导出、变量、请求头、状态与身份中的Optimus遗留迁移：自有包scope已统一@mosaic-base/*；其余按[技术标识清单](docs/NAMING.md#后续顺序与验收)建立独立变更，区分显示文案与持久化/密码学影响。
- order-service 运营角色的 order/product 权限范围需业务决策，不能仅因其他资源成对授权而自动加权。
- 权限快照扫描器与MySQL结构差异的实际CI问题，统一按上方[开源准备清单](openspec/changes/public-build-open-source-readiness/tasks.md#3-ci基线收口)收口。
- 旧 RolesGuard 及两个调用点待清理，统一权限链已先执行；按源码实际调用核对。
- Activity 管理的写按钮与只读 Controller 不一致，需要单独决定写能力或下线入口。
- 前端死页/备份路由/menuMigration、业务 ArticleSDK 双实现、共享编辑器按钮权限按具体调用检查后处理。
- dashboard 数据源、Ant Design 版本清理、i18n 内部模块化按后续产品范围推进。
- harness-fe 类型导出/默认 WS 地址已有项目侧配置绕过，上游修复另行跟踪。

## 文档维护

已完成的变更同步主规范并归档，停止或替代计划保留原未完成事实。不要把旧进展重新复制到这里。维护入口：[文档索引](docs/README.md)、[治理规则](docs/DOCUMENTATION.md)。
