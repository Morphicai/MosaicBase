# 内置 Blog 与 Morphix dev 验收

2026-12-13 构建的 `linux/amd64` 版本为 `mosaic-base/mosaic:2b4f650d-blog-50b64166680f`。本地和 Morphix dev 回读的镜像 ID 均为 `sha256:99913f6fc33c16e875bfc7bf5b8b2f1e5935c2ecbe9d67881e7400b1a88ecb1f`。通过本机临时回环仓库和 SSH 隧道传输时，OCI 清单摘要为 `sha256:435461adeca624782a2ba702a935e8f2076972aa130fe8e78a503a24cb888817`。镜像版本在 Morphix dev 的本地镜像库可用。

- **单容器空卷。** 完成 Setup 和后台登录，获得约七天的会话 Cookie。在默认 `blog` 分类创建草稿并发布，博客首页、文章详情和样式均返回 200。重启后文章仍然可访问，服务目录保留两条 Blog 路由。Blog 监听 `127.0.0.1:8108`。
- **已有 SQLite 卷。** 用旧镜像完成 Setup，复现内容库缺少 `blog` 分类。使用同一卷启动新版后，内容站点补齐默认分类，后台会话和原站点名称可继续使用。
- **Morphix dev。** 在站点原有两个 Compose 文件之后加载 `docker-compose.single-image.yml`。Core、Portal、Admin、Default Site 和 `zone-content` 五个容器校验为同一镜像 ID。PostgreSQL 容器 ID 与切换前相同，三条 Blog 服务记录的 key、路由、地址和启用状态相同。首页、Core 健康接口、营销页、Blog、既有文章、Blog 样式和后台登录页均返回 200。已有 MCP 连接回读营销页部署 `10` 的两类审批均为 `approved`。本次在 PostgreSQL 上只登记了便携配对迁移的执行记录，配对表结构由原迁移管理。
- **回滚。** 发布前校验了 `<internal evidence path>` 的两个逻辑库备份和配置清单。回滚时沿用原两份 Compose 文件和备份中对应的分角色镜像配置，重建五个应用容器并复核 Portal、Admin 的入口网络。日常镜像回切沿用现有数据库卷。
- **本地检查。** Core TypeScript 构建、23 项部署目录与 SQLite Setup 测试、21 项部署配置测试、文档和 OpenSpec 严格校验通过。资源上限、双架构及整项单镜像发行验收仍以任务清单为准。

## 2026-12-14 首页与 Blog standalone

使用 `Dockerfile.single` 分别构建 amd64 和 arm64，从 `docker image inspect --format '{{.Size}}'` 读取展开字节数。旧 amd64 对照镜像 `2b4f650d-blog-50b64166680f` 为 2,072,170,234 字节。

| 本地验证镜像 | 展开字节数 | 镜像 ID |
| --- | --- | --- |
| `mosaic-validation/standalone:packaged-amd64` | 1,188,839,116 | `sha256:9331a2a2fa1f94cdd1b42a610dfb8605c69c7f7dfb6e3ef4fb93e55ef7f85a22` |
| `mosaic-validation/standalone:packaged-arm64` | 1,166,779,544 | `sha256:993b7a80b7ed1576ccf7c7a5fae37f88d63ad49777ead5f1cff59db4374ac736` |

- 两个架构分别以空卷启动，完成 Setup、真实 Chromium 后台登录及应用管理页访问、Blog 草稿隔离和发布、列表和详情、首页与 Blog 的 CSS 和 JS、首页图片优化、Blog 的应用声明和 Module Federation 资源。重启后读回已发布文章。打包测试 `node --test scripts/package-cms-runtime.test.mjs` 5/5，覆盖 React、React DOM、Sharp 和静态资源。
- 隔离的 amd64 Compose 项目使用已有拓扑的日志卷权限，从旧 `next start` 镜像升级到 standalone，再用同一份 Compose 配置切回旧镜像。两次切换均保留 PostgreSQL 容器，首页、已发布文章及原 Admin 会话均可访问。验收项目及测试卷随后移除。
- 本次记录覆盖本地单镜像和隔离 Compose，Morphix dev 继续运行原镜像。资源压力、完整发布及历史验收项仍以任务清单为准。

## 2026-12-14 单镜像依赖治理

- Shell 直接使用原先由 `@module-federation/enhanced/runtime` 转出的 `@module-federation/runtime` 2.9.2。联邦构建插件保留在 Shell 的开发依赖中。首页和 Blog 删除了无直接调用的联邦构建包声明。
- Core 删除八项无直接调用的运行依赖声明和三项对应类型声明。Express、Axios、对象存储 SDK 等组件仍按各自的依赖清单安装。
- 单镜像的五个运行目录在同一镜像层组装。位于各自 pnpm 虚拟存储、字节和权限一致的大型原生文件通过硬链接共享，由镜像的 root 用户持有，运行角色只读。模块路径、角色目录权限和第三方许可清单仍由各角色保留。s6 安装从构建阶段挂载归档并直接解包。
- 构建时继续共享 pnpm store，正式运行时包的共享由镜像打包步骤完成。

用相同架构的上一轮 standalone 镜像作对照，镜像大小由 `docker image inspect` 读取展开字节数。

| 架构 | 治理前 | 治理后 | 减少 | 本地镜像 ID |
| --- | ---: | ---: | ---: | --- |
| amd64 | 1,188,839,116 | 830,895,721 | 30.1% | `sha256:b93ec1de7ba37fc6f77119fdf9837df32dced568f006bad1da3df779fb164382` |
| arm64 | 1,166,779,544 | 832,437,386 | 28.7% | `sha256:65a76fd1f8c87a593bef908f70e257740556169032a31a227769ac7dd0183ba8` |

两个架构的包清单回读均显示 Core 从 789 项降到 699 项，Portal 从 123 项降到 13 项。Core 和 Portal 的运行时均已移除 Rspack 构建链。各有 9 处原生文件副本经硬链接共享，amd64 减少 120,485,424 字节，arm64 减少 114,946,368 字节。

两个架构各通过 12 项运行验收，覆盖新卷 Setup、Admin 登录和应用管理、MCP OAuth 元数据、首页和 Blog、文章草稿隔离和发布、静态资源、图片优化、浏览器公开登录页实际装载联邦模块、移动端文章导航和重启持久化。Node 宿主加载了实际编译的 Shell 远程模块。Core、Admin、首页和 Blog 的原生图片处理通过，四条 libvips 路径回读为同一只读 inode。打包测试 6 项通过，arm64 镜像内 Shell 测试 11 项通过。原有 30 毫秒的测试窗口在基准和候选镜像上均出现误报，测试改用 500 毫秒并核对首个请求已到达服务端。

隔离 Compose 项目从旧 `next start` 镜像切到新版，再切回旧版。两次切换均保留原 PostgreSQL 容器、已发布文章和原 Admin 会话。验证在本机容器环境执行，amd64 使用本机的 x86-64 模拟环境。测试容器和 Compose 测试卷均已清理。

候选镜像的 Core 仍含约 92 MB 的 source map 和 40 MB 的 TypeScript 声明。可独立评估发布调试产物以及精简基础镜像中的 npm、Yarn 和 Corepack，后者合计约 17 MB。
