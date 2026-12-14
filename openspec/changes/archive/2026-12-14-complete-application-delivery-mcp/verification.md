# Verification

## 2026-12-12 本地隔离预检（模拟供应商，非真机证据）

入口是 [verify-application-delivery-local.mjs](../../../scripts/verify-application-delivery-local.mjs)。先构建 Core、Admin 和 Portal，再从仓库根目录运行：

    pnpm --filter @mosaic-base/core build
    pnpm --filter @mosaic-base/admin build
    pnpm --filter @mosaic-base/portal build
    node scripts/verify-application-delivery-local.mjs

可加 `--stage=1.2`、`--stage=1.2,5.2` 等只跑部分阶段。退出码：`0` 所选阶段全部通过，`1` 断言失败，`2` 构建产物缺失。

每次运行在系统临时目录启动一次性的 Core（已构建 dist）、Admin（已构建 standalone）、Portal 和临时 SQLite，并在进程内提供三个 loopback 夹具：Gitea 形态的代码托管、Coolify 形态的供应商、以及应用源站。Core 用生产驱动经真实 HTTP 访问它们。子进程环境变量为白名单，不继承现有凭据；不访问 Seoul、Morphix dev、真实 GitHub、用户已有容器，不推送、不提交。

通过时只在 `.tmp/application-delivery-evidence/latest.json` 写一份小证据（标识、计数、哈希、路径和证明范围，不含凭据、票据 URL 或密钥值）。运行副本与日志放在系统临时目录，随成功运行删除；系统临时目录不可写时回退到工作树内已被 `.gitignore` 忽略的 `tmp/`，该回退目录若不再被忽略则运行直接失败，避免大量文件进入未跟踪集合。失败时保留本次运行目录并打印其路径用于诊断。

### 三项证据范围

- **1.2 Admin 同步基线**：同一 `appId`、`env`、`target` 上由 Admin 重新同步声明，MCP 发布新 digest 并带确认 SHA；缺少密钥时触发被拒且没有供应商提交。
- **5.2 配置、密钥与路由审批**：非秘密覆盖与新登记密钥经部署注入后改变业务响应；首次部署的路由候选从 `pending` 到 Admin 审批后 `active`，运行来源为 `verified`；随后一次运行时路由变更产生含新路径的候选，再次等待 Admin 审批。
- **5.3 恢复**：按原 `commandId` 找回唯一记录，同 `commandId` 重放返回同一部署；错 SHA 被拒；一次构建失败后最近健康记录保留、当前运行转 `stale`，用新命令修复重发。

### 本地证据没有证明的事

- Gitea 和 Coolify 都是**模拟**夹具：没有真实 git 克隆和真实构建，构建成功或失败由夹具开关决定。
- 业务 HTTP **直接请求夹具的应用源站**，没有经过 Portal 页面代理，因此“原 Portal URL 实际服务新版本”未被证明。
- 丢响应是**丢弃工具返回对象**后按 `commandId` 恢复，不是传输层中断。
- 基线是每次运行生成的合成提交，**不是实施前冻结的真实候选**。
- OAuth Consent、密钥登记表单和两次 Admin 审批都由脚本对一次性合成实例自动完成。这只是本地脚本便利，**不构成用户同意**。脚本没有人工门禁模式。

### 真实环境前置

真实验收需要另行授权的隔离资源，并由人工完成：真实账号的 OAuth 同意、通过 Admin 保护表单提交密钥、Admin 审批域名集成与路由候选。现有真机入口 [verify-application-lifecycle-mcp.mjs](../../../scripts/verify-application-lifecycle-mcp.mjs) 需要受保护的 `MOSAIC_TEST_BASE_URL`、`MOSAIC_TEST_ADMIN_URL`、`MOSAIC_TEST_PASSWORD`、`MOSAIC_TEST_DEPLOY_REPOSITORY_ID`、`MOSAIC_TEST_DEPLOY_TARGET_ID`，以及已有的 `MOSAIC_TEST_DEPLOY_APP_ID` 或显式的 `MOSAIC_TEST_DEPLOY_REGISTER=1`。该入口不覆盖 1.2 的 Admin 同步基线、5.2 的密钥登记与路由变更审批、5.3 的丢响应恢复，这些需要在真实验收中按步骤执行并留证。

本节记录本地预检的证据范围。

## 2026-12-12 Air 真机基线（1.2）

采用冻结镜像 Core/Admin `2b4f650d-onboarding-5ab8bbcea0b4` 和 Portal `2b4f650d`，以独立 SQLite 副本保留已获授权的 GitHub App 安装和仓库绑定。独立分支 `morphix-e2e/mosaic-github-provider-e2e:mosaic-air-delivery-acceptance`、Air Coolify 4.7.3 项目 `szv7rtxmlef6oq6ioujmfyb2`、Mosaic `appId=2` / `envName=default` / `targetId=3` 使用同一供应商应用 `pzcphxakcuhgznsfypsc7cil`。GitHub Deploy Key `172997060` 回读为只读。Air Coolify 的项目级令牌在服务器与 SSH 密钥接口返回 403，本次验收使用有效期 24 小时的团队测试令牌。`read:sensitive` 允许回读精确分支及供应商应用的 `private_key_id`。

