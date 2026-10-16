# 当前待办索引

本文件只保留未完成与明确延期事项；详细执行清单复用对应 OpenSpec。历史流水见 [归档索引](docs/history/README.md)，全局目标见 [ROADMAP](ROADMAP.md)。状态以源码和真实证据核对，不按旧文档中的完成比例推断。

## 当前进行中变更

Public Build 的后台板块、Portal SDK、独立应用/Skill与Docker干净安装/卷重建已有独立验收；当前剩余的开源资料、安全渠道、公网和同版候选范围见[主需求状态表](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，不重复开发已交付基础。

下一轮新增工作按[产品表达与开发者闭环](docs/public-build/EXECUTION_PLAN.md#6-下一轮产品表达与开发者使用闭环)推进：理念博客、SDK文档、C端宿主体验、仓库外应用/package交付。当前仓库内参考不自动证明外部安装与容器部署可用；整体状态见主需求T14–T17。

| 变更 | 真实剩余范围 |
| --- | --- |
| [Mosaic理念博客](openspec/changes/public-build-mosaic-story/tasks.md) | 三篇中英内容与流程图、实际发布/媒体/译文/SDK展示；目前仅准备变更方案 |
| [开源准备](openspec/changes/public-build-open-source-readiness/tasks.md) | 默认运行组合安全/分发材料已核验；公开私密报告渠道待维护者确定，后续公网与同版交付仍需验收 |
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
- 旧包 scope、CLI、变量、请求头及代码层品牌统一迁移：新代码先用 Mosaic，存量按[命名约定](docs/BRAND.md#命名迁移约定)另建变更处理。
- order-service 运营角色的 order/product 权限范围需业务决策，不能仅因其他资源成对授权而自动加权。
- 权限可达性快照扫描器当前按文件读取类级装饰器，site.controller含两个Controller时产生重复public/site标识，需按类扫描后审查基线；权限码检查及目录对账不受此扫描错误影响。
- 旧 RolesGuard 及两个调用点待清理，统一权限链已先执行；按源码实际调用核对。
- Activity 管理的写按钮与只读 Controller 不一致，需要单独决定写能力或下线入口。
- 前端死页/备份路由/menuMigration、业务 ArticleSDK 双实现、共享编辑器按钮权限按具体调用检查后处理。
- dashboard 数据源、Ant Design 版本清理、i18n 内部模块化按后续产品范围推进；C端文档与真实内容索引归入主需求T15，不预先限定为新建搜索后端。
- harness-fe 类型导出/默认 WS 地址已有项目侧配置绕过，上游修复另行跟踪。

## 文档维护

已完成的变更同步主规范并归档，停止或替代计划保留原未完成事实。不要把旧进展重新复制到这里。维护入口：[文档索引](docs/README.md)、[治理规则](docs/DOCUMENTATION.md)。
