# Public Build 基线

> 状态：**当前有效基线**。后续 T08–T12 的实施、验收与归档都以本文记录的提交为准；
> 改变基线属于需要显式说明的操作，不静默替换。

本文回答三个问题：基线是哪个提交、它包含什么、怎么在本机把它跑起来。

## 1. 基线提交

| 项 | 值 |
| --- | --- |
| 分支 | `public-build/v2` |
| 提交 | 见 tag `public-build/v2-baseline`（提交号无法写进提交自身，以 tag 为准） |
| 上游基点 | `main` 的 `49b4344`（`docs(birdview): review login modes and supplier UI handoff`） |
| Node / pnpm | `v22.22.1` / `9.15.4`（`packageManager: pnpm@9.15.4`） |

基线**从 `main` 分叉**，保留 `main` 上原有的 C 端界面与旧后台，只在其上叠加数据层与文档层。
早期 `release/public-build-v0.1` 分支（`fc9e7ff`）**不是基线**：它另建了一套视觉层（`design-system`
包与 Next 后台），该层已被否决，见 §5。

## 2. 基线包含什么

### 数据与业务层（实测闭环）

- 23 个迁移，其中本版新增 4 个：发布边界、公开站点配置、文章多语言、站点配置多语言。
- `system/site`：站点配置的存储形状（语言中立字段 + 按语言的 `copy`）与公开解析
  （`resolveSiteConfig`）。
- `system/article` 与 `article-version`：语言内 slug 唯一、译文组、按语言独立的发布状态。
- `system/oss`：公开内容与私有媒体的边界，含图片引用校验。
- `@optimus/site-contract`：存储形状与公开形状的纯 TS 契约，无框架依赖。

### 需求与过程记录

- `docs/PUBLIC_BUILD_REQUIREMENTS.md`：16 条 PB 需求、12 个验收主场景、8 项待决定事项。
- `docs/public-build/tasks/`：13 份任务说明，只定义需求目标、依赖、验收标准与边界，**不含实施步骤**。
- `docs/public-build/`：只放基线、现状与需求任务说明。上一版的技术方案文档（自部署、设计系统、
  内容媒体、站点门户、后台入口）已移入 [`docs/history/public-build-v1-deliverables/`](../history/public-build-v1-deliverables/)，标注为已废弃——它们描述的产物不在基线里。
- `openspec/changes/archive/`：T01–T07 的 7 个已归档变更。
- `docs/history/public-build/`：T01–T07 的 7 份验收记录。

### 界面层

- **C 端**：`main` 上的原始实现，含 `components/marketing/`（Hero、FeatureGrid、StatsSection、
  CTASection）。**尚未接入**本版数据层——门户用的是自己的取数逻辑。
- **后台**：`main` 上的 `optimus-ui`（CRA + Ant Design），34 个页面、路由定义 1187 行。
  **已接入**同一个 API，但界面尚不认识分语言文章与站点配置等新字段。

### 契约与依赖

`site-contract` 的消费方为 `optimus-api`、`client-sdk`、`optimus-next`、`optimus-admin`；
前两者已在本版声明 `workspace:*` 依赖。该包是 `tsc` 单文件构建，`dist/` 被 gitignore，
**首次使用前必须先构建**，否则出现 `Cannot find module '@optimus/site-contract'`。

## 3. 怎么在本机跑起来

服务已在运行时的现状如下（`pnpm dev:all` 之外的手工启动方式）：

```bash
# 0. 前置：workspace 包先构建
cd packages/site-contract && pnpm build

# 1. 迁移（四服务各自的 migration，本项目只涉及 optimus-api 与其子集）
cd packages/optimus-api && pnpm migration:run

# 2. API（必须用 e2e 环境，原因见 §4）
cd packages/optimus-api && NODE_ENV=e2e TEST_MODE=true BYPASS_CAPTCHA=true \
  node -r source-map-support/register dist/src/main     # :8084

# 3. C 端门户
cd packages/optimus-next && pnpm dev                    # :8086

# 4. 旧后台
cd packages/optimus-ui && pnpm start                    # :8082
```

### 唯一一套测试凭据

归口在 `packages/optimus-api/src/shared/testing/credentials.ts`，文档、脚本与人工验收统一使用：

```
账号：admin
密码：Optimus-Dev-2026
验证码：id = test-captcha-id，值 = 1111
```

这是**测试凭据**，不是生产默认密码：API 不会用这些值创建任何账号，只有在测试或本地环境
显式调用 Setup 时才会写入。生产部署由部署者自己设定。

## 4. 已知环境约束

**API 必须用 `NODE_ENV=e2e` 启动。** 判定链路是 `SetupService.getCurrentEnvironment()` →
`DatabaseInitializerService.getInstallationState(connection, environment)`，它按
`op_sys_database_info.environment` 匹配当前环境名。现有 dev 库是 v1 时期以 `e2e` 建立的，
用 `development` 启动会得到 `isInitialized: false`，后台随即被踢到 Setup 页。

`TestModeDetector.isTestMode()` 对 `NODE_ENV === "e2e"` 与 `TEST_MODE === "true"` 取或，
所以两者取其一即进入测试模式。测试模式同时意味着：验证码固定为 `1111`、
`BYPASS_CAPTCHA=true` 时跳过校验、环境名固定判为 `e2e`。**不要为了别的目的随手开 TEST_MODE。**