| 环节 | 首发 | Admin 同步后 MCP 再发布 |
| --- | --- | --- |
| Mosaic 部署 | `9` | `10` |
| Coolify 构建尝试 | `uzbkdzhwkswttoddss9rwcf3` | `tiirhwtuktczwnq4takjqioi` |
| 预检 GitHub SHA = Coolify 实际构建 SHA = Portal 运行版本 | `fef67d43c3a96212d1ab1fe9514d4774408648f8` | `1435b763d58c73e933c7331f6a624d86b1d469a8` |
| manifest digest | `6346a7619bf78bdad0d868f9b7f04d3abc3ec6481c2871951f1a6d122547511a` | `bf2fd264563089ddae83bebeef8da12c196ba12c7e4aaa2ea372af8f826e172b` |
| 原 Portal `/delivery-business` | HTTP 200，配置值 `20` | HTTP 200，配置值 `15` |
| 原 Portal `/delivery-business/records` | POST 201，GET 200，读回 `a23f3818-fc39-4ce5-9dda-612710f38d92` | POST 201，GET 200，读回 `628ebfa8-31ce-4823-9894-b2c90375b8ff` |

冻结 MCP 工具以 manifest digest 触发。预期 SHA 来自远端预检和提交回读，实际 SHA 独立来自 Coolify 回执。首次部署用隔离 Admin 账号批准集成及路由 `deploy-delivery-business-default`，次发复用原 Portal 路由。Core 经隔离 SSH 隧道访问 Air 私网源站，对 `/.well-known/mosaic-manifest` 只记录运行身份头格式校验通过，健康检查和公开 Portal 页面均未返回该身份头。因 Air 拉取 Docker Hub 超时，验收 Dockerfile 使用 Air 私有回环 registry 中固定 digest 的 Node 22 基础镜像。首个容器因缺少 Coolify 健康检查客户端失败，补齐客户端并以新提交和新命令重试后通过。该次失败属于环境准备记录。

复验顺序为核对独立分支完整 SHA，在 Admin 同步已有应用声明，经 MCP 用新 `commandId` 和新 digest 触发，等 Coolify 应用对应尝试 `finished`，用原 Portal 路径确认运行版本和业务写读。隔离冻结库的备份保留，切换候选前复制该库并执行四项持续交付迁移。候选启动后使用原命令 `8612d082-562b-4d12-8ede-b8503a002422` 找回部署 `10`，原 Portal URL 继续服务 `1435b763d58c73e933c7331f6a624d86b1d469a8`。恢复可把隔离 Portal 的 Core 网络别名切回冻结实例，既有 Air `demo` 和 Morphix dev 不参与本次迁移。

## 2026-12-12 Air 当前候选二次发布与路由审批（5.2）

沿用 `appId=2` / `default` / Target `3`、同一 GitHub 分支、供应商应用 `pzcphxakcuhgznsfypsc7cil` 和原 Portal URL。MCP `deploy_sync_application` 将 digest 更新至 `81a267e5c0fdf9f7efc977d2e94b7cd8362d0e5f53503ff256ff2728eb1cc84e`。MCP 将 `FIXTURE_PAGE_SIZE` 设为环境覆盖值 `7`。通过 Edge 原生 Admin 保护表单完成 `FIXTURE_WRITE_TOKEN` 的一次性登记，表单禁缓存，原生 POST 返回 303，MCP 回读 `completed`。

| 决策点 | 实际验证 |
| --- | --- |
| MCP 发布 | 部署 `11`，`commandId=43f4b9ac-4f92-4c29-be4e-b1488c59bb5e`，Coolify 尝试 `6wazcmscnbnw0a7ixvckpyng`，完整预期、构建、运行 SHA `5a78486fb91f0a0c9ca27ea8a4f0d08aea9d5fcc` 一致 |
| 同路径业务 | `/delivery-business` 返回 200，页面显示新 SHA 及分页 `7`，且无运行身份头；新密钥向 `/delivery-business/records` 写入 201，GET 200 查到同一记录，记录数 `3 → 4` |
| 路由变更 | 部署 `12`，`commandId=2776f692-df10-4fee-87e4-f9ac8055f573`，Coolify 尝试 `ftowo8zcowbmplg2yd4yqoss`，完整 SHA `773033c88da3050d135c7caf37001be88f2fa882`。MCP 显示运行已验证、候选 `pending`；已批准路径仍只有原两条，新增 `/delivery-business/settings` 返回 404 |
| Admin 审批 | `deploy-delivery-business-default` 批准部署 `12` 的新声明。Portal 的路径缓存更新后，新增路径返回 200 并显示部署 `12` 的 SHA。MCP 回读 `active`，候选、批准、运行来源均指向 `12`。原路径复验写入 201、读回 200 |

