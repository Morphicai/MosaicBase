# Mosaic 应用部署使用说明

应用部署支持 **四类来源、两个注册入口、一套发布流程**。首次注册时选代码或镜像；之后从同一个应用选择环境和目标发布，不需要重新登记来源。当前实际的部署供应商是 Coolify，运行方式有两种：从 Git 拉取代码后构建，或直接拉取预构建镜像。

![从仓库、Git 地址或镜像注册并部署应用](../diagram/application-deployment-flow/application-deployment-flow.light.svg)

## 选哪种来源

| 手上有什么 | 从哪里开始 | Coolify 怎么获取 |
| --- | --- | --- |
| **Mosaic 托管的 Git 仓库**，来自 GitHub、Gitea 或 GitLab | 在「交付 → 仓库」连接代码平台并绑定仓库；在「应用部署」直接选仓库和分支 | 由 Mosaic 按「仓库 × 部署目标」管理只读 Deploy Key，Coolify 通过 SSH 拉取并构建 |
| **公开 Git 仓库**，如公开的 GitHub、GitLab 或 Gitea 仓库 | 在「发布来源」登记公开 Git 地址，再在「应用部署」选已登记来源 | 通过 HTTP/HTTPS 无凭据拉取并构建 |
| **私有 Git 仓库**，托管在支持只读 Deploy Key 的 Git 平台 | 在「发布来源」登记 SSH 地址，签发 Deploy Key，将公钥添加到代码平台，再注册应用 | 通过 SSH 用对应私钥拉取并构建 |
| **已构建的容器镜像**，如 Docker Hub 或 GHCR 镜像 | 在「发布来源」登记镜像地址，再在部署声明中指定镜像标签 | 直接拉镜像；私有镜像须由目标具备拉取权限，当前登记表单不配置镜像仓库账号 |

Gitea 和 GitLab 的连接通过 Access Token 授权，并受管理员配置的组织或群组范围限制。GitHub 使用专用 App Manifest 流程：超级管理员在「仓库」创建 App，Core 将私钥、OAuth client secret 和可选 webhook secret 写入 secrets-management，再把 App 安装到指定组织。只有安装完成后才出现连接和仓库选择器；App 权限为 Contents: read、Metadata: read、Administration: write，后者用于注册只读 Deploy Key。内置 `forge` 仍是可选的 Gitea 服务，已有 Forge API 和脚本可以继续使用；镜像在「发布来源」管理。

创建和安装是 GitHub 到浏览器的重定向，非生产环境可使用 loopback 地址完成，不需要 GitHub 主动访问 Core。只有启用 webhook 时，Core 才必须有 GitHub 可访问的公网 API 地址；关闭「启用公网 webhook」时，Manifest 不配置 webhook，私网或本地实例仍可发现仓库、读取分支和声明、注册应用并手动发布。GitHub App 凭据和 installation token 不会传给 Coolify，供应商只收到 Mosaic 下发的 Deploy Key 私钥。

## 从托管仓库注册

1. 进入「交付 → 仓库」。GitHub 选择「创建 GitHub App」，填写组织、Core API 地址和操作员，创建后按页面引导安装；Gitea 或 GitLab 则填写平台地址、Access Token 和授权组织或群组。绑定一个已有仓库，或创建私有空仓库后用 Git 推送代码。
2. 在待发布分支的根目录提交 `mosaic.app.yaml`。托管仓库使用 `source: { type: git-deploykey }`；省略 `url` 和 `branch` 时，Mosaic 使用绑定仓库的 SSH 地址和表单选中的分支。显式填写则应一致。
3. 到「交付 → 应用部署 → 注册应用」，选「从仓库注册」，或在仓库详情点「注册应用」预选当前仓库。空仓库推送初始提交后，先刷新仓库信息。选好分支后点「读取部署声明」，核对连接名、仓库路径、环境和域名；可展开查看原始声明和提交 SHA。若分支已推进，重新读取声明；若仓库或分支失效，请从刷新后的选项重新选择。
4. 同一仓库最多有一条由 Mosaic 管理的发布来源，多个应用可以复用，各自的注册分支保留在应用声明中。有权限的用户能在应用页看到仓库路径和注册分支。绑定仓库只建立仓库管理记录；没有部署目标也可以完成应用注册。

