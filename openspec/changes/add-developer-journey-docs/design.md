# Design

## Context

Mosaic Base 已有 30+ 文档（docs/SDK.md、docs/APPLICATIONS.md、docs/SELF_HOSTING.md 等），按功能分类组织。但开发者需要的是**按场景串联**的旅程文档——这是导航层，不替代现有文档，而是串联它们。

单镜像部署模式已完成 PoC + 真实闭环验收（8/8 API 测试通过，验证记录在 `.dev/single-image-report/acceptance-api.mjs` 运行输出中），但制品未发布、文档未更新。

**与 `add-single-image-deployment` 的分工**：单镜像的「How to run」技术事实（Dockerfile、s6 配置、启动脚本、数据库策略）归上游变更；本变更只做旅程串联、命名治理和制品发布。上游 tasks 11.1-11.5 中涉及 README/SELF_HOSTING 文档编写的部分，由本变更承接实现，上游 tasks 标注依赖。

## Goals / Non-Goals

**Goals:**
- 开发者 5 分钟内跑起单镜像并看到 CMS
- 30 分钟内通过 SDK 调用平台能力
- 2 小时内理解独立应用开发路径
- 命名关系一目了然，存量错误引用清理完毕
- 单镜像制品发布到 GHCR，`docker pull` 可用

**Non-Goals:**
- 不重写现有文档（只串联和补充）
- 不引入新工具或脚手架
- 不修改代码或 API（除 CI workflow）

## Decisions

### 1. 命名权威表放 docs/NAMING.md，其他文档引用或放精简版

**理由**：docs/NAMING.md 已是命名契约的唯一权威（"The product is Mosaic Base… its packages use the @mosaic-base/ scope"），且 docs/DOCUMENTATION.md 要求"duplicated content is deleted outright"。同一张表三处维护必然漂移。

**组织**（按 F13 修订）：
```
docs/NAMING.md（权威表）
├── 产品/品牌：Mosaic Base（CMS 不追加到产品名，per BRAND.md）
├── 仓库/工作区：MosaicBase（github.com/Morphicai/MosaicBase）
├── 包与导出：@mosaic-base/*
├── Catalog key / Compose service：mosaic-core / core
├── 镜像（含单镜像）：ghcr.io/morphicai/mosaic-*（单镜像：mosaic）
├── 部署实例：按部署者自定（无强制前缀）
└── 遗留名（deprecated）：morphixai-cms、morphix-cms-*
```

README 放精简版（3-4 行），SDK.md/SELF_HOSTING.md 链接引用。

**关键修正**（per F9/F10）：
- 产品名示例改为 "Mosaic Base"（不写 "Mosaic Base CMS"）
- 删除"部署名 `morphix-cms-*`"行——这是遗留误用，应标注 deprecated 而非固化为规范

### 2. Quick start 先给源码构建路径，GHCR 路径标注"发布后可用"

**理由**（per F11）：`ghcr.io/morphicai/mosaic:latest` 镜像尚未发布（single-image CI 未做）。docs/DOCUMENTATION.md 明言"image mirrors, tags and demos are only promised once they actually exist"。本变更包含 single-image CI（制品发布），发布后 GHCR 路径生效。

**格式**：
```markdown
## Quick start

### 源码构建单镜像（当前可用）
docker build -f Dockerfile.single -t mosaic:latest .
docker run -d --name mosaic \
  -p 8086:8086 -p 8090:8090 \
  -v mosaic-data:/data \
  --restart unless-stopped --stop-timeout 120 \
  mosaic:latest

### GHCR 镜像（CI 发布后可用）
docker run -d ... ghcr.io/morphicai/mosaic:latest
```

**注意**：`--stop-timeout 120` 是上游任务 7.5 明文要求（迁移中优雅停机）。

### 3. SDK 示例分三档（per F12）

**理由**：Server SDK 需要服务身份密钥（非管理员凭据），Fresh 单镜像上开发者不能凭 Setup 管理员直接调通 `MosaicServerSdk`。媒体上传接口在 `platform-client`（不在 developer kit 首个闭包内）。

**三档结构**：
1. **公开读**（无需身份）：`GET /api/public/site`、`GET /api/public/content/site/...`
2. **管理员会话写**（Setup 账号登录）：`POST /api/login` → `GET /api/manage/content/site/models` → 创建模型/记录
3. **服务身份进阶**（需密钥交付）：`MosaicServerSdk` 初始化 + 场景授权调用

### 4. 独立应用集成只写「单镜像部署模式」差异

**理由**：APPLICATIONS.md 已有完整的应用开发指南，不重写。只补充单镜像部署模式下的差异。

### 5. Coolify 部署章节区分两种语义（per F19）

**理由**：全仓已有"用 Coolify 部署业务应用"（部署控制面语境），本变更新增"把 Mosaic Base 部署到 Coolify"。必须区分，否则制造命名混淆。

**格式**：
- 5a. **把 Mosaic Base 部署到 Coolify**（本变更新增）：单镜像 Docker Image 模式 + 多镜像 Compose 模式
- 5b. **用 Coolify 部署业务应用**（既有）：链接到 docs/DEPLOY_APPLICATION_GUIDE.md

### 6. 开发者旅程文档作为导航层

**理由**：串联四个场景，每个场景指向对应的详细文档，不重复内容。与 docs/README.md 的"Start here (by task)"职责相邻但不同——docs/README.md 是任务索引，DEVELOPER_JOURNEY.md 是场景叙事。

### 7. 清理存量错误命名引用（per F1）

**理由**：README.md:92、docs/SELF_HOSTING.md:88 仍写 `morphix-cms-*`（应为 `mosaic-*`）；zh-CN/README.md:42 clone URL 仍是旧仓库名。只加表不纠错，治标不治本。

## Risks（per 评审补充）

| 风险 | 影响 | 缓解 |
|---|---|---|
| 制品不存在（F11） | 文档承诺已发布镜像但实际没有 | Quick start 先给源码构建路径，GHCR 标注"发布后可用" |
| 跨变更冲突（F18） | 与 add-single-image-deployment 双写同批文件 | 明确分工：技术事实归上游，本变更做旅程+命名+发布 |
| 示例凭据与安全口径 | 文档禁默认口令/秘密 | 示例用 `<YOUR_PASSWORD>` 占位符，声明前置条件 |
| 时间盒验收不可复现 | 5/30 分钟无法进 CI | 保留为人工验收，写明口径（谁测、什么环境） |
| 迁移文档悬空引用（F3） | SELF_HOSTING.md:33 指向不存在的章节 | 本变更不处理（归上游 11.5），文档中标注"待补充" |
| 文档漂移 | `pnpm check:docs` 只验链接不验语义 | 示例纳入 `check:doc-examples`，人工验收补语义检查 |
