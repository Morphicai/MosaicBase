# Public Build 进展快照：2026-10-11

这是本次停止服务前后的交接记录，不作为后续版本的实时能力证明。当前入口为 [现状总览](../../public-build/CURRENT_STATE.md)、[主需求状态表](../../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) 和 [待办索引](../../../TASKS.md)。

## 保存与运行状态

- 分支 `main`，业务代码提交为 `637cb7b`；收尾时已 fetch 核对与 `origin/main` 一致，工作区干净。
- 已关闭本项目的 Core `8084`、Portal `8086`、mosaic-admin `8090` 及对应启动进程组，检查三端口均无监听。
- partner-service、marketing-service、order-service 原本未启动，本次没有启动它们。源码和独立业务数据保留。
- 本次关闭服务没有删除数据库、媒体文件、本地配置或构建产物。恢复时不重新执行 Setup，不重置数据。

## 已完成的范围

| 范围 | 当前交付 | 证据 |
| --- | --- | --- |
| 多语言词条 | 后台维护命名空间与多语言词条、缺失筛选、事务导入/导出；公开 API、I18nSDK、C 端博客提示与文档实际消费 | [词条闭环](../../../openspec/changes/archive/2026-10-10-public-build-i18n-admin-parity/verification.md) |
| 认证管理 | 来源接入/检查、方式导入、项目发布与公开预览、目录/关联策略/争议、归档恢复；本地 AuthSDK 注册登录已验证 | [认证闭环](../../../openspec/changes/archive/2026-10-10-public-build-auth-console-parity/verification.md) |
| 服务治理 | 目录登记/发现、Gateway 探测、manifest 审批、安装失败/重试、事件、启停/下线 | [服务治理](../../../openspec/changes/archive/2026-10-10-public-build-service-ops-parity/verification.md) |
| 嵌入基础 | 授权动态菜单、服务限定短期身份、真实示例读写、续期、第三方隔离与语言/主题协议 | [宿主验收](../../../openspec/changes/archive/2026-10-10-public-build-admin-embed-parity/verification.md) |
| 后台界面 | 真实工作区中英文、官方 shadcn 控件、表头高度和间距、浅深主题；界面语言独立于内容语言 | [界面验收](../../../openspec/changes/archive/2026-10-11-admin-ui-language-component-parity/verification.md) |
| 初始化数据 | 英文系统标签，新安装站点默认 en-US 并启用 zh-CN；中文博客和中文译文保持中文 | [英文默认数据](../../../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md) |
| 未完成业务撤下 | 三项业务停止默认登记，从当前服务目录、菜单和 Gateway 移除；不显示占位菜单，文档为“敬请期待” | [撤下验收](../../../openspec/changes/archive/2026-10-11-defer-business-subapps/verification.md) |

已有内容编辑/发布、真实媒体上传/预览/选取与通用站点配置，范围见当前现状总览。上述模块验收不等于整版 Public Build 已发布。

最近提交：`d741d53` 后台中英文与控件修正，`0545075` 英文默认数据，`637cb7b` 延期业务撤下。

## 数据与验收事实

英文默认数据升级修改 17 个未自定义标签字段；随后延期迁移移除三条服务登记。两次迁移都在 Core 停止期间执行，44 张业务表与允许变更后的指纹对照一致；内容、译文、媒体、站点、身份、凭据和角色授权保留。现有体验站点的默认语言仍为其已保存的 zh-CN，新安装才默认 en-US。

延期变更的 64 项 Core 定向测试、3 项通用接入属性测试、15 项 BFF、5 项端口检查和 32 项浏览器检查通过；Core/后台生产构建、后台类型检查、文档、权限和 69 项正式规范检查通过。此前英文种子变更的 Portal 207 项测试通过。这些是不同范围的检查，不能合并声称“全仓测试通过”。

浏览器最后确认：三项业务在中英菜单与服务目录中均不存在，旧 embed 页没有 iframe，身份签发与旧 Gateway 管理/API 路由拒绝访问。停止服务前 Core 和后台健康/Setup/登录入口正常。

## 保持延期和未验证的事项

| 事项 | 继续时的边界 |
| --- | --- |
| 合伙人、营销、订单 | 当前不开放、不默认登记；后续逐个核对旧功能、完善真实操作和中英文界面，验收后再决定接入。营销管理页仍有占位实现；真实支付和业务履约未闭环 |
| AI 翻译 | 等 Agent 基础，再搭建业务翻译 Agent |
| 备份恢复 | 用户明确延期，尚无完整跨实例恢复演练 |
| 首次使用体验 | Setup 基础链路已验证，完整首次使用引导仍需梳理，不能把 Setup 通过当成 onboarding 全部完成 |
| Docker 与部署 | 新后台镜像/Compose、干净安装、持久化与重建需要按当前主线统一验收 |
| 外部认证 | 云授权、真实邮件/SMS 和远程供应商凭据轮换需实际配置与专项验收 |
| 发布与技术债 | 公开许可/文档/演示/整版验收尚需推进；API 全库类型检查问题独立保留；已有包名/CLI/协议命名统一迁移仍延期 |

## 继续时的落点

先读当前现状、主需求状态表和本次归档，区分平台接入机制与具体业务完成度。建议下一轮先收口 T02：当前 Core + Portal + mosaic-admin 的干净部署 → Setup → 登录 → 媒体持久化 → 重建复验，并同时明确首次使用引导的必要范围。此记录没有开始该任务，也没有恢复三项延期业务。

本机恢复可在各包目录分别通过环境组装启动：

```sh
# packages/optimus-api：使用已构建的 Core，启动时执行正常版本迁移
mx-env run --no-global -- node dist/src/main.js

# packages/optimus-next：现有 Portal 开发入口
mx-env run --no-global -- pnpm dev

# packages/mosaic-admin：最后验收的独立生产产物
MOSAIC_ADMIN_OUTPUT_DIR=.next/deferred-business-delivery mx-env run --no-global -- pnpm start
```

以上命令需要在不同终端运行，使用既有本地环境配置，不读取或展示秘密值。修改代码后应重建相应生产产物；临时浏览器证据目录不作为持久发布资产。
