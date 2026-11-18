# 2026-11-19 本地开发检查点

这是本地接续记录。当前优先治理 `default-site`；本地验收不代表已完成公网发布。

| 范围 | 已完成及证据 |
| --- | --- |
| 默认站 | [默认站](../../packages/default-site/README.md)已用 shadcn/Radix 更新首页、语言菜单、账号菜单、个人中心和优先登录弹窗。首页展示品牌介绍和已注册入口。登录成功留在原地址，`/auth` 留作直接访问和回退。 |
| SSR 身份交接 | 页头与个人中心共用一次请求内的会话校验。已验证用户在首屏 HTML 中出现，等待浏览器接管时持续显示；身份变化、退出或校验失败会清除旧资料。 |
| 语言与导航 | 默认站和独立博客共享 `platform.locale`；Cookie、浏览器语言、英文依次决定初始偏好。切换语言保留地址和文档。默认站、博客和可选 Zone 源码已关闭自定义页面切换动画。Edge 已复验本地首页与博客往返、列表到文章均无视图过渡。语言路由仍由业务自行登记。见[多语言验收](../../openspec/changes/archive/2026-11-19-switch-locale-without-document-reload/verification.md)。 |
| 部署和评论 | 本地 Gitea → Mosaic → Coolify 已部署博客，当前健康部署为 **#21**，独立仓提交 `729fcda8cb099027055b7e0c4df105a9fbce32cb`。签名 Gateway、SDK 登录、评论写入和 Admin 审核已在隔离组合验收；本地双语文章原有 8 条公开评论复验保留。 |
| 运行组合 | 旧后台 `8082` 和 Agent Runner `8088` 已退役。默认为 Core、Portal 和 Admin。静态知识入口见 [Mosaic Agent 知识包](../knowledge/index.md)，MCP 后置。 |

当前 [首页](http://127.0.0.1:8086/)、[双语博客文章](http://127.0.0.1:8086/blog/4) 和 [Admin](http://127.0.0.1:8090/) 可用于人工体验；Core 使用 `8084`。继续使用现有本地安装，账号和配置查阅受保护的本地体验文档。Git 检查点只保存工作区源码和仓库文档，数据库、媒体、评论卷、下载依赖与本地凭据仍留在原处。

本轮使用生产 Next 构建、定向类型检查、默认站 26 项单测、Auth SDK 33 项单测、Auth UI SSR 检查及 [默认站隔离验收](../../packages/default-site/scripts/acceptance.mjs)。隔离验收 11 项通过，10 项未装载的可选文档/内容 Zone 检查跳过。Edge 现场补查了移动端弹窗、语言切换、跨 Zone 导航和评论保留。

接手时从默认站治理继续：核实并收紧未消费的 SDK 默认绑定；统一 Portal 路由保留规则、试配与实际分发；清理 SEO 的旧语言前缀和公开地址漂移。Shell 是无页面的 SDK 宿主，默认站提供可替换的页面，Portal 负责路由分发。当前认证回跳和博客登录回退仍依赖默认站入口。

后续部署工作见 [部署平台任务表](../../openspec/changes/deployment-control-plane/tasks.md)。GitHub App 真仓验收、GitLab、私网手动触发指导和 sidecar 最低规格仍待做。外发邮件和通知后续作为独立平台能力；当前先保留后台状态可见、可查。
