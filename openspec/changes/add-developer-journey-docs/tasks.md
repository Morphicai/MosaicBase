# Tasks

## 1. 命名治理（权威表 + 清理存量错误）

- [ ] 1.1 docs/NAMING.md 增加完整命名层次表（产品/仓库/包/catalog key/镜像/部署实例/遗留名 deprecated）
- [ ] 1.2 README.md 放精简版命名表（3-4 行，链接到 NAMING.md）
- [ ] 1.3 docs/SDK.md 开头放命名精简版或引用 NAMING.md
- [ ] 1.4 docs/SELF_HOSTING.md 开头放命名精简版或引用 NAMING.md
- [ ] 1.5 修正 README.md 的 `morphix-cms-*` 镜像名引用 → `mosaic-*`
- [ ] 1.6 修正 docs/SELF_HOSTING.md 的 `morphix-cms-*` 镜像名引用 → `mosaic-*`
- [ ] 1.7 修正 zh-CN/README.md 的旧仓库 clone URL → `Morphicai/MosaicBase.git`
- [ ] 1.8 全仓搜索 `morphix-cms` / `morphixai-cms` 残留引用，逐一修正或标注 deprecated
- [ ] 1.9 验证命名表一致性（NAMING.md 为唯一权威，其他处为精简版或引用）

## 2. 快速启动（单镜像优先）

- [ ] 2.1 README.md Quick start 改为源码构建单镜像优先（`docker build -f Dockerfile.single`）
- [ ] 2.2 GHCR 镜像路径标注"CI 发布后可用"
- [ ] 2.3 `docker run` 命令包含 `--stop-timeout 120`（迁移中优雅停机）
- [ ] 2.4 多镜像路径保留为「生产部署」选项
- [ ] 2.5 Quick start 末尾标注下一步（SDK 集成 / 独立应用开发）
- [ ] 2.6 zh-CN/README.md 快速开始与英文版同步
- [ ] 2.7 验证 Quick start 命令可复制粘贴直接运行

## 3. SDK 端到端示例（三档）

- [ ] 3.1 docs/SDK.md 增加「从零开始」章节
- [ ] 3.2 第一档：公开读（无需身份）—— curl 示例
- [ ] 3.3 第二档：管理员会话写（Setup 账号登录）—— curl + Node.js 示例
- [ ] 3.4 第三档：服务身份进阶（MosaicServerSdk）—— Node.js 示例
- [ ] 3.5 示例用 `<YOUR_PASSWORD>` 等占位符，声明前置条件
- [ ] 3.6 验证示例可运行（以文档声明的前置条件和环境变量为输入，无需改代码）

## 4. 独立应用集成

- [ ] 4.1 docs/APPLICATIONS.md 增加「单镜像部署模式」章节
- [ ] 4.2 说明单镜像模式下应用注册 → Gateway 路由 → 部署流程
- [ ] 4.3 Notes 示例标注「如何在单镜像部署中运行」
- [ ] 4.4 验证应用集成流程完整（行为锚点：按文档操作可在单镜像中注册 Notes 并经 Portal 访问）

## 5. Coolify 部署指引（两种语义）

- [ ] 5.1 docs/SELF_HOSTING.md 增加「把 Mosaic Base 部署到 Coolify」章节
- [ ] 5.2 单镜像 + Coolify 完整步骤（Docker Image 模式，域名、HTTPS、环境变量）
- [ ] 5.3 多镜像 + Coolify 完整步骤（Compose 模式）
- [ ] 5.4 明确单镜像 vs 多容器的选择标准
- [ ] 5.5 区分两种 Coolify 语义（部署 Mosaic Base vs 用 Coolify 部署业务应用，后者链接到 DEPLOY_APPLICATION_GUIDE.md）
- [ ] 5.6 验证 Coolify 部署步骤完整

## 6. 开发者旅程文档

- [ ] 6.1 创建 docs/DEVELOPER_JOURNEY.md（导航层，串联四场景）
- [ ] 6.2 场景 1：评估（5 分钟）→ 指向 README Quick start
- [ ] 6.3 场景 2：集成（30 分钟）→ 指向 docs/SDK.md
- [ ] 6.4 场景 3：扩展（2 小时）→ 指向 docs/APPLICATIONS.md
- [ ] 6.5 场景 4：部署（上线）→ 指向 docs/SELF_HOSTING.md
- [ ] 6.6 登记 docs/DEVELOPER_JOURNEY.md 进 docs/README.md 索引
- [ ] 6.7 验证旅程文档串联完整、链接正确

## 7. 制品发布（单镜像 CI）

- [ ] 7.1 创建 `.github/workflows/single-image.yml`（构建单镜像并推送 GHCR）
- [ ] 7.2 支持标签：`sha-<12>`（immutable）、`v*`（release）、`latest`（evaluation）
- [ ] 7.3 PR 构建但不推送
- [ ] 7.4 发布后 smoke 测试：`docker pull` → `docker run` → Setup → 登录 → 内容 CRUD
- [ ] 7.5 验证 GHCR 包可匿名 pull

## 8. 验收（闭环）

- [ ] 8.1 `pnpm check:docs` 通过（无死链、无过期引用）
- [ ] 8.2 `node --test scripts/check-docs.test.mjs` 通过
- [ ] 8.3 `openspec validate --changes --strict` 通过
- [ ] 8.4 `git diff --check` 通过
- [ ] 8.5 示例可运行（`pnpm --filter @mosaic-base/default-site check:doc-examples` 或人工验证）
- [ ] 8.6 命名表一致性检查（NAMING.md 为唯一权威）
- [ ] 8.7 新手按文档跑通完整旅程（人工验收：评估→集成→扩展→部署，记录口径和结果）
