# 组 9 真实验收记录

## 2026-12-11 至 2026-12-12

候选基线为 `2b4f650d`。本轮真实验收在候选上发现并修复了五处问题，所以证据分布在修复前后的候选上：GitHub App 创建、安装和回调重放取自修复前；手动部署与 SHA 回读取自驱动修复之后；撤权和权限不足取自引入 `INSTALLATION_SUSPENDED` 之后的候选。其后按独立复审意见修改的撤权记录逻辑（并发探测、operator 探测、写入失败）只有回归测试覆盖，尚未在真实环境复验。表中的真实验收记录均来自本轮实际环境。

环境如下。GitHub 组织为 `morphix-e2e`，使用私有 App `mosaic-group9-793c9d`（App `6167827`，安装 `191671629`，API 版本 `2022-11-28`）。Mosaic 运行在本机临时目录的保留实例上，数据库和密钥文件权限为 0600，GitHub 浏览器回调走隔离的开发回环入口。Coolify 4.7.10 是首尔的正式面板，本轮只使用其中一个独立空项目 `mt6usu2ax7xdt5pt5aumdqls`，环境为 `default`。Gitea 1.22.6 是自托管的一次性实例，使用 TLS 和精确到单个地址的私网许可。

| 项目 | 已实证 | 仍待验收 |
| --- | --- | --- |
| 9.1 GitHub.com | App 创建、Manifest 兑换和安装完成，创建与安装回调各重放一次并恢复同一结果。安装页默认授予全部仓库，手动收紧后，MCP 与安装令牌都只看到 `morphix-e2e/mosaic-github-provider-e2e`，该仓完成绑定。组织允许 Deploy Key 后，只读 Deploy Key 登记为 `registered`，GitHub 侧回读为只读。手动部署 `7` 的状态为 `healthy`，源修订 `fccd81de18ab65fa2bad13c217827e85c736ebbb` 与 GitHub 分支头一致，取自驱动修复之后的候选。撤权与权限不足取自引入 `INSTALLATION_SUSPENDED` 之后的候选，挂起由仓库发现路径首次观测到；连接探测路径的同一行为只有回归测试覆盖，未在真实环境触发。修复后，挂起安装使发现返回 `INSTALLATION_SUSPENDED` 和 `GITHUB_APP_REVOKED`，连接记为 `REVOKED`，仓库从列表消失，预览和部署被拒绝，Admin 恢复返回 `GITHUB_APP_INSTALLATION_SCOPE_MISMATCH`。解除挂起但移除 Administration 权限后，Admin 恢复返回 `GITHUB_APP_PERMISSIONS_INSUFFICIENT`，连接保持 `REVOKED`。权限恢复并在安装页批准后，同一恢复路径把连接恢复为 `READY`。 | 独立复审通过后，在最终候选上完整复跑一遍再勾选。夹具按用户决定保留。 |
| 9.2 Gitea 1.22.6 | 自托管实例通过保护表单登记只读 token，连接到 `READY`。分别发现并绑定个人与组织的私有仓，组织仓分页为 50 + 1。绑定回执可恢复，绑定阶段未写 Deploy Key。撤销后供应商返回 401，MCP 返回 `AUTHENTICATION_FAILED`，Core 继续服务且列表隐藏撤权仓库。 | 针对目标登记并回读只读 Deploy Key，以及手动部署。 |
| 9.3 GitLab | 核实 GitLab CE 18.5.0 有 ARM64 官方镜像。镜像主层长时间无法完成下载，本次终止了拉取。 | 实例启动与实际认证、三级 namespace、指定 SHA 读取和部署。 |
| 9.4 Coolify 4.7.10 | 受保护登记得到不透明凭据回执，真实握手通过。finalize 生成停用 Target，enable 在 probe 之前被拒绝，同一 Target 经 probe 后启用为 `READY`，MCP 入口拒绝收养已有 Admin Target。GitHub 路径完成了实际 SHA、健康和状态回读。停用 Target 后新部署返回 `TARGET_DISABLED`，挂起安装后部署被拒绝。 | Gitea 与 GitLab 路径的部署回读。首尔上的测试资源按用户决定保留备查。 |
| 9.5 OAuth、权限与审计 | 官方 MCP 客户端跑通空实例流程。普通 deploy write 用户有 operator 资格时可绑定已授权 namespace，非 operator、错误 namespace 或角色收回后均被拒绝。bootstrap-only 无部署权限。真实 HTTP MCP 返回 429 对应业务状态与 `retryAfter`，审计可按 `requestId` 回读，返回与审计中均未发现本轮凭据值。 | Target 和 operator 修改边界在真实环境的全量复核。 |

