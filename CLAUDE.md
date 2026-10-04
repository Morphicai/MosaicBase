# CLAUDE.md — Optimus CMS

## Project Overview

Optimus CMS (morphixai-cms) — MorphixAI 的全栈内容管理系统，使用 pnpm monorepo。

**迭代期接口规则：**项目尚未上线。开发中的 API、SDK 与组件接口不承担向后兼容承诺；
改动接口时同步修改仓库内调用方、文档与测试，删除仅为旧调用形式存在的端点、别名和委托层。
不要为假设中的外部消费者增加兼容代码。数据迁移、密钥和身份安全仍按各自约束处理；
上线前再明确稳定接口与兼容策略。

架构上已从单体演进为**单机规模的微服务模式**：optimus-api 是主服务（承载平台基础
能力），业务域按团队归属逐步拆为独立服务（partner-service 是第一个），通过服务目录
统一登记、embed iframe 挂载管理页、introspect 换取身份、C 端 API 代理按前缀分流。
分层边界与后续拆分计划见根目录 `ROADMAP.md`（历史决策来龙去脉见已归档的
`docs/history/HANDOFF_2026-08-31.md`）。

## Tech Stack

### 服务（独立进程）

| Package | Stack | Port |
|---------|-------|------|
| `packages/optimus-api` | NestJS 8 + TypeORM 0.2 + MySQL 8 + JWT + Socket.io | 8084 |
| `packages/optimus-ui` | React 18 + Ant Design 5 + Craco + Tailwind 3 + SASS（管理后台） | 8082 |
| `packages/optimus-next` | Next.js 16 + React 19 + Tailwind 4 + CVA（C 端 + API 代理） | 8086 |
| `packages/agent-service` | ESM + pi-agent-core + OneRouter（AI 执行引擎） | 8088 |
| `packages/zone-activity` | Next.js（C 端 Multi-Zones 示例 zone） | 8180 |
| `packages/partner-service` | NestJS（合伙人/积分/外部任务，含自带 React admin-app） | 8100 |
| `packages/marketing-service` | NestJS（营销域，含自带 React admin-app） | 8102 |
| `packages/order-service` | NestJS（订单域，含自带 React admin-app） | 8104 |

### 共享包（无独立进程）

| Package | 用途 |
|---------|------|
| `packages/common` | TypeScript 工具库, crypto-js |
| `packages/client-sdk` | C 端业务 SDK，文章、集合、动态内容与 i18n；不含认证客户端 |
| `packages/auth-sdk` | 独立、无框架的 C 端认证 SDK；浏览器 Cookie 客户端和请求级服务端客户端 |
| `packages/server-sdk` | 服务端 SDK，introspect 身份自省封装 |
| `packages/admin-embed` | embed iframe 嵌入协议（宿主 ↔ 子应用握手） |
| `packages/auth-ui` | 依赖 Auth SDK 的 React 登录 UI、Provider 和 Hook |
| `packages/optimus-cli` | Agent/开发者的单包 API CLI：通用请求、Auth 命令、具名 Cookie/Bearer 会话；默认当前 dev，不接 CI |

Infrastructure: MySQL 8（所有服务共用同一实例，dev 阶段不拆库）, MinIO (dev storage),
Caddy (reverse proxy in Docker)

端口按连续双端口槽位分配；业务服务的 Vite admin-app 分别使用 8101、8103、8105，
生产不直接暴露这些端口。完整规则和本地 `.env` 迁移见 `docs/PORT_ALLOCATION.md`。

## Quick Start

```bash
# 1. 使用 MySQL/Redis 时启动基础服务；SQLite 单进程开发可跳过
pnpm docker:dev

# 2. 安装依赖
pnpm install

# 3. 配置环境变量
cp packages/optimus-api/.env.example packages/optimus-api/.env
# optimus-ui: cp packages/optimus-ui/.env.example packages/optimus-ui/.env.local

# 4. 初始化/升级数据库（MySQL、SQLite 均运行同一 TypeORM migration:run）
# SQLite 零配置回退无需启动 MySQL；不要用 synchronize 代替迁移。
# 四服务各自维护 migration，旧 optimus-minimal.sql 仅供历史参考。
pnpm --filter nest-service migration:run
pnpm --filter @optimus/order-service migration:run
pnpm --filter @optimus/partner-service migration:run
pnpm --filter @optimus/marketing-service migration:run

# 5. 启动开发
pnpm dev:all      # 6 个服务并行启动（推荐）
pnpm dev:next     # 仅 Next.js
pnpm --filter @optimus/partner-service dev   # 单起某个子服务
```