隔离实例的 OAuth 客户端重复注册触及每小时 20 个的正常门槛。后续保持同一已注册 OAuth 客户端及受保护的授权缓存，按既有 OAuth 协议继续验收。

## 2026-12-12 Air 真命令对账与构建恢复（5.3）

所有尝试仍使用 `appId=2`、`default`、Target `3`、供应商应用 `pzcphxakcuhgznsfypsc7cil` 和 digest `81a267e5c0fdf9f7efc977d2e94b7cd8362d0e5f53503ff256ff2728eb1cc84e`。

| 验收 | 实际结果 |
| --- | --- |
| 预检拒绝 | 错误完整 SHA 返回 `REPO_PREVIEW_STALE`；省略 SHA 返回 `DEPLOYMENT_EXPECTED_COMMIT_REQUIRED`。Coolify 两次读取的尝试列表完全相同 |
| 丢响应 | 客户端经回环 HTTP 桥转发 `commandId=689bf338-5b44-46f3-b6c0-3f0fc986214b` 到 Portal。客户端进程在截止时间结束，未取得响应。另一连接仅凭原 `commandId` 找回部署 `13`，按原参数重放仍返回 `13`。Coolify 只有一次尝试 `ysrhic6y8mmmxtqejiy6zii1`，构建 SHA `58762514ea5fc50132b22e3ec36737936d873454`，最终健康且运行归属已验证 |
| 真实构建失败 | 部署 `14`，`commandId=e522b7d9-aa6f-49f8-9acb-ddac602a89dd`，Coolify 尝试 `hia4zqlhkrsyqb5kpn5uwtal`。完整 SHA `baef569b169bf18a0bddf433e22c1f606d3b2593`。Coolify 确认 Dockerfile 的 Node 导入步骤报 `ERR_MODULE_NOT_FOUND`。MCP 最近尝试是 `failed`，最近健康和当前已验证运行仍是部署 `13`。原 Portal 返回 `13` 的运行 SHA |
| 修复重发 | 恢复模块后用 `commandId=53ec721c-c92b-4586-988d-2df886701398` 创建部署 `15`，Coolify 尝试 `s0w9cagihvss7u3y0kt3erhb` 完成。预期、构建、MCP 运行和 Portal 页面 SHA 一致，为 `ef2b81c917dfc7210fa8ab8de8183b55be56829a`。原 URL 写入 201、读回 200，记录数 `5 → 6`，分页仍为 `7`。已审批的新增路径返回 200 |

原 Air `demo` 在修复发布后经 Air 本机代理访问为 HTTP 200。原 onboarding group 9 的测试证据独立追踪。持续交付任务全部验收后，OpenSpec 仍按 onboarding delta 在前、持续交付 delta 在后的顺序同步和归档。

## Morphix dev 候选部署

使用工作树 `2b4f650d` 和已验收本地改动的冻结源码包，发布 `linux/amd64` 候选 `2b4f650d-delivery-b26dabf332e2`。Core 镜像 ID 为 `sha256:dfd3a4cf203c5cb88fd8a2bf7d308f3c9adc617c6a3f33e681ef2ddca778ff6e`，Admin 为 `sha256:a9bee0308f8b827d1f7d8e40eeb2fc105e83a2083b57ed9415b77e66dda02eb8`。增量导入后两张镜像 ID 均与本机一致。Portal、Default Site 与 PostgreSQL 复用现有实例。

切换前备份位于首尔 dev 主机的 `<internal evidence path>`。平台库和内容库备份通过 `pg_restore -l`，配置、数据库备份及 OAuth JWKS 校验和一致。隔离 PostgreSQL 恢复平台库备份，四项持续交付迁移依次执行、回滚、重跑通过。实际 dev 启动后独立回读四项迁移均已应用。回切使用该备份中的 Compose 镜像覆盖文件，将 Core 和 Admin 恢复至 `2b4f650d-onboarding-5ab8bbcea0b4`，保留数据卷与新增 schema。

Compose 五个服务全部健康。公网首页、Admin 登录、既有 `/tests/mosaic-github-provider-e2e` 均返回 200。现有 OAuth 授权实测可见四个持续交付 MCP 入口，读取 app `2` / `default` / Target `1` 得到 `portalRoutes.state=active`。该应用的历史部署没有保存 `expectedCommitSha`，当前版本证据回读为 `unknown`。博客 `/blog` 和测试详情路径 `/blog/knowledge-managed-runtime` 在本次检查均为 404，待独立站点验收。
