# Mosaic Base

[English](README.md) · **简体中文**

可自部署的应用平台，提供管理后台、C 端入口、认证与权限、服务目录和 Gateway。CMS 是首个内置应用；独立业务通过 SDK 与 HTTP 契约组合平台能力，维护自己的页面、数据和迁移。

## 可以做什么

| 场景 | 当前能力 |
| --- | --- |
| 内容站与博客 | 分类、富文本、草稿/发布隔离、授权预览、文章译文、SSR 与 SEO |
| 媒体资源 | 本地文件上传、预览、复制链接、文章选图、公开/私有访问与引用保护 |
| 多语言 | 后台中英文界面，人工词条管理、导入导出，以及公开 API/SDK 的 SSR/CSR 消费 |
| 账号与治理 | Setup、账号/角色、认证接入、服务登记/启停与受控嵌入管理 |
| 应用开发 | 业务、认证和服务端 SDK，独立持久化 Notes 示例与应用开发 Skill |

首次公开 alpha 尚未发布，仓库当前仍为私有。已验收的默认生产组合为 Linux arm64、Node 22、SQLite、本地媒体存储与数据库认证状态，Redis为可选后端。独立Shell/MF、参考站点与Notes用户流程已交付；仓库外应用/package可使用[本地开发kit](docs/DEVELOPER_KIT.md)，公开发布仍单独推进，具体状态见[交付范围](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。

## 自部署

从[自部署指南](docs/SELF_HOSTING.md)开始：使用源码构建 Core、Portal、Admin 镜像，填写独立秘密，从空卷启动后在 `/setup` 创建自己的管理员。默认后台为 `http://localhost:8090`，C 端为 `http://localhost:8086`；没有预置通用登录账号。最快体验用 `deploy/stack.sh` 一条命令完成构建+启动+健康等待（首跑自动生成 `.env`，随机秘密不回显），见 [deploy/README](deploy/README.md)。

当前不依赖已发布的镜像、公共 npm SDK 包或托管演示。源码构建与 SDK 安装来源分别见[部署指南](docs/SELF_HOSTING.md)和[SDK 指南](docs/SDK.md)。

Zeabur已停止服务,其[历史部署指南](docs/ZEABUR.md)已冻结;当前自托管方向与部署顺序见[迭代方向2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md),源码安装以[自部署指南](docs/SELF_HOSTING.md)为准。

## 开发入口

本地开发使用 Node 22、pnpm 9.15.4 和环境组装工具 `morphix-env`（命令名 `mx-env`）。按[环境指南](docs/ENVIRONMENT.md#本地启动)安装工具、从模板准备三个应用的本地配置，再运行：

```sh
pnpm install --frozen-lockfile
pnpm --filter '@mosaic-base/core^...' --filter '@mosaic-base/portal^...' --filter '@mosaic-base/admin^...' build
pnpm dev:cms
```

`pnpm dev:cms` 一条命令并起三个服务(core/portal/admin),Ctrl+C 一并退出;需要分终端单独启动时用等价命令：

```sh
mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api
# 在另外两个终端启动页面服务
mx-env run --no-global -- pnpm dev:next
mx-env run --no-global -- pnpm dev:admin
```

管理后台 `http://localhost:8090`、API `http://localhost:8084`、C 端 `http://localhost:8086`（目录名、包名与服务名对照见[技术标识](docs/NAMING.md)）。首次通过后台`/setup`创建管理员。**源码路径默认不带完整 C 端组合**：`dev:cms` 起的 8086 只有 C 端入口，完整 C 端体验（MF 模块组合）还需按[参考站点配置](packages/mosaic-site/README.md#配置与启动)构建MF、启动内部Node产物源、登记映射并提供服务自身身份。`pnpm dev:auth` 会另起旧后台 8082 与 Better Auth 服务 8106，它们不属于最小开发组合。全部应用端口见[端口登记](docs/PORT_ALLOCATION.md)。

后台运行与操作见 [Admin](packages/mosaic-admin/README.md)，C 端页面与 SDK 消费见 [参考站点](packages/mosaic-site/README.md)，服务端接入见 [Portal](packages/optimus-next/README.md)。自由扩展使用[应用接入指南](docs/APPLICATIONS.md)、[独立持久化应用](examples/mosaic-notes/README.md)及[应用开发 Skill](.agents/skills/mosaic-app-development/SKILL.md)。

## 开发阶段与限制

完整跨实例备份恢复、AI 翻译、合伙人/营销/订单和模块微前端明确延期；保留数据卷重建不等于灾难恢复。云认证、邮件/SMS、额外数据库/存储和 CPU 平台按实际组合单独验收。项目没有已发布的公开演示、镜像标签或稳定支持窗口。

产品名为 Mosaic Base，自有包统一为 `@mosaic-base/*`，根项目为 `mosaic-base`。CLI、SDK导出和运行协议的剩余命名见[技术标识](docs/NAMING.md)。开发中的接口不承担向后兼容承诺，变更同步调用方、示例与测试，规则见 [AGENTS.md](AGENTS.md)。公开源码准备与版本发布分别按[发布指南](docs/RELEASING.md)验收；待办见[路线图](ROADMAP.md)和[任务索引](TASKS.md)。

自有源码采用 [MIT](LICENSE)，版权属于 **Morphix**；第三方保留[原许可](THIRD_PARTY_NOTICES.md)。贡献、安全报告和未发布版本记录分别见 [CONTRIBUTING](CONTRIBUTING.md)、[SECURITY](SECURITY.md) 与 [CHANGELOG](CHANGELOG.md)。

## 文档导航

- [文档总入口](docs/README.md)：当前架构、接口、接入与使用说明。
- [平台架构](ARCHITECTURE.md) · [认证架构](docs/AUTH_ARCHITECTURE.md)。
- [路线图](ROADMAP.md) · [待办索引](TASKS.md)：保留未完成和明确延期事项。
- [正式规范](openspec/specs) · [进行中变更](openspec/changes)。
- [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [开源与发布](docs/RELEASING.md)。
- [历史记录](docs/history/README.md)：按当时版本保留的验收、研究和旧计划，不作为当前操作指南。

文档维护流程见 [文档治理规则](docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。
