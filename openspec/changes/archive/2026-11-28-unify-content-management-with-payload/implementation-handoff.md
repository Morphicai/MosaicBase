# 实施 Agent 交接提示词

Mosaic 的 `unify-content-management-with-payload` 先以 SQLite 隔离验证首页文案和通用内容，再以 PostgreSQL 完整模式验收内置内容。当前实施和复跑入口见[第一阶段验收](#第一阶段验收)。[任务清单](tasks.md)记录整个变更的完成状态，包含站内自定义和第三方内容托管。

先读同目录的[提案](proposal.md)、[技术设计](design.md)、[任务清单](tasks.md)和[内容引擎规格](specs/content-engine/spec.md)。若切换到独立 worktree 或其他机器，先确认已取得这套规划和正确的代码基线，不覆盖或成批暂存现有改动。

## SQLite 试点复验

Node `22.23.5`、Payload 与官方 SQLite 适配器 `3.94.1`。依赖当前只供开发试点使用。命令会把 Core 编译到临时目录，从空 SQLite 文件启动，不复用项目的本地配置或数据：

```sh
volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:payload-sqlite
```

实测覆盖空库 Setup、真实登录、只读角色与匿名写入被拒、文案写入与更新、现有 DynamicContentSDK 单项和列表读取、重启持久化、删除与缺省回退、无旧字典双写，以及关闭试点后的旧路径。平台和 Payload 使用不同 SQLite 文件。只覆盖首页纯文本，不覆盖草稿/发布事务、富文本、媒体或多进程行为。

要用实际 Mosaic 管理后台演示，在命令末尾加 `--serve --admin`。默认在 `127.0.0.1:8090` 启动隔离后台，可用 `--admin-port=18090` 改端口。先访问 `/setup` 创建管理员，登录后进入「站点设置 → 首页文案」。逐字段保存标题、副标题、按钮和亮点纯文本；清空已有文案并选择「恢复默认」，对应公开内容即被撤除。后台通过原有 Mosaic 会话与字典权限调用 Core，公开端可从已有文案接口读回。这个入口只在试点后台打开，日常后台保持原样。

在命令末尾加 `--serve` 可保留隔离 Core 的本地 HTTP 服务，并打印 Swagger 地址和数据目录。用 `POST /api/setup/initialize` 创建管理员，`POST /api/login` 获取管理令牌。用该令牌向 `PUT /api/system/content/home-copy/home.hero.title` 提交 `{"value":"新的首页标题"}`，再从 `GET /api/public/dynamic-content/home.hero.title` 匿名读回。

**C 端预览。** 用后台连接的同一个试点 Core API 地址启动 Default Site。将 `PILOT_CORE_API` 设置为启动脚本打印的 Core 地址（末尾是 `/api`，不含 `/docs`）：

```sh
MOSAIC_SITE_PAYLOAD_PILOT=1 MOSAIC_API_URL="$PILOT_CORE_API" \
  pnpm --filter @mosaic-base/default-site exec next dev --webpack -H 127.0.0.1 -p 8184
```

浏览 `http://127.0.0.1:8184/`；Portal 指向该站时，也可由 `http://127.0.0.1:8086/` 访问。Default Site 使用原有 DynamicContentSDK 读取公开文案，由首页服务端组件生成 HTML。标题和副标题在首屏，亮点在下方卡片，只渲染有值的字段；刷新页面重新读取。主按钮还需要目标链接，纯文本试点未接入该链接，因此不单独渲染按钮文字。预览仅允许开发模式和本机 Core；它直接使用公共 SDK，不要求先配置 MF 服务身份。正式站仍通过 Shell 从 MF 注册表加载同一能力。

## 0.3–0.5 通用内容试点复验

```sh
volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:managed-content-engine
volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:managed-content --browser
```

第一条用多个独立 SQLite 连接验证复合键、条件写入、停用与定义变更、故障恢复和筛选分页。第二条启动临时 Core、Admin 与 Default Site，用真实会话、应用服务身份和公开接口核对权限与站点 SSR，并用 Playwright 的 Edge 通道实际操作后台和 `/events`。Edge 需已安装；只运行 HTTP/SSR 时改用 `--admin --site`，但这两个开关不会执行浏览器交互。自动化脚本使用随机端口和临时库，不需要体验环境的凭据。

用 Node `22.23.5`、Payload 与 SQLite adapter `3.94.1` 复验：引擎 **16/16**，Core / Admin / Node SDK / SSR / Edge 合计 **28/28**。真实浏览器分别以开发者、管理者、运营身份建模、启用授权和保存；`/events` 切换语言时确认实际发出同源 SDK 请求、未整页导航。用例也核对两应用同模型和同记录键的隔离、撤权、重启读回、缺省/空列表与服务故障。

人工复验可运行 `pilot:managed-content --serve --admin --site`（使用与上述相同的前缀）。隔离后台默认在 `127.0.0.1:18090`，前台在 `127.0.0.1:18184/events`。先在后台 `/setup` 创建管理员，再在「内容模型 → 模型清单」新建候选定义。人工模式只启动空环境，自动生成的活动与讲师验证数据只由验收模式创建。

试点用 `ContentEntriesSDK` 直连公开契约：活动设置用 `scope: 'site'`，讲师用 `scope: 'app:events'`，缺少内容返回 `null`。浏览器通过同源的试点入口读取公开投影。正式 Shell/MF `content.entries` 接线属于 3.7；此轮证据不覆盖正式发布事务、PostgreSQL、默认 Compose 或内置内容迁移。

## 1.1 实施边界（产品原型复盘后的独立阶段）

- 用冻结版本、隔离的生产构建入口、临时 PostgreSQL 和合成数据。Core 中调用 Local API，不发布 Payload 管理后台、REST 或 GraphQL；不启动独立 Payload 服务。TypeORM 只负责平台数据，本任务不开发替代引擎或自定义数据库适配器。
- 首次回报给出 Node、Payload、官方 adapter 版本、原型位置及预期改动、拟使用的事务接口、故障注入和竞争验证方式。默认 Compose、Setup、体验环境和现用内容写入不在原型范围内。
- 以 Mosaic 发布命令的最小样例验证原生文档及历史版本、预期修订和回执。不要为原型先建通用内容模型或固定文章必须使用另一套发布指针。

| 检查 | 需要的证据 |
| --- | --- |
| 生产加载 | CommonJS Core 能在生产构建中加载 ESM Payload、迁移空 PostgreSQL、报告就绪并正常退出。独立 ESM 脚本只能作为诊断。 |
| 原子写入 | 单事务应用原生内容与版本、数据库级修订条件更新和命令回执。记录如何传播 `req.transactionID`，核对实际使用的公开接口；不假设 `payload.update({ id, where })` 自动 CAS。 |
| 故障与恢复 | 提交前故障时，从另一连接确认内容、版本、关系和回执均无部分提交。同命令可安全重试；注入 BEGIN、COMMIT 和 ROLLBACK 错误与迁移中断，核对错误传播、连接释放、回执及未完成状态恢复。 |
| 竞争 | 两个独立连接池 20 路同基线竞争，只有一方提交；失败方没有多余版本或成功回执。 |
| 阻塞上报 | 若关键场景只能依赖不稳定接口、先读后写或进程锁，请说明证据及最小设计修订，不能按通过上报。 |

实现完先自审，提交冻结版本、可复跑命令、改动路径和逐项可复验证据；列出未通过及尚未验证的场景。监督方独立验证后才勾选任务。下一轮验证原生品牌、文章、分类，再验证预览、语言及媒体并发和同一 PostgreSQL 实例的空库安装。四个完整模式原型通过前，不进入默认安装切换。

后续交付基线：默认 Compose 启动独立官方 PostgreSQL 容器并自动连接 Core，使用持久卷；用户无需预装 PostgreSQL、建库或填连接串。显式外部模式复用应用镜像。SQLite 单独评估，保持默认关闭事务；如果通过，Core 镜像随附驱动，在持久卷初始化，不开数据库容器。发布镜像不带现成数据库、账号或固定数据库密码。

## 1.1 实测结果（2026-11-25）

**状态：通过主链路，故障项登记为 `PG-TX-01`；1.1 不勾选，1.2 可在隔离环境先行。** 使用 Node `22.23.5`、官方 `payload@3.94.1` / `@payloadcms/db-postgres@3.94.1`（Drizzle `0.45.2`、pg `8.20.0`）、PostgreSQL `15.20`。

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-postgres-pilot.mjs
```

脚本需要 Docker 和 npm registry。它在临时目录安装锁定版本，启动独占的环回 PostgreSQL，编译并运行 Core 的正式入口（`NODE_ENV=production`），通过试点专用 Nest 生命周期加载 ESM Payload。平台库保持独立的临时 SQLite；生产探针使用本次生成的内部凭据。试点命令通过进程 IPC 驱动，无对外测试 API；不改 Core 镜像、默认 Compose、Setup、体验库或原内容写入。检测到准入失败时脚本返回非零。

| 验证项 | 观测结果 |
| --- | --- |
| 空库启动、迁移恢复与正常退出 | 关闭 schema push，执行显式迁移并报告就绪。第二项迁移在 DDL 已执行但未提交时终止进程；独立连接看不到该表或迁移记录，重启只补第二项。正常重启读回相同内容、版本和回执，显式关闭连接池后无残留连接。 |
| 原子发布与竞争 | 通过 `req.transactionID` 在同一事务更新主表修订、原生文档、本地化字段、分类关系、原生版本、公开版本指针与操作回执。提交前失败后另一池读到的全部状态不变；两个 Core 连接池并发提交同一基线，20 路中 **1 次成功、19 次冲突**，只出现一份新版本和回执。 |
| 幂等及结果不确定 | 同一命令同一输入重放原回执，输入不同时拒绝。真实 COMMIT 后注入确认丢失，可从新请求按命令身份查到回执；没有回执时不向调用方确认成功。 |
| `COMMIT` 失败 · 阻塞 | PostgreSQL 延迟约束真实拒绝提交（`23514`）。官方 `commitTransaction` 正常返回，未传播数据库错误；从独立连接确认没有部分写入，试点依靠回执复查才拒绝确认。 |
| `ROLLBACK` 失败 · 阻塞 | 在回滚时终止 PostgreSQL 后端，驱动观测到失败，数据库没有留下部分写入，借出连接已清除。但官方 `rollbackTransaction` 未向调用方传播回滚失败；试点为观测断连显式监听了池错误。 |
| `BEGIN` 失败 · 阻塞 | PostgreSQL 拒绝 BEGIN（`42601`）；错误到达调用方，但池中仍有 1 个借出连接未归还。实验取证后才显式回收，防止影响清理。 |

结论不变更正式存储策略：常规发布与数据库原子性可行，但不能依赖当前版本的事务结束返回值或失败后的连接回收。回执复查仍应保留，它解决提交结果不确定，无法代替错误传播或连接释放。此原型的公开版本指针只用于事务验收，不决定 1.2 的文章存储模型。

### 官方版本复验：3.94.2 仍有故障缺陷

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-postgres-pilot.mjs --version=3.94.2
```

同一 PostgreSQL 15.20 和故障矩阵复跑 npm 正式发布的 `payload` / `@payloadcms/db-postgres` 3.94.2（Drizzle ORM 0.45.2、pg 8.20.0）。正常迁移、迁移中断恢复、发布与幂等、20 路竞争（1 次成功、19 次冲突）、重启仍通过；三个故障结果与 3.94.1 一致：提交和回滚错误未传播，BEGIN 失败留下一个借出连接。1.1 继续未勾选。

| 候选 | 依据 | 判断 |
| --- | --- | --- |
| Payload 3.94.2 | [官方稳定版](https://github.com/payloadcms/payload/releases/tag/v3.94.2)及隔离复跑。 | 稳定版升级不能解除事务准入阻塞。 |
| Payload 4.0.0-beta.12 | [上游事务修复](https://github.com/payloadcms/payload/pull/19159)自 [4 Beta.9](https://github.com/payloadcms/payload/releases/tag/v4.0.0-beta.9) 发布；Beta.12 的发行包源码保留了传播 COMMIT/ROLLBACK 错误的改动。npm 包要求 Node `^24.22.3` 或 `>=26.13.1`，且官方 PostgreSQL adapter 仍锁定 Drizzle ORM 0.45.2。 | 仅核对源码与依赖，未完成 Beta 端到端验证；不能视为已解决所有阻塞，也不是当前 Node 22 基座的直接替换。 |
| Drizzle ORM 0.45.2 / 0.45.4 | 稳定包的 node-postgres 实现仍在负责归还连接的 `finally` 之前执行 BEGIN；[Drizzle 上游记录](https://github.com/drizzle-team/drizzle-orm/issues/6341)描述了该路径。 | 即使修好 Payload 的错误传播，连接回收仍须单独解决。只覆盖升级到 Drizzle 0.45.4 无法修复这条路径（源码核对）。 |

### 已知问题 PG-TX-01：与下一步

- **隔离验证可继续。** 1.2 已独立复验，结果见下文。后续隔离用例遇到 `PG-TX-01` 时，记录受影响场景和实际结果。正式切换仍须通过 1.1。
- **业务兜底。** 发布和回执同事务保存，事务返回后用新请求从内容库核对同一命令的回执。只有匹配回执才确认发布成功；若无法确定结果，保留原命令键供查询或有限的幂等重试，禁止换新键盲目重发。短时间内多次连接或 `BEGIN` 错误时可暂缓新的内容写入，减少连接池压力；此措施只是限损，不能归还已泄漏的连接。
- **单独修复和验收 1.1。** 候选方案为经过验证的官方版本组合，或回移最小修补；采用补丁前记录锁定版本和维护责任。复跑原故障矩阵：`COMMIT`/`ROLLBACK` 错误能传到调用方；真实提交被拒与提交确认丢失可由事务错误及回执区分；连续 `BEGIN` 失败超过池容量后，数据库恢复即可发布，无需重启 Core。核对连接释放或丢弃、无部分写入、原命令可安全重试。1.1 未通过前不切换默认 Compose、正式 Setup 或现用内容写入。

## 1.1 事务缺陷修复复验（2026-11-25）

仓库补丁锁定 `@payloadcms/drizzle@3.94.2` 和 `drizzle-orm@0.45.2`，分别修复事务结束错误传递及连接借出后失败的释放。冻结版本仍为 Node `22.23.5`、Payload 与官方 PostgreSQL adapter `3.94.2`、PostgreSQL `15.20`。[Payload 补丁](../../../../patches/@payloadcms__drizzle@3.94.2.patch) · [Drizzle 补丁](../../../../patches/drizzle-orm@0.45.2.patch)

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-postgres-pilot.mjs
volta run --node 22.23.5 node packages/core/scripts/payload-postgres-pilot.mjs --upstream
```

全新依赖和隔离数据库复跑 **9/9**。两个连接池中同基线的 20 次竞争只提交一次。延迟约束拒绝提交和回滚断连均向上层传播，容量 3 的池连续出现 7 次 `BEGIN` 失败后，借出数和等待数为零，同一命令可直接重试。提交确认丢失时从独立连接读取匹配回执。`--upstream` 是对照组，退出非零并复现原来的三项故障。替换锁定依赖须复跑同一矩阵，确认上游已通过后才能移除补丁。

## 1.2 原生内容模型复验（2026-11-25）

实施 Agent 和监督方分别复跑，均退出 0，7 项检查通过，另外复现了两种直接使用原生调用时的反例。版本为 Node `22.23.5`、Payload 与 `@payloadcms/db-postgres` `3.94.2`、Drizzle `0.45.2`、pg `8.20.0` 和 PostgreSQL `15.20`。脚本启动临时 PostgreSQL 容器，只绑定随机本机端口，结束后清理容器和临时文件。通过独立 Local API 原型验证模型语义。[复跑脚本](../../../../packages/core/scripts/payload-native-content-pilot.mjs)

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-native-content-pilot.mjs
```

| 范围 | 实测结果 |
| --- | --- |
| 站点品牌和关系 | Global 只存一份 Logo 关系，站名和描述各语言独立，缺译可返回空值。分类 Collection 支持翻译标签，文章译文可关联分类和封面。 |
| 逐语言发布 | 一篇文章使用一个稳定身份，每种语言有独立 Payload 文档。中文版发布时，明确请求英文得到空结果。英文发布后保存新的正文、SEO、slug、分类和封面，公开查询仍读取原发布值，直到英文重新发布。英文发布或撤下保持中文不变。公开查询由 Mosaic 显式限制语言、已发布状态、筛选项和返回字段。 |
| 历史恢复 | Mosaic 先校验历史版本属于指定文章和语言，再调用普通草稿更新追加新版本。实测拒绝跨译文恢复，源历史和公开版本都保持原值。 |
| 单语撤下 | 对指定译文以 `draft: false`、`publishAllLocales: false` 更新原生 `_status` 为 `draft`，追加历史且只撤下该译文。该文档的 Payload 状态决定公开可见性。 |
| 版本化迁移 | 关闭 schema push。从已有发布数据的旧结构迁移，在译文主表和版本表各增加一个可空副标题字段。旧内容、发布状态和历史 ID 保持可读。新字段可继续编辑、发布和随历史恢复，重启后迁移各保留一条记录。 |

直接调用 `restoreVersion` 时，3.94.2 的 Local API 没有下传 `draft: true`。实测恢复已发布历史会替换公开内容，恢复历史草稿会撤下该译文。`unpublishAllLocales: true` 实测原地改变了已有历史版本的状态。上述两条受控操作分别覆盖恢复为草稿和追加历史的撤下。正式入口仍须接入平台授权、预期修订与命令回执。[恢复接口源码](https://github.com/payloadcms/payload/blob/v3.94.2/packages/payload/src/collections/operations/local/restoreVersion.ts) · [撤下反例和受控操作](../../../../packages/core/scripts/lib/payload-native-content-lab.mjs#L181)

## 1.3 预览、语言和媒体复验（2026-11-25）

PostgreSQL 原型 **10/10**，Core 真实本地媒体入口 **6/6**，Core 与 RustFS 存储连接 **11/11**。原型使用 Node `22.23.5`、Payload 与官方 PostgreSQL adapter `3.94.2`、Drizzle `0.45.2`、pg `8.20.0`、PostgreSQL `15.20`。真实媒体入口运行编译后的 Core，使用临时 SQLite 平台数据、独立本地目录和 RustFS `1.0.1`。以下命令从仓库根目录运行。

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-content-consistency-pilot.mjs
volta run --node 22.23.5 pnpm --filter @mosaic-base/core build
volta run --node 22.23.5 node scripts/storage-recovery-acceptance.mjs
docker build -f Dockerfile.rustfs -t mosaic-base-rustfs:acceptance .
volta run --node 22.23.5 node scripts/storage-management-acceptance.mjs
```

| 验收项 | 操作和结果 |
| --- | --- |
| 固定预览 | 签发带源草稿、直接目标版本、媒体身份和语言结果的预览。更新源草稿，重新发布或撤下目标，补齐之前回退或缺失的语言后，原预览仍读取同一版本与语言，且只展开直接依赖。收回源或实际使用的目标权限返回 403。清理任一绑定历史后返回 410，仍在公开使用的版本受保护。 |
| 语言禁用和发布 | 通过两个独立 Payload 连接池并观察 PostgreSQL 锁等待，验证两个提交顺序。发布先提交时，即使影响篇数相同，版本变化也使原禁用确认失效。禁用先提交时拒绝后续发布，无多余版本，其他语言仍公开可读。 |
| 媒体引用和删除 | 引用先提交则删除冲突，删除标记先提交则新引用冲突。未完成、私有、未登记或删除中的媒体不能被公开内容引用。提交前故障时，Payload 版本与引用一起回滚。删除标记提交后才调用供应商。数据库状态不可确认时保持字节，供应商失败保留 `deleting`，重新打开连接后可继续清理。 |
| 真实上传及失败恢复 | 在 HTTP 上传写入缩略图时终止 Core。`pending` 的文件不能通过公开 URL 读取，文章写入也拒绝该引用。重启可见未完成记录。确认清理后，用相同 `uploadId` 重新提交，沿用原操作和存储连接。删除部分字节后中断也能重启并清理其余对象。 |
| 真实分片与私有媒体 | WebSocket 第一个分片写入后可查询进度，文件未齐时拒绝合并。最终按原字节合并到仅所有者可用的暂存区，其他用户查不到暂存。匿名或其他用户均不能读取私有原图和缩略图，所有者可读。 |
| 非默认连接重启 | 上传到第一个 RustFS 连接，再将第二个设为默认。新 Core 进程使用同一 SQLite 数据和存储加密密钥，仍从第一个连接读回原图与缩略图，校验字节摘要和私有读权限。 |

验收发现并修复两个真实入口问题。HTTP 分片状态查询使用与 WebSocket 相同的用户 ID，使同一暂存记录可查询。RustFS 构建上下文显式包含启动脚本，构建与实际服务启动均通过。[分片查询](../../../../packages/core/src/system/oss/oss.controller.ts#L55) · [RustFS 构建上下文](../../../../.dockerignore)

这轮完成隔离协议和现有媒体入口的复验。PostgreSQL 原型使用冻结适配器的事务会话，把 SQL 锁和 Payload 写入放在同一事务。原型以已提取的直接引用和权限夹具验证预览，正式富文本解析、权限、媒体目录及连接记录迁移和真实入口接线须在正式接入中复验。下一项 1.4 验证同一 PostgreSQL 实例内两个逻辑库的从零安装与恢复。

## 1.4 双库空库与第一层实测（2026-11-25）

Core 内容引擎在 Nest 生命周期加载官方 Payload Local API。隔离 PostgreSQL 模式使用 `DATABASE_PROVIDER=postgresql`、`MOSAIC_CONTENT_POSTGRES_URL` 与独立的 `MOSAIC_CONTENT_SECRET`，后者至少 32 个字符。先校验实际连接的内容库与平台库名称不同，再应用内容迁移。PostgreSQL 禁用自动 schema push。默认 Compose 和当前体验库仍使用原有启动路径。[Core 内容引擎](../../../../packages/core/src/system/content-engine/content-engine.service.ts)

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-dual-database-pilot.mjs --builtins
volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:payload-sqlite
volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:managed-content --browser
```

双库脚本使用临时 PostgreSQL 15.20、Payload 与 PostgreSQL adapter 3.94.2、TypeORM 0.2.45，分别以受限账户执行 61 项平台迁移及 3 项内容迁移。用真实 HTTP 从空库完成 Setup、登录和角色授权。分别 `pg_dump` 后恢复到新逻辑库，原账号、会话、权限和内容可读。关闭任一库的账户连接，另一库仍可访问，Core 拒绝就绪并报告故障库。SQLite 只按实际接通的试点操作验收，1.5 的轻量部署验收仍独立进行。

| 已接入的内置内容 | 验收 |
| --- | --- |
| 首页纯文本 | 管理员先在站点设置启用语言，编辑者在首页文案页选择语言并保存。公开字典入口和 DynamicContentSDK 支持同一语言，缺译回退站点默认语言。实测 `ar`、`ja-JP`、`sr-Latn` 且重启读回。 |
| 翻译词条 | 管理和公开 API 使用 Payload 词条及命名空间修订集合。实测同命名空间并发创建、重复键、同基线冲突、过期导入确认、按语言读取和回退、分页及删除，平台旧表无写入。 |
| 表单定义 | `POST /form/:id/publish` 和 `POST /form/:id/unpublish` 使用 `expectedRevision`。匿名提交带展示的 `schemaVersion` 及可选语言，过期响应要求刷新。表单服务在平台库保存提交及实际接受的结构与语言，保留历史、权限、限频及大小限制。 |

站点内容语言使用 `Intl.getCanonicalLocales` 可规范化的标签，单个标签最长 128 字符。Edge 在隔离试点的 Admin 添加阿拉伯语、日语和带文字体系的塞尔维亚语，拒绝重复标签，并验证匿名 Default Site 的站名渲染。

## 第一阶段验收

完整模式使用一个 PostgreSQL 实例。TypeORM 与 Payload 各自管理逻辑库和迁移，Mosaic Core 进程通过 Local API 消费 Payload。默认 Compose 自动准备数据库和受限账号。部署者可用同版镜像接入外部 PostgreSQL。SQLite 保留给本地开发和隔离试点，生产 Core 在缺少 PostgreSQL 内容配置时退出。

### 编译后的 Core 与真实 PostgreSQL

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-dual-database-pilot.mjs --builtins
docker build -f Dockerfile.rustfs -t mosaic-base-rustfs:acceptance .
volta run --node 22.23.5 node packages/core/scripts/payload-dual-database-pilot.mjs --builtins --rustfs
```

隔离 PostgreSQL 15.20 执行 62 项平台迁移及 6 项内容迁移。验证实际登录、角色权限、Setup 中断重试和双 Core 争用；已初始化的平台库拒绝搭配其他内容库。两库分别失联时 Core 退出并诊断故障库。

| 内容 | 已验证的行为 |
| --- | --- |
| 站点展示和语言策略 | Setup 站名、共享 Logo、翻译回退、展示和策略独立修订。语言禁用在受影响发布数量相同而版本变化时拒绝旧确认，禁用时拒绝新发布并停止读回。 |
| 首页区块 | 文本、CTA 链接、富文本、图片；后台写入应用语言策略和权限，公开值可从 `content.dynamic` 读取。无值回退，危险链接拒绝，富文本清理，具备生效引用的图片禁止删除。 |
| 文章和分类 | 公共和草稿隔离、逐语言发布和撤下、版本恢复、分类和地址查询、同基线竞争、媒体引用保护。预览固定文章版本和该版本使用的分类快照，当前权限撤回后返回 403，清理快照后返回 410。 |
| 词条和表单 | 词条的命名空间、修订和批量导入确认；表单的已发布版本、历史提交、过期提醒、限频和大小限制。已验证首页、词条和表单定义没有写入各自的旧表。 |
| 媒体 | 真实上传和 WebSocket 分片、私有原图与缩略图授权、同一操作重试、媒体引用与删除的两种获锁顺序。启动后可用原操作清理失败的本地删除。 |
| 备份恢复 | 停写后导出两库至新逻辑库、复制媒体数据，原账号、权限和内容继续可用。RustFS 用例在恢复 Core 时复用同一隔离对象服务，比较本地与 RustFS 原图和缩略图 SHA-256，复验私有权限及错误密钥拒绝就绪。 |

### Portal、后台及生产镜像

```sh
volta run --node 22.23.5 node scripts/payload-content-compose-acceptance.mjs
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 volta run --node 22.23.5 node packages/core/scripts/payload-dual-database-pilot.mjs --builtins --blog
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 volta run --node 22.23.5 node scripts/payload-content-compose-acceptance.mjs --blog
```

第一条从空卷启动默认生产 Compose，走完 Setup、登录、首页图文、文章多语言发布、媒体保护、重建与外部 PostgreSQL。实测空卷启动到全部健康约 25 秒，计时从镜像构建完毕开始。镜像与就绪后单次内存采样如下。Core 容器实际使用 Node 22.23.3。

| 服务 | 镜像大小（MiB） | 内存采样（MiB） |
| --- | ---: | ---: |
| Core | 764.3 | 437.3 |
| Admin | 226.7 | 38.0 |
| Default Site | 807.9 | 51.4 |
| Portal | 313.8 | 12.1 |
| PostgreSQL | 273.1 | 32.1 |

第二条启动隔离的 Core、Portal、Default Site 和 Blog。第三条从新 Compose 项目和空卷构建生产镜像。生产 Edge 实际登录 Admin 并保存、重载读回 `sr-Latn` 首页标题；访问首页切换语言后，博客继承访客偏好，文章详情切回 `en-US` 时 URL、文档与文章身份保持一致。Node SSR 和浏览器读取同一已发布译文。生产构建曾在重写请求中丢失文章标识，已固定由实际路径向内部读取入口传递标识；复验同时覆盖列表分页及请求携带伪造标识。命令均使用临时端口和合成数据。浏览器应预装 Edge，未设置 `MOSAIC_PAYLOAD_BROWSER` 时只执行 HTTP/SSR 验收。

将 `MOSAIC_PAYLOAD_IMAGE_PROJECT` 设为先前构建输出的 `mosaic-content-…` 项目名，可复用那一轮镜像并重新使用空卷验收。首次验收执行完整构建。启动失败时应先核对各个容器的健康状态，再复验 Portal 路由。

第一阶段覆盖现有内置内容的正式入口。独立可复用条目的通用跨内容引用与结构化值、站内和独立应用的生产建模、通用 `content.entries` MF、SQLite 轻量交付仍按任务清单验收。文章沿用内容领域权限，通用草稿模型另行验证编辑与发布授权。

## 第二阶段站内验收

活动设置和讲师记录是隔离测试用例。`/events` 页面现由 SQLite 试点临时装入测试站点。生产 Compose 验收通过同源浏览器测试页和 Node Shell 消费通用 SDK，默认站与本地体验环境已移除活动页及演示初始化。

站内单条 `activity-settings` 与多条 `speakers` 的验收使用生产 Core 的 Payload PostgreSQL 内容库。显式迁移安装三个固定集合。公开可见的记录保存后即可读取，应用归属的写入和通用草稿仍属于后续验收。默认安装提供通用后台与 SDK。

```sh
volta run --node 22.23.5 node packages/core/scripts/payload-dual-database-pilot.mjs --builtins
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 volta run --node 22.23.5 node scripts/payload-content-compose-acceptance.mjs --managed
```

- PostgreSQL 用独立请求和第三连接控制模型行锁。实测同基线保存只有一方成功；分别覆盖停用和启用新定义先于或后于记录保存，两种操作都没有留下部分写入。SQLite 引擎试点回归 16 项通过。
- 默认生产 Compose 空卷完成 Setup。开发者经 Admin 提交模型，管理员启用与分配显式角色授权。验证重复键、非法字段、私有字段、按共享枚举过滤后分页、新增 `ja-JP`、逐字段回退和实际取值语言、隐藏、归档和停用。
- 生产 Edge 以仅有定义权限的业务开发者从侧栏「模型清单」新建 `browser-notes`，它是活动设置和讲师以外的模型。独立管理员启用模型并把记录读写授予专属角色。笔记与讲师的运营账号分别维护各自记录，彼此的菜单不显示对方模型，直接请求对方记录接口均返回 403。同源测试页面通过已发布的 Browser Shell 加载 `content.entries`，按新模型键读取并渲染运营填写的中文。
- 生产 Edge 从模型清单的「编辑模型」为已启用的 `browser-notes` 新增一个可选字段。管理员启用新版后，旧表单提交返回 409；刷新后，原值保留，新字段为空，运营可以补填。重命名已有字段的候选无法启用，上一版及补填的内容继续可读。
- 生产 Edge 经可视化表单配置模型、双语名称、枚举及列表列，切到 JSON 核对并修改菜单顺序，切回表单创建。无效 JSON 原稿保留；编辑已有模型时可视化新增字段，切换 JSON 核对后再次从表单保存，并完成启用和内容读回。
- 空库 Setup 后的站内自定义模型列表为空。验收先通过管理入口创建样例，再由业务开发者登记 `browser-notes`。关闭其侧栏入口并启用新定义后，获授权的运营可从内容目录编辑，其他运营角色仍无法读取该模型，前台公开 SDK 继续返回可见记录。
- Edge 以受限运营身份在实际 Admin 保存。初次验收从 `/events` 的 SSR 和浏览器读回内容。移除默认站演示页后改用隔离测试页和 Node Shell，验证日语读取、读写权限、私有字段隔离和容器重建读回。
- 相关 Core 测试 11 项通过，SDK 用法、权限目录、文档及 OpenSpec 严格校验通过。全量 Core 仍有两组测试失败，涉及已移除的逐应用 MF 表和旧 Category JWT 守卫读取次数断言。

## 内置模型验收

2026-11-26，以生产 Core 和 Admin 镜像启动隔离 Compose，从空卷完成 Setup。内容库迁移 `20261126_000008_system_content_extensions` 为原生文章、文章版本、翻译词条添加可选 JSON 字段，并初始化两份空扩展定义。内容模型页展示文章、翻译词条、分类、站点展示及表单定义。文章和翻译词条可配置扩展字段。

```sh
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 volta run --node 22.23.5 node scripts/payload-content-compose-acceptance.mjs --system-models --blog
```

可通过 `MOSAIC_PAYLOAD_IMAGE_PROJECT` 复用构建后的镜像。本轮使用 `mosaic-content-260011260006`。Edge 运行了 Admin 表单及同源 Shell 消费用例。核心用例与博客可一起运行，也可省略 `--blog` 单独复跑。

- **权限与模型。** 实际 Admin 从候选定义启用两个模型的字段。只具备定义权限的开发者可以提交候选，调用启用或读取词条元数据返回 403。运营可以维护各领域数据，调用模型登记或候选接口返回 403。拒绝复用锁定的字段键及公开词条元数据。站内同名 `articles` 模型可以注册，系统定义独立。
- **文章。** 运营在既有编辑器填写阅读时长和内部备注。旧公开版本保持空值，授权预览读取固定稿中的公开值。恢复历史稿后发布，Browser 和 Node 官方 `content.articles` 返回 `extensions: { readingMinutes: 5 }`，内部备注留在后台，其他译文保持原值。旧定义写入返回 409。用第三个 PostgreSQL 连接控制行锁，分别验证启用先提交时拒绝旧写入、文章先提交时保留其值。
- **翻译词条。** 运营在原编辑弹窗填写来源链接，管理接口读回；旧定义写入返回 409。词典替换导入更新译文并保留同一词条的来源链接。Browser 和 Node 官方 `i18n.messages` 均返回 `{ title: "Imported translation" }`。
- **保留数据。** 隔离 Compose 保留卷重建后读回发布值、词条元数据和字符串映射。现有体验站的 Core 和 Admin 已原位升级，原账号可登录，两份已存在文章版本的校验值一致，博客访问成功。该体验卷升级前的词条列表为空，词条历史升级验收仍纳入 4.3。

### 五种内置模型与菜单图标复验

Core 及 Admin 镜像 `mosaic-content-260011260009` 用空卷启动。带 Browser 的验收验证了 `_articles`、`_translation-entries`、`_categories`、`_site-presentation`、`_form-definitions` 的候选、启用和运营填写。自定义 `_articles` 被拒绝，自定义 `articles` 可正常创建。管理员在可视化界面选图标，启用后内置文章和自定义模型均在侧栏显示生效图标。

分类详情、站点设置和表单定义均可回读已保存的值。文章详情仅返回允许公开的分类扩展，表单草稿与公开版本隔离。Browser 验证已发布的文章、站点扩展和字符串词条。该次 Edge 在测试完成后的关闭阶段停住，Node 和容器重建使用同一版本镜像单独复跑。Node SDK 与保留卷后的扩展值读回均通过。

本地体验环境执行 `20261126_000009_complete_system_content_models`，迁移前后对照文章与词条的候选、生效字段及修订一致。重新选中 Core 镜像附带的官方内容制品，验证后台五种模型页面、表单定义页面、首页、博客及站点扩展公开接口。

2026-11-27 移除 `_form-definitions` 的额外模型登记及后台入口。镜像 `mosaic-content-260011270010` 使用 `--system-models` 复验四种内置模型、侧栏图标及旧入口的未找到状态。Core 表单的发布、翻译、按版本填写和历史提交测试通过。本地升级仅删除该登记，其他模型定义和表单表的升级前后校验一致。

## 第三层应用内容验收

```sh
node scripts/payload-content-compose-acceptance.mjs --managed --managed-app
```

隔离 Compose 从空卷启动，Core 使用本次构建，Admin、Portal 和 Default Site 复用生产镜像。Core 通过 `host.docker.internal` 发现测试应用的声明。应用服务凭据在验收进程中临时派生。

- 两个独立 HTTP 服务通过正式应用声明入口登记，并由管理员审批服务授权。应用使用各自的服务身份提交私有 `interest-submissions` 候选。管理员通过生产 Admin 的 BFF 启用模型，候选未启用时 Core 拒绝记录写入。
- 业务 HTTP 服务校验用户提交与运营凭据。提交生成私有记录，运营接口查到该记录并将状态从 `pending` 改为 `contacted`。第二次使用旧修订返回 409。
- 同名两个模型内使用同一个记录键，内容独立。Core 拒绝请求体自报归属。匿名列表和详情都返回缺省。应用记录写入授权撤回后，同一服务令牌只能读取；应用停用后读取也被拒。手工登记服务不能进入正式内容作用域，声明注册主条目不能被删除或以相同服务键重建。
- 保留卷重建生产容器后，应用通过 HTTP 读回 `contacted` 和修订号 2。站内模型、Node SDK 和文章回归通过。业务提交和运营处理使用 HTTP 测试服务验收。

## 三层闭环收尾复验

### 内容目录与运营权限

从空卷构建并启动生产 Compose，用独立的开发者、模型管理员、运营、只读和无内容权限成员在 Edge 复验。内容目录固定汇总成员可读的领域入口与自定义模型。已挂载模型在「内容管理」中按自定义分组显示，仅目录模型无需出现在侧栏。普通运营在目录和记录页只看到内容操作。

验证了「只读讲师 + 词条读取」角色在目录看到讲师和词条入口，文章入口未出现。直接打开讲师记录只能读，请求写入返回 403。无授权成员无目录链接，直开记录无内容，同源管理 API 拒绝读取。可写运营完成创建与修改，修改候选后重载继续编辑，公开 Browser SDK 读回授权字段。

```sh
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --managed --managed-app --system-models
```

### 前台消费复验

同一批生产镜像先验收默认站，再安装独立博客。Browser 和 Node 都通过 Shell 的正式制品读取站内模型、公开文章扩展和站点扩展。词条 SDK 保持字符串映射，公开自定义内容接口拒绝写入。新建并启用业务模型前后 `content.entries` 的版本相同。博客 Node 读取已发布扩展，Edge 验证 Default Site 和 Blog 在同一 URL 内切换 `sr-Latn` / `en-US` 并跨应用保留语言偏好。应用自有记录与内置、站内模型均在保留卷重建后读回。

```sh
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-22e33d9db08d MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --system-models --blog
```

Admin 71 项、Client SDK 39 项测试通过。Admin 类型检查、SDK 用法、文档引用和本变更 OpenSpec 严格校验通过。Client SDK 的依赖树没有 Payload 或其 PostgreSQL 适配器。

### 空库与旧写入复验

复用同一批生产镜像，从新数据库卷启动。容器启动时生成数据库凭据，镜像检查和 Setup 前的用户表确认没有预建体验数据或预置管理员。保存首页后，旧字典写入返回 409。完成文章、分类、词条与表单写入后查询平台库，旧文章和版本、分类、词条、表单结构及动态内容字典表仍无记录。表单提交继续由独立表单服务管理。发布、草稿隔离、媒体引用保护以及可选博客的公开消费使用同一批镜像的对应场景验证。

```sh
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-22e33d9db08d node scripts/payload-content-compose-acceptance.mjs --managed --system-models
```

## SQLite 轻量模式评估

使用 Payload 与 SQLite 官方适配器 3.94.2、SQLite 3.45.1，保留默认事务配置。直接调用 SQLite 适配器的 `beginTransaction()` 得到 `null`，完整内容模式仍使用 PostgreSQL。

| 范围 | 验收结果 |
| --- | --- |
| 隔离开发试点 | 两个空文件启动和 Setup，按角色写首页文案，公开 SDK 读取和语言回退。停止 Core 后将平台库与内容库分别备份，在新的路径恢复，管理员可登录，原值与各语言译文可读。 |
| 通用引擎原子语句 | 复合唯一键和修订冲突、独立连接竞争、启停与保存顺序、注入写入故障、写入进程退出后的完整记录及重启读回均通过。 |
| 正式发布保证 | 默认适配器缺少多操作事务。对依赖同事务的发布指针、版本和回执、媒体引用保护及语言禁用，维持 PostgreSQL 完整模式。 |

```sh
node packages/core/scripts/payload-sqlite-pilot.mjs
node packages/core/scripts/managed-content-engine-experiment.mjs
```

## 共享语言选择器验收

站点新增语言、文章译文、翻译词条、模型标签和通用记录编辑使用同一组件。新增语言可搜索名称或标签，也可输入自定义标签。现有语言在各编辑器中按启用状态、历史记录和当前草稿显示。文章切换目标译文时保留当前编辑，打开另一译文前继续确认未保存改动。

生产 Admin 镜像 `mosaic-content-816ee599b467-admin` 在 Edge 验证了搜索超过 60 项的列表、选中 `es-419`、拒绝重复的 `SR-latn`、读回历史 `de-DE` 并显示停用状态。词条切换语言后还能继续编辑原草稿。取消跳转至文章译文后仍显示未保存的原标题输入。模型名称双语写入后可从 JSON 读回，运营切换语言填写同一内容记录后可以一并保存。公开内容逐字段回退仍返回原来的值及实际使用的语言。

## 发布候选与上一版 Payload 升级验收

Core、Admin、Default Site、Portal 同用本地候选镜像组 `mosaic-content-816ee599b467`。默认 Compose 从空卷启动，Setup 前管理员数量为 0。Setup 后出现四个内置模型，自定义模型列表为空，默认站的 `/events` 返回 404。运行其余用例时才创建测试模型，保留卷重建后通过生产接口读回。

| 身份 | 操作与结果 |
| --- | --- |
| 业务开发者 | 从后台新建自定义模型、提交候选。直接启用模型或读取受限词条字段返回 403。 |
| 模型管理员 | 启用候选，按模型给不同运营分配权限。启用含破坏性字段重命名的候选返回 409。 |
| 运营 | 在授权模型中完成中英文填写、记录可见性切换与归档。编辑文章阅读时长及词条来源链接。读取其他运营的模型或提交模型候选返回 403。 |
| 只读成员 | 内容目录标明可读模型，记录页提供查看入口，直接写接口返回 403。 |
| 无内容授权成员 | 我的工作区无内容目录入口，直开记录页无法查看，记录读取接口返回 403。 |
| 访客 | Browser 与 Node SDK 读回发布文章的 `extensions: { readingMinutes: 5 }` 及词典字符串映射。后台备注和未发布草稿不出现在公开结果。 |

升级用例从 `mosaic-content-260011260009-core` 写入测试数据，再换成候选 Core。升级后和整组容器重建后都逐项对照管理端当前草稿、历史版本和公开版本。公开文章的 `readingMinutes` 仍为 6，草稿为 9。既有词条译文、来源链接和公开词典内容均一致。旧 `_form-definitions` 登记随迁移移除，Core 表单发布与历史填报在空库验收中仍可用。

```sh
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-816ee599b467 MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --system-models
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-816ee599b467 MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --managed --managed-app
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-816ee599b467 MOSAIC_PAYLOAD_PREVIOUS_CORE=mosaic-content-260011260009-core node scripts/payload-content-compose-acceptance.mjs
```

本地体验组合已切换这四个应用镜像，沿用原 PostgreSQL 实例、Core 数据卷和可选博客。升级前后核对了 4 条文章、9 条文章版本、5 条模型记录、10 条 Payload 迁移记录及空词条表的数量和校验值。原管理员登录成功，后台能查看四个内置模型，Portal 首页、博客和公开文章返回 200，体验库的草稿文章返回 404。带词条数据的升级由上述隔离用例覆盖。

## 推广说明首版

Core 登记推广说明及版本，迁移 `20261127_000011_promotions` 增加首页绑定及文章版本引用。推广说明按整条记录发布，语言字段使用站点启用语言，链接共享。运营经 Mosaic Admin 保存和预览草稿，发布由 `platform:content:publish` 单独授权。

默认首页和博客文章都用稳定键引用同一条说明，公开页面读取当前发布版本。授权文章预览在签发时绑定直接引用的目标版本和实际语言。验收确认保存 30 天草稿后两处仍显示 14 天，发布后两处变成 30 天，旧预览仍展示 14 天。额外验证了编辑者直接发布返回 403、无效关联返回 400、旧版本发布返回 409、富文本过滤、推广说明缺译回退和撤下后隐藏可选区块。

```sh
node scripts/payload-content-compose-acceptance.mjs --blog --promotions
```

本地体验镜像组使用 `mosaic-content-60efd295f902`，原数据卷和管理员账号可继续使用。迁移后校验原文章和历史版本一致，再加入一条 14 天的演示说明和文章。该用例覆盖固定模型和可选直接引用，通用模型的高级编辑与发布、旧字典其他运营用途及必需引用仍按 3.1e 和 3.3 跟踪。

## 自定义模型字段引用退役

此前两个普通模型之间的整字段绑定试点已结束。迁移 `20261127_000013_retire_managed_field_bindings` 清理候选和生效定义中的旧选项、前移对应修订、隐藏使用旧绑定的公开记录，并移除旧查询索引。数据库保留原始记录和值供核对。管理端只返回直接填写值，保存校验通过的直接值时移除该记录的旧绑定数据。

Core 的旧来源查询返回 404，含旧标记的定义及含旧绑定的写入返回 400。Admin 移除了来源选择控件，旧 Admin 接口返回 404。数字、布尔、日期和直接选用媒体通过正式生产镜像验收，涵盖类型和文件访问校验、图片、MP4、WAV、PDF 的实际读取、使用中媒体删除保护、正式 Node SDK 投影及保留数据卷重建。Edge 中开发者建模、管理员授权、运营编辑和 Browser SDK 渲染均通过回归。文章发布、固定预览、历史和外部 PostgreSQL 接入也通过。

```sh
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-53a3c038f588 MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --managed --managed-media
```

本地体验已升级 Core 和 Admin 至 `mosaic-content-53a3c038f588`。旧示例 `reference-demo-defaults` 和 `reference-demo-events` 均已停用，旧引用记录已退出公开读取。升级前后核对 6 条文章、14 条文章版本、4 条自定义记录的内容和 3 条直接填写记录的状态，校验值一致。Edge 实测管理员登录、直接填写页和旧接口 404。Portal 首页、博客列表及示例文章均返回 200。

独立「元数据」工作区按 [3.3](tasks.md#3-模型领域与消费接入) 跟踪。

## 元数据发布与消费验收

以下为初版验收记录。现行输入、引用及预览方式见[内容管理文档](../../../../docs/CONTENT.md#metadata-references)与[元数据引用规范](../../../specs/content-field-metadata-references/spec.md)。

迁移 `20261127_000014_metadata` 在现有内容 PostgreSQL 登记配置组、消费配置及不可变版本，并保存发布指针、命令回执、依赖和固定预览。Core 复用站点语言事务锁和媒体目录。Admin 的「内容管理 → 元数据」可创建配置组、填写共享值和译文、保存消费配置、固定预览并发布。已有 `platform:content-model:define`、`platform:content:write` 和 `platform:content:publish` 分别控制定义、值和发布。

配置组示例为 `events.ai-workshop`。Browser 和 Node 使用相同的 `content.entries.getMetadata` 与 `getMetadataBindings`。Default Site 读取名为 `site.home` 的公开绑定，以 `buttonTitle`、`buttonUrl` 及可选 `poster` 展示报名入口。文章编辑器可插入公开配置中的行内值和图片。表单可公开消费 `forms.form-<表单 ID>` 的标题、标签与占位文字，提交仍按其结构版本校验。

隔离生产 Compose 验证了空库 Setup、Admin 登录、名额由 50 到 75 的草稿隔离、Browser 和 Node SDK、首页与博客 SSR、URL 路径及查询参数编码、布尔值、结构化列表、媒体替换和旧预览。源发布和必需消费者发布并发时只有一方成功。修改导致显式转换失败以及撤下受保护来源均返回冲突。容器重建后读回公开值和媒体。

```sh
MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --blog --metadata --managed-app
```

最终验收同时覆盖 Edge 新建配置组、录入零值和发布，运营可编辑消费值且无权修改目标定义或发布，两个登记应用用同名键只能读取各自的私有配置。表单展示随源值更新，填报使用同一结构版本并成功提交。

本地体验的 Core、Admin 和 Default Site 已更新到 `mosaic-content-4710d648f87f`。原管理员在 Edge 登录并打开元数据工作区，Admin 转发接口、Portal 首页和博客均可访问。数据库迁移后，6 篇文章、14 个历史版本、4 条自定义记录和 1 条推广说明的校验值一致。

## 元数据直读与可视化编辑验收

以下为消费配置退役时的验收记录。后续统一字段引用的写法与 SDK 出口见[内容管理文档](../../../../docs/CONTENT.md#metadata-references)。

元数据列表链接到独立创建与详情页。运营按类型编辑共享值和译文，开发者在「字段设置」调整定义。Browser 和 Node 直接读取已发布的源组或字段，标量转换由读取时指定的目标类型触发。首页与表单读取各自的元数据组，文章正文按插入位置渲染文字或图片，保留固定文章预览。

正式镜像 `mosaic-content-27ef9b3bb792` 从空库通过 Setup 与登录、Edge 可视化新建并发布数字零和日程列表、Browser/Node 转换、表单显示与提交、源值从 50 到 75 的草稿隔离、文章保护与固定预览。SDK 测试 40 项和 Admin 测试 71 项通过。

```sh
MOSAIC_PAYLOAD_IMAGE_PROJECT=mosaic-content-27ef9b3bb792 MOSAIC_PAYLOAD_BROWSER=1 MOSAIC_EDGE_CHANNEL=1 node scripts/payload-content-compose-acceptance.mjs --blog --metadata
```

本地体验升级到相同 Core、Admin 和 Default Site 镜像，MF 内容 SDK 启用修订 7。迁移 `20261127_000015_retire_metadata_bindings` 删除 3 条旧消费配置，升级前后 3 个配置组的修订及 8 篇文章的内容校验值一致。Edge 实测打开元数据列表和独立详情，读到 75 席草稿，公开文章仍显示 50 席。首页直接跳转示例文章，报名表接口读取配置组里的中文标题和标签，旧消费配置入口返回 404。

## 最终交付复验

2026-11-28：复用体验环境的 Core、Admin、Portal、Default Site 和 Blog 镜像，以临时项目从空卷跑完两组生产 Compose 回归，测试项目及测试卷在结束时清理。默认体验环境不改数据、不重启。

| 范围 | 本轮实测 |
| --- | --- |
| 内置内容 | 空库 Setup 和登录、首页、文章按语言发布、扩展字段和历史、授权固定预览、媒体引用保护，以及词条和表单按其契约读写。 |
| 站内模型 | 单条、多条定义，独立授权、共享和翻译字段、枚举筛选和分页，正式 Node SDK 读取；保留卷重建后仍读到相同记录。 |
| 独立应用 | 通过声明登记，按应用服务身份维护私有记录，验证同键隔离、防止伪造归属、旧修订冲突、撤权及停用，重建后读回。 |
| 元数据 | 从 50 保存为 75 的草稿仍显示 50；发布后首页、记录、文章、词条、表单等返回解析后的内容，搜索同步更新，签发前的预览仍使用 50。表单展示更新不改变填报结构版本。 |

```sh
# 省略镜像变量时脚本自行构建；本轮镜像组的本地别名为 mosaic-content-aab3f852da9e。
node scripts/payload-content-compose-acceptance.mjs --managed
node scripts/payload-content-compose-acceptance.mjs --system-models --blog --metadata --managed-app
```

两组均复验保留卷重建和显式接入 PostgreSQL。Browser 和角色操作证据见[前台消费复验](#前台消费复验)及[字段引用验收](../2026-11-27-add-content-field-metadata-references/tasks.md#验收记录)。本轮另在现有体验环境用公开 API 和 Blog 页面只读验证中英文活动名、共享名额 50、文章封面及正文，没有向公开响应暴露引用标记。

Admin 75 项、Client SDK 40 项、Core 内容权限和引用 13 项通过。新增引用回归证明：源数字字段拒绝引用对象，源文本保留字面占位符，源富文本清除引用标记，解析只读取直接源值。体验站既有文章页 hydration 警告不属于这次引擎切换；不作为已修复问题。

已交付 PostgreSQL 完整模式和三层内容能力。SQLite 仍限隔离验证，通用模型高级编辑见[后续范围](tasks.md#后续范围)。