可关联的 requestId 包括 `adb592fa-739e-4774-9a7e-89e4a5f17be8`（`INSTALLATION_SUSPENDED` 首次观测）、`3f1945dc-18fa-4600-8f28-7de6bde8d07d`（`TARGET_DISABLED`），以及 `5bc6873c-ab27-4292-beb9-fb72d6e35335`、`5aeeae67-64b7-42af-832b-9d877c1b0010`、`3fa05246-2615-4a3e-896f-5dcfb6bb658a` 和 `0fa89916-f23e-4c81-ad55-0da34e0f5095`（挂起后的拒绝）。Gitea 夹具使用的写入和只读 token 都已撤销，专用容器、网络和数据卷已移除。

## 真实环境发现并修复的问题

- **Gitea 1.22 的仓库响应省略 `owner.type`。** 私有个人仓因此被当作组织仓过滤掉，发现结果为空。
- **舍弃供应商的 401 响应后 Core 退出。** 已缓冲的响应数据仍写入了关闭的流，真实 token 撤销会让进程崩溃。
- **网络传输缺少 GitHub API 要求的 `User-Agent`。** Manifest 兑换被 GitHub 以 403 拒绝，flow 落为未确认。
- **Coolify 驱动按名称查找应用时下载整个团队的应用列表。** 首尔面板有 14 个应用，响应约 833 KB，经当前链路约需 28 秒，超过传输层 GET 的 15 秒上限。读取失败被部署编排吞掉，部署落为 `unknown`，供应商侧没有创建应用。现改为读取目标项目与环境的详情。该端点在 4.7.3 和 4.7.10 上的形状依据是两个版本 `ProjectController::environment_details` 的源码，都把每个资源关系序列化为数组；真实回读只发生在 4.7.10。
- **手动模式下 GitHub 安装被挂起不会记为 REVOKED。** 未启用 webhook 时，挂起只能从失败的远端调用观察到，而 GitHub 对此返回 403，原先被归为普通权限错误，连接仍显示 `READY`，Admin 恢复也不会重新核验安装。现在供应商层把它识别为 `INSTALLATION_SUSPENDED`，获取凭据时得到的明确供应商结论也不再被压平成 `AUTHENTICATION_FAILED`，连接层据此记录为 `GITHUB_APP_REVOKED`。

验收脚本同步修复了 Admin OAuth 跳转中的交互 Cookie 传递，以及目录布尔能力字段的秘密扫描误判。

## 夹具约束

- **GitHub 组织默认关闭 Deploy Key。** `morphix-e2e` 的 Organization settings → Deploy keys 为 Disabled 时，`deploy_grant_repository_target` 对外只返回 `REMOTE_REJECTED`，上游是 422「Deploy keys are disabled for this repository」。2026-12-09 的验收在收尾时把该策略恢复为 Disabled。验收前须由组织所有者打开，结束后按需恢复。
- **首尔 Coolify 是正式面板。** 它管理现网站点和香港生产应用，不是可随意写入的开发夹具。写入前需评估影响面并取得确认。
- **GitHub 安装页默认授予全部仓库。** 需要手选 Only select repositories。组织拥有的 App 修改权限后，还要在安装页批准新权限才会生效。

## 2026-12-13 Admin 手动 GitHub App 复验

Morphix dev 的 `morphix-ai` 流程停在 `WAITING_EXTERNAL_AUTHORIZATION`，无 App ID 和安装 ID，创建票据尚未到期。该流程保留的 Core 公网 API 地址为 `https://admin.dev.example.test/api`。空参数探测在 Admin 域名返回 401，在 Portal 域名 `https://portal.dev.example.test/api/system/deploy/repositories/github/callback` 返回 Core 参数校验 400。另一个已有 `morphicai-org` 流程为 `READY`，已验证 GitHub 组织与安装身份。