**不必每次都全起。** 改主服务/后台只要 `optimus-api` + `optimus-ui`；调 C 端加
`optimus-next`；动到合伙人业务才需要 `partner-service`。注意 `pnpm dev`（不带 `:all`）
是**串行**跑各包的 dev，前一个不退出后面就起不来，日常用 `dev:all`。

### 启动要点（踩过的坑，换机必读；历史背景见 `docs/history/HANDOFF_2026-08-31.md`）

1. **包管理器用 `pnpm@9.15.4`**（package.json 锁定版本，`npx pnpm@9.15.4 install`）。
   版本不对会重写 lockfile 格式并搅乱 workspace 链接，症状是 api 报几百个
   `@nestjs/*` 找不到——不是代码坏了，是包布局被换了。改这个字段时同步确认 lockfile 版本。
2. **改 lockfile 要在 Linux 容器里做，别在 macOS 上直接跑 `pnpm install`**（宿主机解析会
   丢可选依赖的 `libc` 平台字段，装错变体在 alpine 镜像里很难查）。只加/改依赖时，
   优先手工在 lockfile 的 importers 段补引用再用 `--frozen-lockfile` 校验。
3. **`packages/common` 要先构建**（`cd packages/common && pnpm build`），否则 api 启动报
   `Cannot find module '@optimus/common/dist/index.js'`。workspace 软链指向的是构建产物。
4. **DATABASE_HOST 别用 localhost，直连容器地址**（OrbStack 下为
   `morphixai-cms-db-1.orb.local`），否则闲置连接会被端口转发层静默掐断，页面显示
   "Database check timeout"。
5. **开发环境验证码是直通的**（`NODE_ENV=development` 下随便输4位即可）。别为了"固定
   验证码"去开 TEST_MODE——那会把环境判成 e2e，导致系统被守卫判成"未初始化"，接口全 403。

## Dev Services (docker-compose.dev.yml)

- MySQL: `localhost:3306` (root / OptimusRoot2024Secure)
- MinIO API: `localhost:9000`, Console: `localhost:9001` (minioadmin / minioadmin123)
- Adminer: `localhost:8200`

## Commands

```bash
# Root
pnpm dev           # 所有包 dev 模式
pnpm build         # 构建所有包
pnpm test          # 运行所有测试
pnpm lint          # lint 所有包
pnpm clean         # 清理 node_modules/dist/build/.next
pnpm --silent optimus --help  # 调用当前 dev API；命令和凭据流程见 packages/optimus-cli/README.md

# API
cd packages/optimus-api
pnpm dev           # NestJS watch mode
pnpm test          # Jest unit tests
pnpm test:e2e      # E2E tests (.env.e2e)

# UI (Admin)
cd packages/optimus-ui
pnpm dev           # Craco dev on :8082
pnpm test:e2e      # Playwright E2E

# Next.js (Client)
cd packages/optimus-next
pnpm dev           # Next.js dev on :8086
```

## Architecture

### Backend (optimus-api)

- **入口**: `src/main.ts` — Swagger at `/api/docs`
- **模块结构**: `src/system/` (系统模块) + `src/business/` (业务模块) + `src/shared/` (通用)
- **认证**: JWT + Passport → `UnifiedAuthGuard`
- **权限**: 三段码 `namespace:resource:action`，判定收敛在 `@optimus/permission`，
  由全局 `UnifiedAuthGuard` 执行。**fail-closed**：接口没声明权限语义就 403。
  完整机制见 `docs/PERMISSION_MODEL.html` §00「状态速览」与 §07「守卫的真实分支顺序」
  > CASL 是**死代码**，别照它理解权限：`@CheckPolicies` 零调用点、`PoliciesGuard`
  > 零使用，`validateAbilityPermissions` 每次都立即返回。`CaslAbilityFactory` 还在
  > 但不构成判据
- **存储**: Provider 抽象 — Aliyun OSS / MinIO / Memory
- **响应格式**: `{ code: number, data: any, msg?: string }`
- **数据库**: TypeORM entities, `DB_SYNCHRONIZE=false`，四服务均显式运行 `migration:run`。
  新结构变更写一份可移植的 `MigrationInterface` / `QueryRunner`，在 SQLite 与 MySQL
  验证，不能依赖 SQLite `synchronize` 或再维护一份 MySQL 专用 SQL。历史迁移的
  `migration:generate` 对空库曾产生无效 diff，生成结果须人工审查。
