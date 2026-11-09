# Mosaic Base

<p align="center"><img src="../packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="140"></p>

[English](../README.md) · **简体中文**

> 文档以[英文版 README](../README.md) 为准：架构、能力全景、与同类差异、部署→扩展闭环与设计理念
> 均在英文版维护。本页是中文导览，只保留定位速览、快速开始与开发入口。

**AI Native 业务通用底座** —— 可自部署的应用平台，内置 CMS、身份与权限、API Gateway；
业务应用（订单、商城、CRM……）像拼块一样生长在同一个基座上。

![AI Native 业务通用底座——业务能力像拼块一样生长在公共基座上](../docs/assets/base-tiles.svg)

> 状态：首次公开 alpha 准备中。仓库当前仍为私有，没有已发布的镜像或 npm 包——
> 安装一律从源码构建。详见英文版 [Status & limitations](../README.md#status--limitations)。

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

生产配置（真实域名、受管秘密）、原始 `docker compose` 步骤与支持矩阵见[自部署指南](../docs/SELF_HOSTING.md)；
日常命令见 [deploy/README](../deploy/README.md)。Zeabur 已停止服务，其[历史部署指南](../docs/history/ZEABUR.md)
冻结存档；当前自托管方向见[迭代方向 2026-10-21](../docs/public-build/ITERATION_DIRECTION_20261021.md)。

## 开发入口

参与平台本身开发需要 **Node 22、pnpm 9.15.4 与 `mx-env`**（`pnpm add --global morphix-env`），
以及三份包级 `.env.local` 配置——细节见[环境指南](../docs/ENVIRONMENT.md)。然后：

```sh
pnpm install --frozen-lockfile
pnpm --filter '@mosaic-base/core^...' --filter '@mosaic-base/portal^...' --filter '@mosaic-base/admin^...' build
pnpm dev:cms             # 一终端并起 core + portal + admin,Ctrl+C 一并退出
```

需要分终端单独启动时的等价命令：

```sh
mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api
# 在另外两个终端启动页面服务
mx-env run --no-global -f packages/optimus-next/.env.local -- pnpm dev:next
mx-env run --no-global -- pnpm dev:admin
```

注意：`dev:cms` 起的 8086 只有 C 端入口——完整 C 端体验（MF 模块组合）还需按
[默认站配置](../packages/default-site/README.md#configuration-and-startup)构建 MF、启动内部 Node 产物源、
登记映射并提供服务自身身份。全量 C 端组合（core + portal + admin + 壳 + zone 双镜像 +
node MF 源，共 7 个进程）可用 `pnpm dev:c-end` 一键启动：脚本会校验构建产物、
分层探活（进程存活 vs 登记层分发），`pnpm dev:c-end -- --check` 只检查不启动；
一次性登记配方见 [zone 注册配方](../examples/zone-businesses/README.md)。`pnpm dev:auth` 会另起旧后台 8082
与 Better Auth 服务 8106，它们不属于最小开发组合。全部应用端口见[端口登记](../docs/PORT_ALLOCATION.md)；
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
  服务端接入见 [Portal](../packages/optimus-next/README.md)

## 更多

- 文档总入口：[docs/README.md](../docs/README.md)；阅读顺序建议：
  [术语表](../docs/GLOSSARY.md) → [平台架构](../ARCHITECTURE.md) → [自部署](../docs/SELF_HOSTING.md) →
  [deploy 工具](../deploy/README.md)。
- 状态与限制见[英文版 README](../README.md#status--limitations)；许可（MIT，版权 **Morphix**）见
  [License](../README.md#license)；开源发布流程见[发布指南](../docs/RELEASING.md)。
- 文档维护流程见[文档治理规则](../docs/DOCUMENTATION.md)，执行 `pnpm check:docs` 检查当前文档引用。