本地候选已实现可信地址自动生成、重新打开待创建流程、取消、待安装入口、安装 ID 复核、已安装详情、停用与恢复。错误历史地址在重新打开时返回 `GITHUB_APP_CALLBACK_ADDRESS_CHANGED`，通过取消和重新发起使用当前地址。Core 针对 GitHub App 与 flow 的独立复验 41 项通过，Admin BFF 6 项和 Admin 类型检查通过。最终候选发布后仍需用真实 GitHub 验收回跳、安装续接和连接管理界面。

营销页使用 Node.js 22 和标准 HTTP 模块，已推送至 `the private marketing repository` 的 `main`，初始提交 `1e671f01f8ce170167238b04ca7e393b4594cf3c`。部署声明与 v2 应用声明通过解析，Node 测试 2 项通过。Docker 中 `/morphix-marketing`、图标、样式和 `/healthz` 返回 200，未授权访问发现端点返回 403。Edge 验证 1440 与 390 像素宽度。

首尔 Coolify 对初始提交的 `localhost` 健康检查失败。Node 双栈监听修复 `6fd4ed7c2245c87e794a7846be283eaf842c0ca4` 通过同探针复验，实际 Coolify 部署 `zkrgfvuijneiimmblwtgffvz` 为 `finished`，运行容器健康。Core 将新源站解析到阿里云公网地址并超时。经用户授权，为 dev Core 的 Compose 增加新营销域名到既有私网代理 `<internal address>` 的精确映射，并重建 Core。回滚备份位于首尔主机 `<internal evidence path>`，含 SHA-256 清单。Core 回读健康路径、v2 声明及页面均为 200，部署尝试 `10` 的运行身份已验证。随后确认 `/morphix-marketing/*` 已审批，实际运行与审批均指向尝试 `10`，公网 `/morphix-marketing` 返回 200。原首页、`/mosaic-base` 和 `/blog` 复查返回 200。

## 遗留

GitLab 实例和供应商验收按用户决定暂缓。GitHub 的最终候选复验与 Morphix dev 发布继续推进。

以下资源按用户 2026-12-12 的决定全部保留，不在本轮清理。

- GitHub 组织内本轮留下三个 App。`mosaic-group9-793c9d` 是在用夹具，私钥保存在保留的验收实例中；`mosaic-group9-9c6867` 对应的一次性实例已丢弃；`mosaic-group9-ba58db` 是兑换失败遗留的 App，需在组织 App 列表中确认。测试仓上保留一把只读 Deploy Key。
- 组织的 Deploy Key 策略按用户决定保持启用。
- 首尔面板上保留已停止的应用 `dh7ftkgrbqhrhbglxsxn3frs`、环境 `default`、私钥 `mosaic-repo-60bf3108-7bf7-418e-8b41-7ac5ce3f7b1e` 和专用项目。

组 9 共五项均保留待完成。真实记录仅覆盖表中的用例。

## Morphix dev 复验

候选 `2b4f650d-onboarding-3441ad9de7c5` 更新了 Morphix dev 的 Core 和 Admin。升级前校验了两库备份和 JWKS，三项迁移完成，五个服务健康。公网 MCP 公布 `platform:deploy:bootstrap`，匿名请求返回 401。

真实 Edge OAuth 授权后，创建私有 GitHub App `mosaic-morphix-dev-d2edd8`（App `6177031`，安装 `191885878`）。创建回调经本机临时转发到 dev，安装回调直达 dev，两者均完成重放。安装首次可见 4 个仓库，调整为 Only select repositories 后只见指定私有仓。绑定成功并恢复命令回执，预览 SHA 为 `fccd81de18ab65fa2bad13c217827e85c736ebbb`，与远端分支头一致。

Coolify 受保护登记表单的 GET 成功。Edge 原生提交在 `no-referrer` 下发出 `Origin: null`，Admin 在向 Core 转发前拒绝请求。此前脚本手动设置 Origin，因此没有覆盖原生浏览器行为。修复后，Edge 在本机经实际 Admin BFF 完成原生提交，并验证 Referer 仅含来源域。独立复审结论为 `READY WITH NOTES`。

