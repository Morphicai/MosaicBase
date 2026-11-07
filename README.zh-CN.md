# Mosaic Base

<p align="center"><img src="packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="140"></p>

[English](README.md) · **简体中文**

可自部署的应用平台，带内置 CMS：管理后台、C 端入口、认证与权限、服务目录和 API Gateway。
独立业务应用维护自己的页面、数据和迁移，通过 SDK 与 HTTP 契约组合平台能力。

> 状态：首次公开 alpha 准备中。仓库当前仍为私有，没有已发布的镜像或 npm 包——
> 安装一律从源码构建。详见[状态与限制](#状态与限制)。

## 这是什么

Mosaic Base 不是「又一个 CMS」，而是一个**可治理的应用平台**：一个 **Gateway** 作为安全
边界，**Manifest** 作为应用契约，**权限**作为授权控制，共享能力（身份、内容、媒体、
多语言、存储），独立应用承载业务。CMS 只是第一个内置应用。

```mermaid
flowchart TB
  Browser["浏览器"] --> Portal["Portal + 参考站点 · L0<br/>服务端入口,SSR/SEO"]
  Browser --> Admin["管理后台 · L0<br/>管理页面 + BFF"]
  Portal -->|"API / scope 路由"| GW["Core · L1<br/>Gateway · 服务目录 · 身份<br/>权限 · 内容 · 媒体 · 多语言"]
  Admin -->|"BFF → admin / api"| GW
  GW -->|"scope 路由 · page/publicApi/admin/internal"| Notes["Notes 示例 · L2<br/>自有数据与迁移"]
  GW -->|"scope 路由 · page/publicApi/admin/internal"| Apps["你的应用 · L2<br/>SDK / HTTP · 自有数据库"]
  Notes <-->|"service client · internal plane"| Apps
```

- 浏览器流量只到达 **Portal** 与**管理后台**；业务服务永不直接暴露——Gateway 是唯一安全边界。
  浏览器进入 L2 的流量经 Gateway 四类平面（`page`/`publicApi`/`admin`/`internal`）；
  internal 平面与 service client 用于服务间调用。
- 每个应用自持页面、数据与迁移；平台负责身份、权限、内容与路由。新增 L2 服务只需登记一次
  `scope/target`——L0 不需要逐条登记业务路由。
- 分层：**L0** 接入与渲染 · **L1** 平台能力（Core）· **L2** 业务应用。
  深入阅读：[平台架构](ARCHITECTURE.md) · 术语：[术语表](docs/GLOSSARY.md)。

## 能做什么

| 领域 | 能力 |
| --- | --- |
| 内容与博客 | 分类、富文本、草稿/发布隔离、授权预览、文章译文、SSR 与 SEO |
| 媒体 | 上传、预览、复制链接、文章选图、公开/私有访问、引用保护 |
| 多语言 | 后台中英文界面、人工词条管理、导入导出、公开 API/SDK 的 SSR/CSR 消费 |
| 账号与治理 | `/setup`、账号/角色、身份工作区（来源 → 登录方式（发布与策略）→ 应用）、服务目录、受控嵌入 |
| 应用开发 | 业务、认证和服务端 SDK、独立持久化 Notes 示例、应用开发 Skill |

## 与同类项目的区别

没有单一产品覆盖这一定位（见[竞品与架构调研](docs/history/research/COMPETITOR_REFERENCE_RESEARCH.md)）：
Mosaic Base 把成熟分层组合在同一个契约之后，而不是交付一个单点工具。

| | Mosaic Base | 传统 CMS（WordPress/Ghost） | Headless CMS（Strapi/Directus） | 自建拼装（Supabase/Auth0 + 自研后台） |
| --- | --- | --- | --- | --- |
| 内容与媒体 | 内置 | 内置 | API 优先 | 自己搭 |
| 管理后台 | 完整平台控制台：用户/角色、身份工作区、服务目录 | 以内容为主 | 以内容为主 | 自己搭 |
| 身份与权限 | 多身份源登录、管理端 SSO、邀请制、RCAM 归属模型 | 插件生态 | 开箱即用的基础 RBAC | 每个关注点一家供应商 |
| 业务应用 | 一等公民：自有数据库与迁移、Gateway scope 路由、Manifest、Grant | 插件/主题 | 插件 | 全是胶水 |
| 部署 | 一套 Compose 栈、默认 SQLite、自部署 | 简单 | 简单 | 大量活动部件 |

成熟基础设施被有意放在 Provider/Adapter 边界之后——CMS 形态参考 Directus/Payload，基础能力
参考 Appwrite/Supabase，应用 Manifest 与授权参考 Saleor/Shopify，Gateway 概念参考 Kong/APISIX，
身份协议参考 Keycloak。

## 标识与设计理念

![Mosaic Base 标识](packages/brand/assets/mosaic-base-mark.svg)

主标识为 **A：三块俯视图——上方两块模块（宽度约 6:4）落在一块完整横向底座上**
（底座占图形高度 37.5%）。模块组合呼应 **Mosaic**——业务应用如拼块可替换、可拼装；
底座呼应 **Base**——统一的平台基座。图形直接表达产品承诺：**业务能力像马赛克拼块一样
生长在公共基座上**。

```mermaid
flowchart TB
  subgraph tiles["Mosaic · 拼块即业务应用"]
    T1["CMS(内置)"]
    T2["Notes 示例 / 你的应用"]
  end
  subgraph base["Base · 共享平台基座"]
    B["身份 · 权限 · 内容 · 媒体 · 多语言<br/>服务目录 · Gateway · 存储"]
  end
  tiles --- base
```

- 图形是产品隐喻，**不**对应运行时架构层数——运行时分层为 L0/L1/L2，见[平台架构](ARCHITECTURE.md)。
- 主色 `#7973E8`；单色印刷用黑/白变体。几何与全部资产（SVG/PNG/ICO、字标）由品牌包唯一生成，
  完整规范见[品牌](docs/BRAND.md)。

## 快速开始——跑起来

前置：Git、Docker Engine 与 Compose v2（跑 `probe.mjs` 探针另需 Node ≥ 18）。容器路径是最快的
体验方式：

```sh
git clone https://github.com/Morphicai/morphixai-cms.git mosaic-base
cd mosaic-base
deploy/stack.sh          # 构建 + 启动 + 等到健康 + 打摘要
```

首次运行自动生成 `.env`，内含独立随机秘密（值不回显）。然后：

1. 打开 `http://localhost:8090/setup` 创建管理员——没有预置账号。
2. 浏览：管理后台 `http://localhost:8090`、C 端 `http://localhost:8086`、
   Core API `http://127.0.0.1:8084/api`。
3. 机器可读地验证基础面：`node deploy/probe.mjs --json`（P0 全过 = 基础面闭环）。

生产配置（真实域名、受管秘密）、原始 `docker compose` 步骤与支持矩阵见[自部署指南](docs/SELF_HOSTING.md)；
日常命令见 [deploy/README](deploy/README.md)。Zeabur 已停止服务，其[历史部署指南](docs/ZEABUR.md)
冻结存档；当前自托管方向见[迭代方向 2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md)。

## 开发入口

参与平台本身开发需要 **Node 22、pnpm 9.15.4 与 `mx-env`**（`pnpm add --global morphix-env`），
以及三份包级 `.env.local` 配置——细节见[环境指南](docs/ENVIRONMENT.md)。然后：

```sh
pnpm install --frozen-lockfile
pnpm --filter '@mosaic-base/core^...' --filter '@mosaic-base/portal^...' --filter '@mosaic-base/admin^...' build
pnpm dev:cms             # 一终端并起 core + portal + admin,Ctrl+C 一并退出
```

需要分终端单独启动时的等价命令：

```sh
mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api
# 在另外两个终端启动页面服务
mx-env run --no-global -- pnpm dev:next
mx-env run --no-global -- pnpm dev:admin
```

注意：`dev:cms` 起的 8086 只有 C 端入口——完整 C 端体验（MF 模块组合）还需按
[参考站点配置](packages/mosaic-site/README.md#配置与启动)构建 MF、启动内部 Node 产物源、
登记映射并提供服务自身身份。`pnpm dev:auth` 会另起旧后台 8082 与 Better Auth 服务 8106，
它们不属于最小开发组合。全部应用端口见[端口登记](docs/PORT_ALLOCATION.md)；
目录名、包名与服务名对照见[技术标识](docs/NAMING.md)。完整本地配置：[开发入口详解](#开发入口)见本节与[环境指南](docs/ENVIRONMENT.md#本地启动)。

选择你的方向：

- **开发独立业务应用** —— [应用接入](docs/APPLICATIONS.md) →
  [仓库外开发 kit](docs/DEVELOPER_KIT.md) → [Notes 参考](examples/mosaic-notes/README.md) →
  [应用开发 Skill](.agents/skills/mosaic-app-development/SKILL.md)
- **用 SDK 消费平台能力** —— [SDK 指南](docs/SDK.md)；
  经 [Gateway scope 路由](docs/GATEWAY_SCOPE_ROUTING.md)接入
- **声明应用部署参数** —— [mosaic.app.yaml](docs/DEPLOY_MANIFEST.md)；
  外包/三方交付：[三方服务接入](docs/THIRD_PARTY_ONBOARDING.md)
- **参与平台开发** —— [贡献指南](CONTRIBUTING.md)；
  后台运行见 [Admin](packages/mosaic-admin/README.md)、C 端见 [参考站点](packages/mosaic-site/README.md)、
  服务端接入见 [Portal](packages/optimus-next/README.md)

## 文档地图

任务式导航在[文档总入口](docs/README.md)。新读者建议阅读顺序：
[术语表](docs/GLOSSARY.md) → [平台架构](ARCHITECTURE.md) → [自部署](docs/SELF_HOSTING.md) →
[deploy 工具](deploy/README.md)。

- [文档总入口](docs/README.md)：当前架构、接口、接入与使用说明。
- [平台架构](ARCHITECTURE.md) · [认证架构](docs/AUTH_ARCHITECTURE.md)。
- [路线图](ROADMAP.md) · [待办索引](TASKS.md)：保留未完成和明确延期事项。
- [正式规范](openspec/specs) · [进行中变更](openspec/changes)。
- [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md) · [开源与发布](docs/RELEASING.md)。
- [历史记录](docs/history/README.md)：按当时版本保留的验收、研究和旧计划，不作为当前操作指南。

开发者主入口（README）与术语表英文优先；深层参考文档当前为简体中文，随翻译逐步补充英文。
文档维护流程见[文档治理规则](docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。

## 状态与限制

- 首次公开 alpha **尚未发布**：仓库私有；没有已发布的镜像、公共 npm 包、托管演示或支持窗口。
  安装一律从源码构建。
- 已验收的默认生产组合：Linux arm64、Node 22、SQLite、本地媒体存储、数据库认证状态。
  Redis 为可选后端；MySQL 与云存储是独立的可选组合。
- 明确延期：完整跨实例备份恢复、AI 翻译、合伙人/营销/订单业务，以及完整 module 微前端范围
  （独立 Shell/MF 组合、参考站点与 Notes 用户流程已交付）。保留数据卷重建不等于灾难恢复。
- 云认证、邮件/SMS 投递、额外数据库/存储和更多 CPU 平台按实际组合单独验收。
- 没有预置管理员账号、没有免密登录：每个实例都经 `/setup` 初始化。
- 产品名为 **Mosaic Base**（短名 **Mosaic**），自有包统一 `@mosaic-base/*`，根项目 `mosaic-base`；
  目录名为历史遗留——见[技术标识](docs/NAMING.md)与[品牌](docs/BRAND.md)。开发中的接口不承担
  向后兼容承诺，变更同步调用方、SDK、文档、示例与测试，规则见 [AGENTS.md](AGENTS.md)。
- 公开源码准备与版本发布分别按[发布指南](docs/RELEASING.md)验收；待办见[路线图](ROADMAP.md)与
  [任务索引](TASKS.md)。

## 许可

自有源码采用 [MIT](LICENSE)，版权属于 **Morphix**；第三方保留[原许可](THIRD_PARTY_NOTICES.md)。
安全报告见 [SECURITY](SECURITY.md)；未发布版本记录见 [CHANGELOG](CHANGELOG.md)。
