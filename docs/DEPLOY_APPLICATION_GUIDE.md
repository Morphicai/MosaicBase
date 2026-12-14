# 部署应用

从仓库到上线，只需连接仓库、注册应用、选择 Coolify 目标并发布。已有镜像可以直接注册。代码仍用 Git 和原托管平台管理。

## 选哪种来源

| 来源 | 从哪里开始 |
| --- | --- |
| 托管的 GitHub、Gitea 或 GitLab 仓库 | 在「交付 → 仓库」连接平台并绑定仓库，再到「应用管理 → 从仓库注册」 |
| 公开 Git 地址、私有 SSH 地址或容器镜像 | 在「应用管理 → 注册应用 → 使用 Git 地址或镜像」添加发布来源 |

GitHub 用 GitHub App 安装授权，安装时可只选需要的仓库。组织须允许 Deploy Key，App 须有注册只读 Deploy Key 所需权限。Gitea 和 GitLab 在受保护页面填写 Access Token，并选定组织或群组。GitHub 和 Gitea 已完成真实交付验收，GitLab 的真机验收单独跟踪。见[供应商验收记录](../openspec/changes/archive/2026-12-14-add-repository-provider-onboarding-mcp/verification.md)。

「仓库连接」管理代码平台账号、凭据和授权范围。「托管仓库」管理绑定及按部署目标授予的只读拉取权限。托管仓库注册时会自动创建或复用发布来源，日常只需操作前两处。

## 从托管仓库注册

1. 在仓库根目录提交 `mosaic.app.yaml`。使用 `git-deploykey` 时，Mosaic 从绑定仓库和所选分支补齐地址。
2. 到「应用管理 → 注册应用」，选择仓库和分支，读取声明并核对提交 SHA。再确认注册。

下面的示例假定仓库根目录有 `Dockerfile`，应用在容器内监听 3000 端口并提供 `/healthz`。把域名指向 Coolify 入口。完整字段见[声明规范](DEPLOY_MANIFEST.md)。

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

选好发布来源后，上传或粘贴声明并确认。公开 Git 使用 `type: git`。私有 SSH 仓库使用 `type: git-deploykey`，先把签发的公钥加为仓库的只读 Deploy Key。镜像使用 `type: image`，填写带标签的镜像地址，保留声明所需的 `build` 字段，并让目标具备私有镜像的拉取权限。

## 发布与查看结果

1. 在「部署目标」连接 Coolify，填写 API 地址、令牌、项目和服务器 UUID。
2. 在应用详情选环境和目标，配置必要的变量和密钥。环境决定使用哪套配置，目标决定在哪里运行。
3. 托管私有仓缺少拉取权限时，点「授予只读访问」。核对 SHA 或镜像标签后，点「触发部署」。若分支更新，重新预检；声明有变化时，使用「同步声明并部署」。
4. 发布健康后核对运行地址和实际构建版本。要让新应用经 Portal 提供服务，核对域名和运行声明，按需完成集成及 Portal 路径审批。见[审批规则](DEPLOY_MANIFEST.md#deployment-and-application-approval)。

Git push 只更新仓库。每次发布由 Admin 或 MCP 显式提交。发布失败时，从历史查看失败摘要及 Coolify 的详细日志，并核对最近一次健康版本。

## 修改显示名称与仓库连接

| 想改什么 | 到哪里操作 |
| --- | --- |
| 应用显示名称 | 应用详情。后台覆盖可恢复为跟随声明 |
| 域名、端口、健康检查等部署声明 | 修改声明并同步。环境变量和密钥在对应环境配置 |
| 部署目标显示名称 | 目标详情。更换 API 地址、项目或服务器时新建目标 |
| 仓库连接 | 仓库连接详情。调整操作员、授权范围或更新 Token。GitHub App 的仓库范围在 GitHub 安装设置中修改 |

应用 `name` 是注册后的稳定标识。后台和 Portal 的展示名称分别维护。更改现有 Coolify 实例的来源、构建方式、端口或健康检查时，先核对[供应商配置限制](DEPLOY_MANIFEST.md#top-level)。

## 声明运行源站

在声明中填 `origins` 时，按环境填写 Core 能直接访问的地址，例如 `origins: { default: "http://sample-app:3000" }`。它用于健康检查和读取运行声明。`domains` 单独控制 Coolify 的代理域名。发布前可在 Admin 或用 `deploy_get_origin_preview` 查看已保存的地址。见[声明字段](DEPLOY_MANIFEST.md#top-level)。

## 通过 MCP 接入仓库与部署目标

先用 OAuth 授权客户端，再调用 `deploy_get_setup_catalog` 选择仓库连接和 Coolify 接入方式。用户在返回的受保护链接中完成供应商授权。Target 完成登记后还要探活并启用。已有可用连接和目标可以直接复用。见[接入工具及权限](SDK.md#repository-and-target-onboarding)。

## 通过 MCP 配置应用环境

用 `deploy_get_environment_configuration` 读取当前配置及版本，并用 `deploy_update_environment_configuration` 更新非秘密配置。版本冲突时先回读再提交。

## 通过浏览器登记应用密钥

用 `deploy_start_application_secret_enrollment` 取得限时链接，由发起人在浏览器填写。用 `deploy_get_application_secret_enrollment` 回读结果。密钥值留在受保护页面。

## 通过 MCP 部署和控制既有实例

首次交付依次调用 `deploy_preview_application`、`deploy_register_application`、`deploy_grant_repository_target`、`deploy_trigger_deployment`，然后查询状态。已有应用在声明变化后先用 `deploy_sync_application` 同步。提交时使用确认的 SHA、当前声明摘要和本次 `commandId`；没有收到响应时用原 `commandId` 查询。

用 `deploy_get_application_status` 核对最新发布、健康版本和公开路径。启动、停止和重启操作只作用于选定的应用、环境及目标。参数及恢复方式见[SDK](SDK.md#mcp--oauth-let-an-agent-manage-content-and-applications)。

### 通过 MCP 批准交付

授权具备审批权限的客户端后，调用 `deploy_get_approval_candidate`。核对候选域名或 Portal 路径，再分别使用 `deploy_approve_integration` 和 `deploy_approve_application`。见[审批工具](SDK.md#approving-a-delivery)。

## 本地验证

想试跑独立应用，使用[部署示例](../examples/deploy-demo/README.md)。API、发布错误和排查步骤见[交付参考](DEPLOY_DELIVERY.md)。