想摆脱该约束，需要用 `development` 环境重建数据库并重新 Setup——会丢失现有内容。

## 5. 基线不包含什么

以下内容**不属于**基线，后续重做或另行决定：

| 项 | 说明 |
| --- | --- |
| `packages/design-system` | v1 另建的 shadcn 基础包，视觉被否决后未纳入基线 |
| `packages/optimus-admin` | v1 的 Next 后台（10 个页面）。功能曾实测可用，视觉被否决 |
| C 端 `[locale]/` 语言路由 | T07 的语言前缀 301、`html lang`、hreflang 未纳入基线 |
| C 端与数据层的对接 | 门户仍走自己的取数逻辑，未消费站点配置与分语言文章 |

`release/public-build-v0.1`（`fc9e7ff`）完整保留上述内容，可随时取用；三重备份见 §7。

## 6. 测试现状

`optimus-api` 的测试实况。仓库共有 **119 个 spec**，但 `jest.unit.config.js` 用白名单模式，
默认只跑其中 104 个；下表按「全量 119」统计。

| | 基线 `0f782f9` | 当前 |
| --- | --- | --- |
| 通过测试 | 911 | **917** |
| 失败测试 | 23 | **17** |
| 失败 suite | 15 | **11** |

### 6.1 已修复：T06 引入的 4 个 setup suite

`setup.service.ts:377` 新增 `queryRunner.manager.save(SiteEntity, ...)` 写站点配置，
但四处测试未同步。**已修复**，`setup` + `site` + `article` 范围现为 10 suite / 36 测试全通过。

| Suite | 缺什么 | 症状 |
| --- | --- | --- |
| `setup-onboard-integration.sqlite-integration.spec.ts` | `runMigrations` + `CACHE_PROVIDER`/`STORAGE_PROVIDER` | 库是空的，Setup 返回 400 |
| `setup-onboard-timing.spec.ts` | mock 的 `manager.save` | `save is not a function` |
| `setup-onboard-best-effort.property.spec.ts` | 同上 | 同上 |
| `initialize-system-rollback.property.spec.ts` | entity 白名单缺 `SiteEntity` | `EntityMetadataNotFoundError` |

证据：`manager.save` 调用数在 T06 之前为 0、之后为 1；四个 suite 在 T06 之前的分支上与之后同样失败。

**本文早先版本把这 4 个失败归因为「倾向与 mock 服务未启动有关」，该归因是错的。**

### 6.2 未修复：11 个 suite / 17 个测试，**均不在默认测试白名单内**

这 11 个 suite 在基线上同样失败，与 T01–T07 无关；它们**从未被 `jest.unit.config.js` 覆盖**，
所以历次"测试通过"的结论都不包含它们。根因未查。

| 范围 | Suite |
| --- | --- |
| `system/oss/` | `oss.integration`、`oss.simple`、`aliyun-oss.service`、`minio.service`、`factory/storage.factory`、`utils/proxy-url.utils` |
| `system/document/` | `document.controller`、`document.service` |
| `business/contact/` | `contact.controller`、`contact.service` |
| `shared/decorators/` | `sensitive-word-validation.decorator` |

这些模块中，`system/oss` 是 T05 媒体边界的实现处，`system/document` 与 `business/contact` 属早期实现。
**在 T02 的 Docker 交付物与 T10 的开源准备推进之前，应先判定这 11 个文件是「测试过时」还是「实现有问题」**——
在未判定前，不宣称这些模块的测试状态为通过。

基线本身已验证通过的场景（全新 SQLite 空库 + 独立端口实跑）：

- 23 个迁移在空库全部执行；Setup 成功，重复初始化 409 拒绝。
- 管理员登录成功；错误密码按业务码拒绝；无 token 访问管理端点 401。
- 同 slug 双语言为两篇独立文章，共享 `translationGroup`。
- 只发布中文时英文 404（不回退到中文）；发布后两种语言皆 200；撤下英文不影响中文。
- 未启用语言返回 400。

## 7. 回退与备份

v1 的三重备份，均可完整还原：

| 位置 | 内容 |
| --- | --- |
| tag `public-build/archive-v1-20261005-143253` | 指向 v1 封存提交 |
| `/tmp/public-build-archive-20261005-143253/repo-all.bundle` | 全仓所有提交（8.6M） |
| `/tmp/public-build-archive-20261005-143253/docs-and-openspec.tar.gz` | 文档区目录快照 |
| `/tmp/public-build-archive-20261005-143253/uncommitted-tracked.patch` | 当时未提交的已跟踪改动 |
| `/tmp/public-build-archive-20261005-143253/untracked-files.tar.gz` | 当时 32 个未跟踪文件 |
| `/tmp/optimus-dev-db-backup-20261005-142548/` | dev 数据库快照 |

`/tmp` 会被系统清理，长期保留需另存他处。

## 8. 后续任务

目标仍是 T08–T12，需求与验收标准见 [首个 Public Build 需求](../PUBLIC_BUILD_REQUIREMENTS.md)。
另有一条不在这 12 项内、但为闭环所必需的工作：**把 C 端与后台接到本版数据层**，
即 §5 表格后两行。