下面是一份单服务声明。把域名改为指向部署目标入口的实际域名，并使端口和健康检查路径与应用一致。

```yaml
name: sample-app
domains:
  default: app.example.com
services:
  - key: web
    source: { type: git-deploykey }
    build: { pack: dockerfile }
    port: 3000
    healthCheck: /healthz
```

## 从 Git 地址或镜像注册

1. 打开「交付 → 发布来源 → 添加发布来源」。公开 Git 填 HTTP/HTTPS 克隆地址；私有 Git 填 SSH 克隆地址，点「签发 Deploy Key」，将公钥添加为仓库的只读部署密钥，再勾选已安装并保存；镜像填写镜像地址。
2. 回到「应用部署 → 注册应用 → 使用 Git 地址或镜像」，选择已登记的来源，上传或粘贴 `mosaic.app.yaml`，点「确认注册」。需要其它来源时，可直接点选择器旁的「添加发布来源」。公开仓使用 `source: { type: git, branch: main }`，手动私有仓用 `source: { type: git-deploykey, branch: main }`，Git URL 可由已登记来源提供。
3. 使用镜像时改为 `source: { type: image, image: docker.io/library/nginx:alpine }`，使用登记时选择的同一个镜像仓库，标签可以不同。声明仍须包含 `build` 字段以通过当前校验；目标按镜像部署，不会因此尝试从 Git 构建。以 Nginx 镜像为例，端口和健康检查分别用 `80` 和 `/`。

## 发布与查看结果

1. 在「部署目标 → 连接部署目标」登记可用的 Coolify 实例：填写 API 地址、令牌、项目 UUID 和服务器 UUID，确认连接正常。**环境**决定使用该应用哪套域名和配置；**目标**决定由哪套 Coolify、在哪个项目和服务器上运行。它们可以独立准备。
2. 注册成功后进入应用详情。按环境填写所需密钥或环境覆盖，主动点该环境的「部署」；没有可用目标时可从详情进入目标配置。选择目标，核对来源、分支或镜像、域名和配置。托管私有仓缺授权时，有权限的操作员点「授予只读访问」；显示「已登记，可以发布」后就可以点「触发部署」。构建成功并收到提交 SHA 后，授权才显示「构建已验证」。
3. 看「最新发布」「最近一次验证健康」和「发布历史」。健康时核对运行地址以及供应商回报的实际提交；失败时查看失败摘要和供应商详情，确认上次健康版本是否仍可用。更换目标不会搬迁原目标的资源或数据。

从「部署目标 → 部署过的应用和环境」点应用，会打开该应用在这个环境和目标上的发布历史；从应用列表进历史也会保留已选环境和目标。当前范围在筛选上方可见，刷新或复制链接会保留范围；选择「全部目标」可扩大范围。应用列表的「最新发布」显示范围内最近一次尝试；「待处理」逐环境汇总失败和未确认的发布。