- **日志**: log4js + Sentry
- **拦截器**: OperationLogInterceptor, TransformInterceptor
- **异常过滤**: HttpExceptionsFilter, ExceptionsFilter, GlobalExceptionFilter

### Frontend - optimus-ui (Admin)

- **路由**: HashRouter，常量定义在 `src/constants/routes.js`
- **状态**: GlobalContext + 局部 useState
- **认证**: `useAuth()` hook, token 存 localStorage
- **API**: axios + `apiFactory` 工厂模式 (`src/shared/utils/axios.js`)
- **权限**: 菜单/路由按 `routes.js` 的 `requires` 判（`canAny` → `@optimus/permission`，
  与后端同一份匹配实现）；按钮级用 `<PermButton code="…">`（`shared/components/PermButton.jsx`，
  内部走 `hasPerm`）。**加按钮别手写 `<Button disabled>`**：`PermButton` 封了「无权限时
  不套 Popconfirm」这个坑，且 `check-perm-codes` 会校验码存在、与页面资源对位、就地写字面量。
  `generateCASLRules` 仍在算但没有消费方。当前覆盖范围用命令查（数字会随代码变化，不要
  记死数字）：`grep -rl '<PermButton' packages/optimus-ui/src --include='*.jsx' | grep -v -E '\.test\.|\.bak\.|shared/components/PermButton\.jsx'`
- **子应用自带前端也要守这条**：`packages/partner-service/admin-app` 不是 pnpm
  workspace 成员（自带 npm 依赖），但一样**不许手写 `perms.includes(code)`**——
  持有 `ns:res:*` 时 `includes` 恒为 false，症状是除超管外全员 403。
  它经 `file:` 依赖引入 `@optimus/permission` 用 `matches`；该包是 CJS 且软链出
  root，Vite 需要在 `commonjsOptions.include` 里显式点名。
  `check-perm-codes` 的「判定」层会扫 `<pkg>/admin-app/src`
- **组件**: Ant Design 5 + Pro components + Quill + CodeMirror

### Frontend - optimus-next (Client)

- **路由**: Next.js App Router (`src/app/`)
- **SDK**: `OptimusClientSDK` (`src/sdk/`) 封装所有 API 调用
- **认证**: `AuthProvider` context
- **组件**: `src/design-system/` + lucide-react icons
- **样式**: Tailwind CSS 4, CVA for variants
- **API 代理**: `src/app/api/[...path]/route.ts` 按服务目录的 `apiPathPrefixes`
  分流到不同后端（60s TTL 拉路由表），未命中前缀转发给 optimus-api

### 微服务基建（跨服务的五条主链路）

- **服务目录** — 专表 `op_sys_service_registry`，是探测/动态菜单/Agent 工具发现/
  路由分流的唯一事实源。登记即接入，`entryType` 为 `embed`（管理页）或 `zone`
  （C 端页面）
- **embed 挂载** — 子服务自带管理前端，经 `@optimus/admin-embed` 握手协议嵌进
  optimus-ui 的 `/embed/:serviceKey` 宿主路由。**菜单是页面加载时拉取的，
  登记后已开页面需刷新**
- **introspect 鉴权** — 子服务不复制用户体系，拿请求里的 token 调
  `POST /auth/introspect` 换身份与权限码（`type` 传 `admin` 或 `client`）
- **探测** — 各服务暴露 `/health` 与 `/metrics-lite`，主服务 15s 轮询，
  结果在管理端服务状态页可见
- **manifest 自声明** — 子应用在固定路径 `/.well-known/optimus-manifest` 暴露
  「我有什么能力」，平台 60s 拉一轮（**拉取不是推送**：子应用没有身份能调登记接口）。
  只拉 `entryType ∈ {embed, zone}`——平台自身的权限目录在 `platform-permissions`
  包里，不走这条路，拉它只会制造恒 404 的噪声。
  自声明字段落 `manifest` 列，`trustLevel` / `grants` 等**平台裁决字段被忽略**
  并记进历史表给管理员看（自称信任级别等于自己发信任凭证）。
  **拉不到不清现状**——一份半年前的声明被当成现状比拉不到更危险，所以现状留着、
  失败时间与原因单独记。样例见 `examples/demo-activity/`（含一个"自己没有后端"
  的子应用怎么声明）

## Code Style

- **Prettier**: tabWidth 4, semi, double quotes, trailing commas
- **ESLint**: @typescript-eslint recommended + prettier
- **数据库表名**: 全部带 `op_` 前缀，按归属分两类——系统/平台能力用 `op_sys_*`
  （user/role/article/dictionary/oss/service_registry…），业务数据用 `op_biz_*`
  （order/activity/appointment/partner_profile/client_user…）。这条早期做过一次
  全库重命名，现存表已全部符合，新建表直接按此命名
