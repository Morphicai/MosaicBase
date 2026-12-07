# Developer Journey Docs

## Purpose

让开发者从「评估」到「上线」有完整的消费主线文档，覆盖命名关系、快速启动（单镜像优先）、SDK 端到端示例、独立应用扩展、Coolify 部署，消除命名混淆和路径断裂。包含单镜像制品发布（GHCR），使文档承诺的 `docker pull` 真实可用。

## Requirements

### Requirement: 命名权威表与存量纠错
docs/NAMING.md SHALL 作为命名层次的唯一权威表，涵盖产品/品牌、仓库/工作区、包与导出、catalog key/Compose service、镜像（含单镜像）、部署实例和遗留名（标注 deprecated）。README SHALL 放精简版（链接到 NAMING.md）。存量错误命名引用 SHALL 被修正。

#### Scenario: 命名层次可查
- **WHEN** 开发者查看 docs/NAMING.md
- **THEN** 能看到每个命名层次的定义、用途和示例，遗留名（morphixai-cms、morphix-cms-*）标注为 deprecated

#### Scenario: 存量错误引用已清理
- **WHEN** 全仓搜索 `morphix-cms`（作为镜像名使用）
- **THEN** 搜索结果为 0（或仅出现在 deprecated 标注中），README 和 SELF_HOSTING 中的镜像名均为 `mosaic-*`

### Requirement: 快速启动单镜像优先
README Quick start SHALL 首选源码构建单镜像路径（`docker build -f Dockerfile.single`），GHCR 镜像路径 SHALL 标注可用条件。`docker run` 命令 SHALL 包含 `--stop-timeout 120`。Quick start SHALL 标注下一步链接。zh-CN/README.md SHALL 与英文版保持一致。

#### Scenario: 开发者源码构建并启动单镜像
- **WHEN** 开发者复制 Quick start 的 `docker build` 和 `docker run` 命令
- **THEN** 镜像构建成功，单镜像启动后 ≤120 秒内（空卷 P95）可访问默认站点（8086）和管理后台（8090）

#### Scenario: Quick start 指向下一步
- **WHEN** 开发者完成 Quick start
- **THEN** 能看到指向 SDK 集成（docs/SDK.md）或独立应用开发（docs/APPLICATIONS.md）的链接

### Requirement: SDK 端到端示例
docs/SDK.md SHALL 提供「从零开始」章节，分三档：公开读（无需身份）、管理员会话写（Setup 账号登录）、服务身份进阶（MosaicServerSdk）。示例 SHALL 用 curl + Node.js 双轨，使用占位符（如 `<YOUR_PASSWORD>`）并声明前置条件。

#### Scenario: 开发者跑通公开读示例
- **WHEN** 开发者单镜像已启动，复制第一档示例代码
- **THEN** 以文档声明的前置条件和环境变量为输入，代码无需修改即可运行，返回预期结果

#### Scenario: 开发者跑通管理员会话写示例
- **WHEN** 开发者已完成 Setup（创建管理员），复制第二档示例代码
- **THEN** 代码无需修改即可运行（替换占位符为实际账号密码），完成内容模型创建和记录 CRUD

#### Scenario: 开发者理解服务身份进阶
- **WHEN** 开发者阅读第三档示例
- **THEN** 能理解 MosaicServerSdk 的初始化前提（服务身份密钥交付）和调用方式

### Requirement: 独立应用集成（单镜像模式）
docs/APPLICATIONS.md SHALL 增加「单镜像部署模式」章节，说明单镜像模式下应用注册、Gateway 路由和部署流程。Notes 示例 SHALL 标注「如何在单镜像部署中运行」。

#### Scenario: 按文档在单镜像中注册并访问 Notes
- **WHEN** 开发者按 APPLICATIONS.md 单镜像章节操作
- **THEN** 能在单镜像部署中注册 Notes 应用并经 Portal 访问 `/notes` 路径

### Requirement: Coolify 部署指引
docs/SELF_HOSTING.md SHALL 增加「把 Mosaic Base 部署到 Coolify」章节，覆盖单镜像（Docker Image 模式）和多镜像（Compose 模式）的完整步骤。SHALL 区分两种语义：「把 Mosaic Base 部署到 Coolify」（新增）和「用 Coolify 部署业务应用」（既有，链接到 DEPLOY_APPLICATION_GUIDE.md）。SHALL 明确单镜像 vs 多容器的选择标准。

#### Scenario: 开发者通过 Coolify 部署单镜像
- **WHEN** 开发者按 SELF_HOSTING.md 的 Coolify 章节操作
- **THEN** 能通过 Coolify 部署单镜像，配置域名和 HTTPS

#### Scenario: 开发者区分两种 Coolify 语义
- **WHEN** 开发者搜索 Coolify 相关文档
- **THEN** 能区分「部署 Mosaic Base」和「用 Coolify 部署业务应用」两个不同场景

### Requirement: 开发者旅程文档
SHALL 维护 docs/DEVELOPER_JOURNEY.md 作为评估→集成→扩展→部署的导航层并登记到 docs/README.md。SHALL 增加 Scene 5，指导开发者配置公开 issuer/MCP resource、完成浏览器 OAuth + consent，并通过 MCP 管理内容，同时链接 Skill 和 SDK 集成指南。

#### Scenario: 旅程文档链接正确
- **WHEN** 开发者点击 docs/DEVELOPER_JOURNEY.md 中的链接
- **THEN** 每个链接指向有效详细文档，无死链或旧路径占位

#### Scenario: 开发者完成标准 MCP 接入
- **WHEN** 开发者阅读 Scene 5 和 SDK.md 的 MCP 章节
- **THEN** 能配置固定公开身份、通过浏览器授权并让标准 MCP client 完成 initialize、tools/list 和 tools/call

#### Scenario: 文档明确密码与 consent 边界
- **WHEN** 开发者按文档配置 Pi 或 Claude Code
- **THEN** 文档不要求把管理员密码写入 Agent 配置，并说明 consent、scope、refresh 和撤销行为

#### Scenario: Scene 5 与现有场景串联
- **WHEN** 开发者完成 Scene 1-4（评估→集成→扩展→部署）
- **THEN** Scene 5 提供“通过 Agent 管理”的进阶路径，复用现有部署和 SDK 文档而不另建平行指南

### Requirement: 单镜像制品发布
SHALL 创建 `.github/workflows/single-image.yml`，构建单镜像并推送 GHCR（`ghcr.io/morphicai/mosaic`），支持 `sha-<12>` / `v*` / `latest` 标签。发布后 SHALL 通过 smoke 测试验证 `docker pull` → `docker run` → Setup → 登录 → 内容 CRUD 完整可用。

#### Scenario: GHCR 镜像可匿名拉取
- **WHEN** CI 发布完成后
- **THEN** `docker pull ghcr.io/morphicai/mosaic:latest` 无需认证即可拉取

#### Scenario: 发布后 smoke 测试通过
- **WHEN** CI 推送镜像后运行 smoke 测试
- **THEN** 干净环境 `docker pull` → `docker run` → Setup → 登录 → 内容 CRUD 全部通过