候选 `2b4f650d-onboarding-5ab8bbcea0b4` 在二次备份校验后更新了 dev Core 和 Admin。两个服务均健康。用户在真实 Edge 提交同一 Target 流程的新登记表单，Core 持久化一条凭据回执。随后 MCP `verify` 与首尔专用验收项目握手成功，流程进入 `IDENTITY_VERIFIED`。Target `1` 完成 finalize，未探测时的 enable 被拒绝，probe 后才启用并进入 `READY`。

GitHub 侧新 Deploy Key 已登记，回读确认为只读。Morphix dev 的应用已注册，部署 `1` 返回 `unknown`，未分配供应商应用 ID 或部署回执。只读回查确认，相同 manifest 名称、环境、项目和服务器生成与上一轮相同的 Coolify 应用名。该应用仍保留上一轮的私钥和已停止状态，Coolify 中没有本轮新 grant 的私钥记录。驱动对现有应用校验精确的受管密钥，回读发现该应用属于旧 grant，验收停在供应商应用绑定。保留原有夹具，实际部署和 SHA 健康回读待使用独立的供应商应用标识后复验。

复验分支 `morphix-dev-acceptance`（`3b1b88b2f3de4b269b7333b4d50a88eda7eb858a`）采用独立应用名 `mosaic-github-provider-e2e-dev` 和独立域名。MCP 注册应用 `2`，沿用 Target `1` 与供应商回读为只读的 Deploy Key。首尔 Coolify 创建了同名新应用，分支、仓库和密钥关联均由受权读权限回读。Morphix dev 当前 Target 凭据的权限是 `deploy`、`read`、`write`。从实际 Core 容器以该凭据复核，应用详情的 `private_key_id` 被 Coolify 4.7.10 隐藏，驱动因此返回 `MANAGED_REPO_SUPPLIER_BINDING_MISMATCH`。部署 `2` 和 `3` 均为 `unknown`，均无供应商部署回执；本轮新应用与旧应用都处于停止状态。下一步需为此次验收使用限定在专用项目且具有 `read:sensitive` 的凭据。OAuth 客户端在失败后的复跑中复用了受保护的会话缓存。

管理员给现有 token 增加 `read:sensitive` 后，从 Morphix dev Core 以登记凭据读到新应用的精确密钥绑定。管理员保存的 token 仍是 team scope，本次调用限于专用验收项目。复用既有 Target `1`、只读 Deploy Key 和应用 `2` 后，部署 `4` 经 `queued`、`building` 到达 `healthy`。Coolify 部署回执 `dlohdazya7ueuslubyinkzyy` 回读为 `finished`，实际 SHA `3b1b88b2f3de4b269b7333b4d50a88eda7eb858a` 与 GitHub 验收分支头完全一致，仓库授予状态为 `verified`。MCP 停止命令已被供应商接受，随后 Coolify 回读确认新旧验收应用均已停止。

### Portal 测试路由

部署 `5` 使用验收分支提交 `aaa7d78469f5f8c0999f9549f43b6e91bfd7cf6c`，Coolify 和 Mosaic 均回读为健康。这次构建通过应用声明 v2 声明精确页面路由 `/tests/mosaic-github-provider-e2e`。Morphix dev Core 的 Compose override 为测试源站配置首尔私网解析，备份目录为 `backups/pre-fixture-origin-20261212T054737Z`。Core 从私网读取并校验部署身份，公网源站读取同一声明返回 403，响应中没有部署身份头。管理员批准声明后，服务目录回读显示精确路由已启用。匿名 HTTPS 请求访问该 Portal 路由返回 200 和 `Mosaic GitHub Provider E2E` 页面，首页也返回 200 并继续显示原本站点内容。测试应用保留运行，供该路由访问。

## Air 最终候选 Target 停用复验

在 Air 当前候选使用隔离应用 `2`、环境 `default` 和 Target `3`。通过 Admin 停用 Target，再用相同应用、分支已确认的完整 SHA 和新命令 `9a7e48a4-a382-4365-ae1b-5437cf949439` 调用真实 MCP。结果为 `TARGET_DISABLED`，停用前后 Coolify 供应商应用的尝试列表相同。通过 Admin 恢复 Target，MCP 回读 `active`。本次仅覆盖 Target 停用边界，组 9 的其余验收继续跟踪。

## 独立复审

