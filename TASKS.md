# 当前待办索引

本文件只保留未完成与明确延期事项；详细执行清单复用对应 OpenSpec。历史流水见 [归档索引](docs/history/README.md)，全局目标见 [ROADMAP](ROADMAP.md)。状态以源码和真实证据核对，不按旧文档中的完成比例推断。

## 当前进行中变更

| 变更 | 真实剩余范围 |
| --- | --- |
| [账号标识归属](openspec/changes/auth-account-identifier-ownership/tasks.md) | 真实多供应商 Google 原始主体/证明对照；fixture 不代替实际对照 |
| [原生身份方式](openspec/changes/auth-local-identity-providers/tasks.md) | 原生短信厂商、phone OTP/换绑/恢复及投递验收；Supabase OTP 已独立交付 |
| [Auth Core 独立部署](openspec/changes/auth-service-extraction/tasks.md) | 尚未实施；目前 Core 在 optimus-api，Better Auth 微服务是供应商 |
| [Gateway 收口](openspec/changes/gateway-runtime-hardening/tasks.md) | 真实管理员/非超管交互与合并后路由边界验收 |
| [订单域拆分](openspec/changes/extract-order-service/tasks.md) | 真实/沙箱支付回调与功能等价性收口，不能把 Mock 支付当真实渠道 |
| [平台能力闭环](openspec/changes/platform-closed-loop/tasks.md) | 真实 AI/翻译等剩余验收按其清单，不复用过期完成数字 |
| [模块微前端](openspec/changes/micro-frontend/tasks.md) | module loader/sharedPeers/mount 生命周期与首个真实模块；iframe/Zone 不等于 module 完成 |

## Public Build 基础能力闭环

按业务闭环依次实施，AI 翻译等待 Agent 基础、备份恢复延期。

| 变更 | 剩余验收 |
| --- | --- |
| [认证管理](openspec/changes/public-build-auth-console-parity/tasks.md) | 来源接入/检查、项目发布、生命周期与高级治理 |
| [微服务治理](openspec/changes/public-build-service-ops-parity/tasks.md) | 真实目录、状态、声明裁决、安装及事件 |
| [子应用嵌入](openspec/changes/public-build-admin-embed-parity/tasks.md) | 动态菜单、Gateway 入口、握手与真实管理页 |

## 明确延期与实施条件

- 可选供应商管理 OAuth：标准化 revoke/scope/reauthorization、Supabase 上游配置写入/自动 Key 创建。普通接入不依赖它；旧计划在 [历史计划区](docs/history/retired-changes)。后续按当前插件边界重新立项。
- 匿名 Runtime 与真实扫码/设备确认供应商尚未实现；协议与自定义组件扩展点不是实际登录能力。
- 更广的真实云社交、邮件/SMS 投递、跨供应商同邮箱归属分别按配置和证明验收；具体条件见 [验收指南](docs/AUTH_ACCEPTANCE.md)。
- Better Auth 多实例设置同步与密钥轮换方案；当前运行切换主要面向单供应商进程。
- PostgreSQL：迁移类的临时空库验证不等于应用可启动。Entity datetime 等运行类型仍需统一审计；当前主线为 SQLite/MySQL 同一 TypeORM 迁移。
- API 全库类型检查：现存 Sentry/TypeORM 依赖类型冲突、旧 OSS/装饰器测试引用与部分类型问题。保留独立技术债，不因认证定向测试通过宣称全库通过。

## 平台与前端债务

- Public Build 新后台后续页面：文章译文管理与 T08 账号管理已有交付；完整认证控制台继续按上方认证变更推进，历史验证见（见 [2026-10-09-public-build-t08-users-auth](openspec/changes/archive/2026-10-09-public-build-t08-users-auth/verification.md)）。执行顺序见[下一批任务](docs/public-build/EXECUTION_PLAN.md#41-当前下一步内容与媒体发布)。
- 旧包 scope、CLI、变量、请求头及代码层品牌统一迁移：新代码先用 Mosaic，存量按[命名约定](docs/BRAND.md#命名迁移约定)另建变更处理。
- order-service 运营角色的 order/product 权限范围需业务决策，不能仅因其他资源成对授权而自动加权。
- 旧 RolesGuard 及两个调用点待清理，统一权限链已先执行；按源码实际调用核对。
- Activity 管理的写按钮与只读 Controller 不一致，需要单独决定写能力或下线入口。
- 前端死页/备份路由/menuMigration、业务 ArticleSDK 双实现、共享编辑器按钮权限按具体调用检查后处理。
- dashboard 数据源、Ant Design 版本清理、C 端文档内容和搜索后端、i18n 内部模块化按后续产品范围推进。
- harness-fe 类型导出/默认 WS 地址已有项目侧配置绕过，上游修复另行跟踪。

## 文档维护

已完成的变更同步主规范并归档，停止或替代计划保留原未完成事实。不要把旧进展重新复制到这里。维护入口：[文档索引](docs/README.md)、[治理规则](docs/DOCUMENTATION.md)。