部署用的是 Mosaic 保存的声明快照。推送代码不会触发自动发布，也不会更新已保存的声明。需要修改部署配置时用「重同步 Manifest」；托管应用更新声明时保留注册分支。预检显示的是读取声明时的提交，实际发布仍按分支拉取，两者的 SHA 可能不同。后台按钮和[交付 API](DEPLOY_DELIVERY.md#set-up-the-delivery-workspace)都可以发起同一流程。

注册需要部署管理写权限；托管仓库还需要仓库连接的操作权限。触发发布需要该应用和环境的部署权限（`deploy:{env}:{app}`）。只有发布权限的操作员可以用已有授权发布，缺授权时请仓库操作员处理。

运行地址是由供应商提供的服务地址。已部署环境新增域名时，在应用详情的「部署域名审批」核对该环境的声明、已批和待审域名。要承接 Gateway API 或嵌入管理后台，请另外在「服务管理」核对和批准运行时声明；要显示在 Portal，可再配置 Page Zone 或导航。参见[部署声明与接入审批](DEPLOY_MANIFEST.md#deployment-and-application-approval)。

## 通过 MCP 部署和控制既有实例

统一 `/mcp` 在 OAuth Authorization Code + PKCE 下提供 14 个 `deploy_*` 工具。完整流程需要 `platform:deploy:read` 和 `platform:deploy:write` 两个 scope；预览、注册和仓库×目标授权还需要当前部署写权限与仓库 operator/namespace 范围，部署及运行控制需要当前 `deploy:{env}:{app}`。开始前仍须按上文准备可用连接、已绑定仓库、active 且探活成功的 Target、声明所需秘密和仓库×目标授权。字段、错误和恢复示例见 [SDK 的 MCP 部署章节](SDK.md#mcp--oauth-let-an-agent-manage-content-and-applications)。

部署提交使用小写 UUID `commandId` 和预览/当前声明的 `manifestDigest`。工具在供应商提交后返回，不等待构建完成；中断后按同一 `commandId` 查询，不得盲目再发。`deploy_start_application`、`deploy_stop_application`、`deploy_restart_application` 必须精确给出 `appId + envName + targetId`，只作用于该组合已有供应商实例，并拒绝活跃发布、停用或失联 Target。启动/重启不会变成 redeploy，停止也不会删除路由、授权、服务目录或数据。

运行操作返回 `accepted` 只表示供应商已接受，不等于已经 healthy 或 stopped；随后的一次有界刷新失败时保留 stale/unknown 语义。停止不是构建失败，历史 `attemptPhase` 不因运行状态改变；未确认响应不得自动重放。上述操作不新增 Deployment、不审批集成，也不授予运行时服务权限。

后续统一验收可从 `node scripts/verify-application-lifecycle-mcp.mjs` 入口执行，但本地实现、fake driver 和生产构建不构成真实 GitHub/Coolify 证据。真实验收使用唯一命名的隔离应用、环境和新域名，宣传页不得替换首页；dev 博客内容管理与匿名公开浏览另行验收。首版没有删除工具，fixture 停止、残留与线下清理必须单独记录。

## 本地体验

本次独立预览：[应用部署](http://127.0.0.1:18092/deployments) · [仓库](http://127.0.0.1:18092/repositories) · [发布来源](http://127.0.0.1:18092/deploy-sources) · [部署目标](http://127.0.0.1:18092/deploy-targets)。用现有本地体验账号登录。

- 看结果：打开 [sample-blog](http://127.0.0.1:18092/deployments?app=1)，查看 `default` 环境的健康记录和构建 SHA。
- 走仓库流程：选 `mosaic-fixtures/sample-notes` 的 `preview` 分支，读取声明后注册 `sample-notes-preview`，打开「部署」，选择 `default` 和 `local-coolify-simulator`，授权后发布。
- 走镜像流程：从「使用 Git 地址或镜像」选择 `sample-container-image`，导入自己的镜像部署声明。

这里用的是本地模拟供应商，适合验证操作、权限和状态记录，不会真实拉仓构建。真实 Gitea 与 GitLab.com 此前均有经 Coolify 的发布实测；当前直接选仓库的版本已用真实 GitLab.com 验证注册，真实供应商的构建发布仍待复验。见[历史供应商记录](../openspec/changes/archive/2026-11-21-managed-repository-provider/verification.md)和[当前验收记录](../openspec/changes/register-deployment-app-from-repository/verification.md)。

相关文档：[应用声明规范](DEPLOY_MANIFEST.md) · [部署 API 与排错](DEPLOY_DELIVERY.md) · [数据模型图](../diagram/deployment-data-model/deployment-data-model.light.svg)。