2026-12-12 第一至第四轮 Codex 独立复审均为 `BLOCKED`。第一轮复现 GitHub namespace 探测覆盖撤权、Coolify 在应用列表缺失时发起创建，以及普通探测失败、Gitea PATCH 回读和固定 User-Agent 等问题。第二至第四轮继续复核并发探测、Admin 恢复、凭据轮换、operator 可见性、Coolify 应用标识和凭据归属。主会话在第四轮前运行 23 个 Core 相关套件，253 项通过。

第五轮复审为 `READY WITH NOTES`，确认普通 GitHub enable 保留 flow revision，只有完成供应商复核的恢复才递增 revision；管理员新建和轮换的 token 归属当前仓库连接。审阅者独立运行 4 个套件、66 项测试，均通过。Core 类型检查、OpenSpec strict 和 diff 检查通过。并发回归使用 SQLite，PostgreSQL 的 `FOR UPDATE` 语句与锁顺序经核对。历史共享凭据保留原归属。

## 2026-12-14 Gitea 只读拉取与构建复验

- 本机真实 Gitea 1.22.6，独立临时账号 `mosaic-key-acceptance-85f1b14f` 和私有仓 `private-build-fixture`（仓库 ID `17`）。使用项目的 Gitea provider 登记并回读 Deploy Key `20`，确认 `read_only=true`。使用该 Key 经 SSH 拉取 `main`，本地 Docker 基于拉取内容构建并运行一次性容器，实际读回完整 SHA `f2a5d38bb705842533100931468e9fc184dd2255` 与仓库和克隆结果一致。向临时分支写入被拒绝。撤销后供应商列表不再返回该 Key，原 Key 的 SSH 拉取被拒绝。该账号、私有仓、临时 token 和构建镜像已清理。
- 本次构建在本机 Docker 执行。Gitea 连接经 Mosaic MCP、Coolify 和 Portal 的真实手动部署回读仍待验收，9.2 和 9.4 保持未完成。现有本地 Coolify 容器无法启动，因为原临时 Compose 的 `.env` 文件挂载已失效。


## 2026-12-14 最终候选 GitHub 与 Admin 复验

- 候选 `2b4f650d-final-f354ca5a7473`。通过实际 GitHub App Manifest 页面和安装回调创建 App `6207157`、安装 `192692874`，MCP flow `b856baae-f54b-409d-8e7a-ff9caf09ed9d` 到达 READY（revision 6）。安装最初选择全部仓库。用户收窄为指定测试仓后，实际发现结果只有 `Morphicai/mosaic-dev-management-acceptance-20261214`（远端 ID `1495617326`，namespace `210121288`）。绑定与重放命令 `6f0bbc44-615e-4a7d-b056-b5541185192d` 返回同一仓库绑定。
- MCP 注册应用 `8/default/1`，登记只读 Deploy Key `173151988`，提交部署 `19`（命令 `1a9afd0f-b123-426f-93f3-47da0f66df1c`）。Coolify 应用 `at3iprnnr5hh202fnybi7gnz`、回执 `lijmolwgy7v0cfjdacqzbmsr` 构建完成。GitHub、Coolify 和 Mosaic 已核实运行 SHA 同为 `18d08f688d12d18538bacd92ea9d7c9c6af84094`，源站健康。测试应用的 Portal 投影保持待审批。
- 用独立 Chromium 打开 Admin 中的 GitHub App 详情，核对 App ID、安装 ID、唯一关联仓库和 GitHub 安装管理链接。浏览器实际点击停用和恢复，两个写入仅发往本轮隔离连接 `f1fa9f94-b8aa-4b65-a9e8-ac4d8f1cd88b`，均返回 200 且随后的读取与操作一致。10.3 完成。
- 用户在 GitHub 暂停安装后，真实 MCP probe 返回 `GITHUB_APP_REVOKED`，状态为 `REVOKED`，新部署返回同一错误，部署列表没有新增记录，原健康部署 19 保留。用户恢复后，MCP enable 及重放确认 READY 与 `IDENTITY_VERIFIED`（命令 `ac7e0a54-7c68-430c-b9ae-e9952c4b99d2`），可见仓库仍只有指定测试仓。
- 最终候选未单独重复 GitHub 的回调重放与 Administration 权限降级。两项有先前候选的真实证据。9.1 保持未完成。

