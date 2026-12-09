# Mosaic Base

<p align="center"><img src="../packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="140"></p>

[English](../README.md) · **简体中文**

> 文档以[英文版 README](../README.md) 为准：架构、能力全景、与同类差异、部署→扩展闭环与设计理念
> 均在英文版维护。本页是中文导览，只保留定位速览、快速开始与开发入口。

**AI Native 业务通用底座** —— 可自部署的应用平台，内置 CMS、身份与权限、API Gateway；
业务应用（订单、商城、CRM……）像拼块一样生长在同一个基座上。

![AI Native 业务通用底座——业务能力像拼块一样生长在公共基座上](../docs/assets/base-tiles.svg)

> 状态：源码仓库与 GHCR 镜像已公开，Git 标签和版本镜像标签已存在；完整同版本 Public Build、
> GitHub Releases、公开 npm 包及已验收的官方只读演示仍未完成。详见英文版
> [Status & limitations](../README.md#status--limitations)。

## 这是什么

Mosaic Base 不是「又一个 CMS」，而是一个**可治理的应用平台**：一个 **Gateway** 作为安全
边界，**Manifest** 作为应用契约，**权限**作为授权控制，共享能力（身份、内容、媒体、
多语言、存储），独立应用承载业务。CMS 只是第一个内置应用。

![一次请求如何到达你的业务——L0 接入与渲染、L1 平台能力、L2 业务应用](../docs/assets/request-flow.svg)

- 浏览器流量只到达 **Portal** 与**管理后台**；业务服务永不直接暴露——Gateway 是唯一安全边界。
  浏览器进入 L2 的流量经 Gateway 四类平面（`page`/`publicApi`/`admin`/`internal`）；
  internal 平面与 service client 用于服务间调用。
- 每个应用自持页面、数据与迁移；平台负责身份、权限、内容与路由。新增 L2 服务只需登记一次
  `scope/target`——L0 不需要逐条登记业务路由。
- 分层：**L0** 接入与渲染 · **L1** 平台能力（Core）· **L2** 业务应用。
  深入阅读：[平台架构](../ARCHITECTURE.md) · 术语：[术语表](../docs/GLOSSARY.md)。
- 能力全景与可插拔设计、与传统 CMS/Headless CMS/自建拼装的差异、部署→扩展闭环，
  见英文版 [What it can do](../README.md#what-it-can-do) / [How it is different](../README.md#how-it-is-different) /
  [Develop & extend](../README.md#develop--extend)。

## 快速开始——跑起来

前置：Docker Engine、Compose v2。

### 单镜像（评估推荐）

一个容器跑全部：Core、Portal、Admin、Default Site 和内置 PostgreSQL（内容引擎专用）。平台库默认 SQLite，零外部依赖。

```sh
# 从源码构建

git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
docker build -f Dockerfile.single -t mosaic:latest .

# 启动（空卷首启 30-120 秒就绪）

docker run -d --name mosaic \
  -p 127.0.0.1:8086:8086 -p 127.0.0.1:8090:8090 \
  -v mosaic-data:/data \
  -e SITE_PUBLIC_URL=http://localhost:8086 \
  -e MOSAIC_OAUTH_ISSUER=http://localhost:8086 \
  -e MOSAIC_MCP_RESOURCE_URL=http://localhost:8086/mcp \
  --restart unless-stopped --stop-timeout 120 \
  mosaic:latest
```

- **默认站点**：`http://localhost:8086`
- **管理后台**：`http://localhost:8090` — 打开 `/setup` 创建管理员

GHCR 预构建镜像已可匿名读取：`ghcr.io/morphicai/mosaic:latest`。镜像版本标签不带 Git 标签的
`v` 前缀（例如 Git 标签 `v1.1.10` 对应镜像标签 `1.1.10`）。

**下一步**：[SDK 指南](../docs/SDK.md) 调用平台 API、[应用集成](../docs/APPLICATIONS.md) 开发独立应用、[开发者旅程](../docs/DEVELOPER_JOURNEY.md) 查看完整路径。

### 多容器（生产/集群）

分角色镜像，支持独立扩缩、独立更新、进程隔离。

```sh
git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
dploy/stack.sh          # 构建 + 启动 + 等到健康 + 打摘要
```

首次运行生成 `.env` 并在本机从源码构建 Core、Portal、Default Site、Admin 四个镜像。已经构建过可按
[自部署指南](../docs/SELF_HOSTING.md#install)直接启动；也可按该指南使用已公开的 GHCR 镜像。然后：

1. 打开 `http://localhost:8090/setup` 创建管理员——没有预置账号。
2. 浏览：管理后台 `http://localhost:8090`、C 端 `http://localhost:8086`、
   Core API `http://127.0.0.1:8084/api`。
3. 机器可读地验证基础面：`node deploy/probe.mjs --json`（P0 全过 = 基础面闭环）。

生产配置（真实域名、受管秘密）、原始 `docker compose` 步骤与支持矩阵见[自部署指南](../docs/SELF_HOSTING.md)；
日常命令见 [deploy/README](../deploy/README.md)。Zeabur 已停止服务，其[历史部署指南](../docs/history/ZEABUR.md)
冻结存档；当前自托管方向见[迭代方向 2026-10-21](../docs/public-build/ITERATION_DIRECTION_20261021.md)。

## 开发入口

源码开发使用 Node 22、pnpm 9.15.4 与 `mxenv)。按[环境指南](../docs/ENVIRONMENT.md#local-startup)
准备包级配置并构建依赖后，运行 `pnpm dev:cms` 启动 Core、Portal、Default Site、Admin。开发和镜像模式共用默认
端口，请一次只运行一种。新开发数据库的默认站要按
[默认站配置](../packages/default-site/README.md#configuration-and-startup)准备 MF、登记映射及配置服务身份，
当前还没有镜像模式的自动登记。需要同时开发可选博客时，C 端开发组合（Core、Portal、Admin、默认站、内置博客和
Node MF 源，共 6 个进程）可用 `pnpm dev:c-end` 一键启动：脚本会校验构建产物、
分层探活（进程存活 vs 登记层分发），`pnpm dev:c-end -- --check` 只检查不启动；
博客的一次性配置见[内置博客说明](../packages/zone-content/README.md)。全部应用端口见[端口登记](../docs/PORT_ALLOCATION.md)；
目录名、包名与服务名对照见[技术标识](../docs/NAMING.md)。完整本地配置见
[环境指南](../docs/ENVIRONMENT.md#local-startup)。

选择你的方向：

- **开发独立业务应用**（订单、商城、CRM……）—— [应用接入](../docs/APPLICATIONS.md) →
  [仓库外开发 kit](../docs/DEVELOPER_KIT.md) → [Notes 参考](../examples/mosaic-notes/README.md) →
  [应用开发 Skill](../.agents/skills/mosaic-app-development/SKILL.md)
- **用 SDK 消费平台能力** —— [SDK 指南](../docs/SDK.md)；
  经 [Gateway scope 路由](../docs/GATEWAY_SCOPE_ROUTING.md)接入
- **声明应用部署参数** —— [mosaic.app.yaml](../docs/DEPLOY_MANIFEST.md)；
  外包/三方交付：[三方服务接入](../docs/THIRD_PARTY_ONBOARDING.md)
- **参与平台开发** —— [贡献指南](../CONTRIBUTING.md)；
  后台运行见 [Admin](../packages/mosaic-admin/README.md)、C 端见 [默认站](../packages/default-site/README.md)、
  服务端接入见 [Portal](../packages/portal/README.md)

## 更多

- 文档总入口：[docs/README.md](../docs/README.md)；阅读顺序建议：
  [术语表](../docs/GLOSSARY.md) → [平台架构](../ARCHITECTURE.md) → [自部署](../docs/SELF_HOSTING.md) →
  [deploy 工具](../deploy/README.md)。
- 状态与限制见[英文版 README](../README.md#status--limitations)；许可（MIT，版权 **Morphix**）见
  [License](../README.md#license)；开源发布流程见[发布指南](../docs/RELEASING.md)。
- 文档维护流程见[文档治理规则](../docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。
