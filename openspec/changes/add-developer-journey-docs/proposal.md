# Proposal

## Why

Mosaic Base 已具备完整的平台能力（内容引擎、消息中心、认证、部署控制面、Gateway），但开发者从「评估」到「上线」的完整路径是断裂的：README 快速启动只写多镜像路径不提单镜像、SDK 缺少端到端示例、产品名/仓库名/包名/镜像名/部署名多层混淆且存在存量错误引用、Coolify 部署路径未写入文档、四个场景（评估→集成→扩展→部署）之间缺少串联。单镜像制品尚未发布到 GHCR。

**验收目标**：`pnpm check:docs` 通过 + 示例可运行 + 单镜像制品发布到 GHCR + 新手按文档跑通完整旅程。

## What Changes

### 文档（旅程串联 + 命名治理）
- **命名权威表**：docs/NAMING.md 增加完整的命名层次表（产品/仓库/包/catalog key/镜像/部署实例/遗留名），README/SDK.md/SELF_HOSTING.md 放精简版或引用。
- **清理存量错误命名**：修正 README.md:92、docs/SELF_HOSTING.md:88 的 `morphix-cms-*` 镜像名引用（应为 `mosaic-*`），修正 zh-CN/README.md:42 的旧仓库 clone URL。
- **快速启动改为单镜像优先**：README Quick start 首选源码构建单镜像（`docker build -f Dockerfile.single`），GHCR 镜像标注"发布后可用"；多镜像路径作为生产部署选项。
- **SDK 端到端示例**：docs/SDK.md 增加「从零开始」章节，分三档（公开读→管理员会话写→服务身份进阶），curl + Node.js 双轨。
- **独立应用集成**：docs/APPLICATIONS.md 增加单镜像部署模式章节。
- **Coolify 部署指引**：docs/SELF_HOSTING.md 增加「把 Mosaic Base 部署到 Coolify」章节（与既有"用 Coolify 部署业务应用"语义区分）。
- **开发者旅程文档**：新增 docs/DEVELOPER_JOURNEY.md 作为导航层（串联四场景，不重复内容），登记进 docs/README.md 索引。
- **中文入口同步**：zh-CN/README.md 快速开始与英文版保持一致。

### 制品发布（闭环必需）
- **单镜像 CI**：`.github/workflows/single-image.yml` 构建单镜像并推送 GHCR（`ghcr.io/morphicai/mosaic`），支持 `sha-<12>` / `v*` / `latest` 标签。
- **发布验收**：干净环境 `docker pull` → `docker run` → Setup → 登录 → 内容 CRUD，跑通完整旅程。

## Capabilities

### New Capabilities

- `developer-journey-docs`: 开发者从评估到上线的完整消费主线文档，覆盖命名关系、快速启动、SDK 集成、独立应用扩展、Coolify 部署。

### Modified Capabilities

- 无（文档 + CI 变更，不修改任何代码能力）。

## Impact

- **新增**：docs/DEVELOPER_JOURNEY.md、`.github/workflows/single-image.yml`
- **修改**：docs/NAMING.md（命名权威表）、README.md（命名表 + 快速启动 + 清理错误引用）、zh-CN/README.md（同步）、docs/SDK.md（端到端示例）、docs/APPLICATIONS.md（单镜像章节）、docs/SELF_HOSTING.md（Coolify 章节 + 清理错误引用）、docs/README.md（索引登记）、docs/DEVELOPER_KIT.md（与单镜像关联）
- **分工**：单镜像的「How to run」技术事实归 `add-single-image-deployment`，本变更只做旅程串联、命名治理和制品发布。