- 已撤销最终候选的试验 Deploy Key，解绑试验仓，删除测试应用和 Target，归档试验连接。Coolify 试验应用已回读 404。用户确认已卸载安装 192692874、删除测试 App 6207157 与测试仓 1495617326。GitHub API 回读测试仓和 App 均返回 HTTP 404，正式仓 1494560130 仍可读。

## 归档前的规范预演

- 在独立副本按 onboarding → delivery → repository management 顺序合并并归档，114 个主规范通过严格校验。仓库管理增量保留了上游的 bind 权限和禁止能力场景。压缩两条过长的主要求时，把迁移和 namespace 的细节保留在对应场景。
- 尚待完整验收的 checklist 为 9.1（本候选的回调重放与 Administration 降级）、9.2（Gitea 接入到 Coolify 的完整发布）、9.3（已决定暂缓的真实 GitLab）、9.4（在隔离 Coolify 实例复验 Target 与 Gitea/GitLab 运行回读）、9.5（当前候选真实 operator/Target 权限负例与审计回读）。

- 用户确认将未完成的供应商验收单列并归档已发布变更。原 9.1–9.5 的复选框保持未完成，具体完成条件见 [仓库 Provider 真机验收补齐](remaining-acceptance.md)。


## 后续验收：本地 Gitea 经真实 Coolify 与 Portal

- 运行环境为一次性的本地 Mosaic Core、Admin、Portal 和 SQLite，以及独立 Docker 28.5.2 引擎内的 Gitea 1.22.6 与 Coolify 4.7.3。仅本地测试 Core 信任一次性 TLS CA，并允许测试用的回环端口。真实 Gitea API 走 HTTPS，Coolify 构建机从隔离 Docker 网络经 SSH 拉取。此前 dev、Air 和本地长期运行的栈均未作为构建或写入目标。
- 使用官方 OAuth/MCP 客户端和真实 Admin 保护表单登记两个测试令牌。匿名打开凭据登记页返回 401，登录后提交返回 303。Coolify Target `1` finalize 后为停用状态，先 enable 被 `SETUP_STATE_CONFLICT` 拒绝，成功 probe 后启用至 READY。Gitea 私有仓 `mosaic-e2e/gitea-delivery` 通过 user namespace 发现和绑定，重放得到同一绑定回执 `88c74419-8ea0-45c7-82b5-4e5b6864f9f7`。绑定时 Gitea 没有 Deploy Key，显式仓库授权之后回读 Key `3` 为只读。
- 初始部署确实完成 SSH 克隆和镜像构建，但 OrbStack 内的嵌套引擎处在 threaded cgroup 模式，无法启动带 Coolify 默认 CPU shares 1024 的容器。最小容器用 1024 可复现、用 0 可启动。数据库默认值不足以覆盖 Coolify 创建应用时显式填入的值。随后仅通过 Coolify API 将对应测试应用 `rhhso4au14dmgryumyeylgfd` 改为 CPU shares 0，并用同一 Mosaic 应用与授权重新提交。
- 健康部署 `2` 的 Mosaic 命令为 `30b39958-fb7d-4b5a-b141-dfdf0833a5ca`，Coolify 构建回执 `zgmsrdporst2icjpregd6bva` 为 finished，Gitea 分支、供应商回执和 Mosaic 已验证运行版本的完整 SHA 均为 `499f5162a7630ac4d44272cf0b032033178ea2d8`。源站返回同一提交内的版本标记；应用响应未单独上报 SHA，运行归属由供应商 SHA 和 Mosaic 运行身份验证共同确认。
- Portal 路由 `/gitea-acceptance/*` 在显式审批前返回 404，审批后返回 200，并读到相同版本标记。经 MCP 撤销授权及重放后，Gitea 回读无 Deploy Key；再次部署返回 `MANAGED_REPOSITORY_GRANT_REQUIRED`，尝试数未增加，已批准路由仍返回 200。验收结束后已移除独立 Docker 引擎及数据卷，关闭代理，删除本地临时目录和测试凭据。
- 9.2 的 Gitea 端到端后续验收已完成。9.4 的隔离 Coolify Target 和 Gitea 部署子项已完成。其余验收继续按独立任务跟踪。参见[脱敏机器回执](gitea-coolify-local-evidence.json)和[剩余验收清单](remaining-acceptance.md)。
