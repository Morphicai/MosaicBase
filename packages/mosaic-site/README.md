# Mosaic Site：基于 Mosaic Shell 的默认主站

Mosaic Site 是默认 C 端主站，也是应用接入参考。独立 Next 应用包含首页、双语博客、文档/搜索、媒体展示、预览、SEO 和可选认证界面。它通过当前应用的 Shell/MF 映射取得 SDK，不直接打包默认平台 SDK。Portal 负责服务端接入，两者可以组合为一个进程，也可以分别启动；Shell 本身不要求这些页面或布局。

## 能力与职责

| 能力 | 实际消费 |
| --- | --- |
| `site.config` | 每次 SSR 的站点品牌、SEO 和语言；浏览器软导航更新页头 |
| `content.articles` | 已发布列表/详情、明确授权 token 的草稿预览、文档实时示例 |
| `i18n.messages` | SSR TTL0、博客/404 文案；独立 CSR 示例、按语言缓存与显式清理 |
| `content.dynamic` | 营销组件读取现有公开字典内容，失败保留页面传入文案 |
| `auth.client` | 选定 browser/Node Auth MF、登录/资料与真实身份失效订阅 |
| `platform.http` / `platform.storage` | 选定基础 MF；公开读取无身份，用户缓存按应用/realm/userId 限定 |

`src/platform/server.ts` 负责启动时读取受授权的应用映射及请求级 Shell/SDK；`src/platform/browser.tsx` 的 SiteRuntime 负责可选 Auth、身份变化后的重建、领域能力获取和错误恢复。它使用正式 Shell 接口，不是另一份 Shell 实现。保留异步 getSdk 以适配按需能力；通用 ShellProvider/useSdk 适合局部预加载区域，不应让可选模块加载遮挡整页 SSR 正文。

页面、导航、主题 UI、语言 URL 和应用数据展示属于本包。媒体使用实际上传资源 URL，没有另造无消费者的媒体 SDK。公开 SDK 每次读取创建并释放 Shell，React cache 只合并同次渲染；不会跨请求缓存已完成文章/站点。认证按请求隔离。浏览器可选能力失败保留 SSR 正文，提供重试；身份不明时不显示旧私有资料。

Shell、领域 MF 或可选 Auth 加载失败时，主站显示当前页面语言的安全提示并跟随主题，不把内部异常或远程地址当作界面文案。重新连接期间保留正文、显示进行态并禁止重复重启；恢复后通过所选能力重新读取。普通 API 读取失败继续由对应业务区域处理，主站不会自动重放写操作。

## 构建

从仓库根执行：

```sh
pnpm install --frozen-lockfile
pnpm --filter @mosaic-base/site-contract build
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/permission build
pnpm --filter @mosaic-base/server-sdk build
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/reference-site build
pnpm --filter @mosaic-base/portal build
```

只把 browser MF 放进 public/mf；Node 制品保留在内部 HTTP 地址。开发可用 `node examples/mosaic-shell/scripts/serve-node-mf.mjs` 启动 loopback Node 源：Shell 在 /mf/shell，内容/词条在 /mf/i18n，认证在 /mf/auth；均以 mf-manifest.json 结尾。标准Compose从Core私网`/_mosaic/mf/node/{producer}/`提供Node制品，无额外制品服务。

## 配置与启动

标准Compose与Zeabur Core入口为默认站点创建初始分端模块、所属服务及应用映射，保留后台已保存选择。独立开发或自定义组合在管理后台“服务 → MF 与应用”登记。给所属服务显式授予 shell-config:read，服务派生密钥只由部署者放入进程环境，不能进入 MF 表单或公开配置。

| MF 生产者 | expose / 映射 |
| --- | --- |
| Shell | ./runtime（分端 Shell）；./http → platform.http；./storage → browser platform.storage |
| 内容与词条 | ./site → site.config；./articles → content.articles；./sdk → i18n.messages；./dynamic → content.dynamic |
| Auth | ./sdk → auth.client；配置到 browser/node 各自对应产物 |

browser 地址来自本站 `/mf/shell/`、`/mf/content/`、`/mf/auth/`。Node 地址使用内部源，同一应用的 node/browser 映射分别登记。服务端提供 `MOSAIC_API_URL`、`MOSAIC_APP_ID`（默认 mosaic-site）、`MOSAIC_SERVICE_KEY` 与 `MOSAIC_SERVICE_IDENTITY_SECRET`（或仅服务端读取的`MOSAIC_SERVICE_IDENTITY_SECRET_FILE`）；可选 `MOSAIC_AUTH_REALM` 默认 default-client。请使用受保护环境注入实际值。

默认从 Portal 启动，访问 8086：

```sh
pnpm --filter @mosaic-base/portal start
```

开发使用 Portal 的 dev 命令；独立站点 dev/start 默认 8184，配合 Portal 的 MOSAIC_SITE_URL 使用。`MOSAIC_SITE_OUTPUT_DIR` 可为验收指定独立 Next 输出目录。后台保存不热替换已有实例；Node 重启读取新配置，水合使用该批配置的 browser 投影。

认证、Cookie 和回跳边界见[应用认证](docs/AUTH_USAGE.md)。公开页面不因挂有登录入口就自动初始化 Auth；需要登录、进入认证/资料路由或已有服务器验证身份时才装配。匿名移除 Auth 映射仍能读公开内容；资料页需明确配置 Auth。

## 验证

```sh
pnpm --filter @mosaic-base/reference-site typecheck
pnpm --filter @mosaic-base/reference-site exec jest --config jest.config.cjs --runInBand
pnpm --filter @mosaic-base/reference-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node packages/mosaic-site/scripts/acceptance.mjs
```

验收复用真实 Core、实际 Setup/管理员 API、本地密码/Session 和文件存储；脚本将主站源码及 Portal 产物复制到临时白名单目录，在其中构建当前 production 站点并运行默认组合和独立 renderer，Next 不读取体验 .env.local，也不覆盖已有 .next。仅创建本次临时 SQLite/文件/日志/进程，结束清理，不修改体验数据。覆盖发布/撤下/缺译文、授权预览、PNG 字节/私有拒绝、词条 SSR/CSR、登录/续期/跨标签退出、独立 renderer、双语文档及真实 MF 示例。结果与截图位于忽略的 artifacts/site-shell-closure；包含真实能力故障、显式重试、主题和中英文窄屏恢复。

文档展示的 TypeScript 来自 components/docs/examples.ts，同一份代码由 check:doc-examples 编译。运行其真实读取检查时，提供隔离环境的 MOSAIC_API_URL/应用/服务身份。页面内容/目录/搜索来自同一个双语目录，不恢复旧静态样例搜索或占位页面。无实际消费者的旧 SDK 委托和三组过时 API 调试页已移除；文档保留真实接口示例。