- **命名**:
  - Entity: `PascalCase` + `.entity.ts`
  - Service: `PascalCase` + `.service.ts`
  - Controller: `PascalCase` + `.controller.ts`
  - DTO: `Create|Update|Query` + `Dto`
  - React component: `PascalCase`
  - Hook: `use` prefix
  - Utility: `camelCase`

## Environment Variables

关键变量见 `packages/optimus-api/.env.example` 和根目录 `.env.example`。

开发环境默认值:
- `STORAGE_PROVIDER=minio` (本地用 MinIO)
- `DB_SYNCHRONIZE=false` (永远不要设 true)
- `NODE_ENV=development`

## Docker Production

`docker-compose.prod.yml` 编排。浏览器只使用两个入口：

- **C 端** → `optimus-next:8086` → `optimus-api:8084` Gateway → 目标 Zone/API
- **管理后台与 embed** → `caddy:8080` → optimus-ui，`/api/*` 与 `/admin/{scope}/*`
  均进入 `optimus-api:8084` Gateway → 目标服务

L2 端口（8100/8102/8104）只在 Compose 内网监听；浏览器不得直连它们。新增业务服务时，
先在 `config/port-allocation.json` 领取双端口槽位，再登记服务目录和 Gateway target，
不再添加 Caddy 直连站点块。

镜像：根 `Dockerfile` 打平台核心（api/ui/next 同镜像，`docker-entrypoint.sh` 拉起，
**不再启动 Caddy**）；业务子服务各有自己的 Dockerfile（如
`packages/partner-service/Dockerfile`），可独立发版回滚。

> **新拆一个 embed 服务 = 分配端口槽位 + 服务目录登记 Gateway target。** Caddy 不读取
> 服务目录，也不维护业务服务地址；它只把管理流量转发给 Gateway。

> **新拆一个共用平台数据库的一方服务 = `app.module.ts` 调 `@optimus/database-config` 的
> `createDatabaseConfig()`，不允许手写 TypeORM 配置对象字面量。**
> 这条只管一方服务，三方服务是完全相反的规则，见 `docs/THIRD_PARTY_ONBOARDING.md` §四
> （三方服务必须用自己独立的数据库实例，不共用 `optimus` 库、不共用实例）——两条规则
> 对象不同、方向相反，别搞混。

## Key Files

- `docs/README.md` — 当前文档入口，维护规则见 `docs/DOCUMENTATION.md`
- `TASKS.md` — 未完成与延期事项索引；详细执行清单在对应进行中变更，历史流水已归档
- `ROADMAP.md` — 全局导航：阶段划分与依赖、每阶段完成判据、贯穿全程的不变量
- `ARCHITECTURE.md` — 终局架构：三层职责、层间依赖的具体接口、信任模型、部署拓扑
- `docs/PERMISSION_GUIDE.html` — 权限说明（面向运营/产品/客服，无需技术背景）；
  技术设计见 `docs/PERMISSION_MODEL.html`
- `docs/THIRD_PARTY_ONBOARDING.md` — 三方（外包）服务接入：给什么/不给什么、
  派生密钥带外分发、检查清单
- `docs/history/HANDOFF_2026-08-31.md` — 已归档的交接文档：分层架构、已拍板的决策、
  待实施变更的依赖顺序（8个变更均已完成，核心结论已被 `ROADMAP.md` 吸收）
- `openspec/changes/<name>/` — 每个变更的 proposal / design / specs / tasks
  四件套；`design.md` 里的 Open Questions 是**故意留给实施者确认的**，不是遗漏
- `.cursorrules` — AI 辅助规则
- `scripts/clean.sh` — 清理构建产物
- 数据库初始化：`pnpm --filter <service> migration:run`（四服务各自的
  `src/migrations/`，见 `openspec/changes/archive/2026-09-25-database-migration-mechanism/`）。
  `packages/optimus-api/db/optimus-minimal.sql` 已降级为人工阅读用的表结构
  参考文档，不再被任何代码或命令读取

## Rules

1. 遵循已有代码风格，不要引入新的模式
2. 所有 API 响应遵循 `{ code, data, msg }` 格式
3. 数据库变更用 migration，不要开 synchronize
4. 敏感信息必须走环境变量，不能硬编码
5. 新增环境变量需更新 `.env.example`
6. 检查 `TASKS.md` 了解当前工作重点
