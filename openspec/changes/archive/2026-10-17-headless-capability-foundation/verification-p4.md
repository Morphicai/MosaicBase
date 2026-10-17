# P4：独立参考站点与服务端 Portal 验收

日期：2026-10-17。基准 04900cb 与本阶段工作区，最终提交由 Git 追溯。本记录只覆盖 P4/A09；P5 Notes 用户业务与 P6 新部署组合未完成。

## 交付范围

| 单元 | 当前职责 |
| --- | --- |
| packages/mosaic-site / @mosaic-base/reference-site | 独立 Next 工程、页面/SSR/SEO、文档/搜索、媒体展示、应用语言规则和可选认证 UI |
| packages/optimus-next / @mosaic-base/portal | 纯服务端 API/流/二进制/Cookie/Zone 入口；默认以 Next custom server 组合参考站点，也支持外部 renderer |
| packages/shell | 既有独立 Shell 与最小宿主保持；不加入站点页面、导航或领域分支 |
| client-sdk MF | 复用实际 SiteSDK/ArticleSDK/I18nSDK/DynamicContentSDK，提供 ./site、./articles、./sdk、./dynamic；不是演示数据接口 |
| Auth MF / AuthUI | 所选实例、请求级身份与可写续期交接；浏览器身份变化释放旧作用域，资料页从真实状态更新 |

参考站点不再静态构造默认业务/Auth SDK。公开 SSR 每次读取/请求创建并释放 Shell，按框架请求 memo 合并适用读取；Node 配置和 loader 可共享，用户 Cookie、SDK实例和已完成文章/站点响应不共享。browser 接续使用该批 Node 配置的安全投影。可选 browser MF 失败保留真实 SSR，并显示重试；身份未重新验证时不保留私有资料。

站点 URL/默认语言/旧 news 跳转与调试页隔离仍由应用处理。Portal 保留真实媒体字节、状态、压缩响应、SSE 与多条 Set-Cookie。Zone 目录仍是现有内部入口：Portal 按 OPTIMUS_INTERNAL_CALL_SECRET 协议读取，Node MF bootstrap 另用自己的派生服务身份和 grant/owner，不把内部目录放宽为公开匿名入口，也不向 Portal 分发平台主签名密钥。

## 实际验证

| 检查 | 结果与范围 |
| --- | --- |
| 独立 Next production 构建/类型 | 通过；页面/SSR 与 browser MF 接续真实运行，API 不可达的纯构建也通过（build 阶段不读取 runtime 配置） |
| Portal build / 原生 HTTP 测试 | 3通过；multipart 原始字节、gzip 响应、状态/响应头/双 Cookie、SSE首块、替换 renderer、Zone 深链与续期 Cookie 的同次交接 |
| 参考站点单测 | 22套件221通过；页面语义、语言/404、SEO/索引、公开读取、文案回退、文档搜索、媒体与主题契约 |
| client-sdk / auth-sdk / server-sdk | 26 / 30 / 20通过；实际 SDK 回归与新的受控 bootstrap 请求 |
| AuthUI 构建与 SSR 验证 | 通过；选定实例和过时 SSR 身份处理保持，无默认 Auth 构造 |
| 共享文档代码 | 12个 TypeScript/React 示例编译通过，并实际执行 Node MF 映射、公开文章/词条、匿名身份与失败反馈 |
| Core + Portal + 参考站点 | 13组真实浏览器/API/MF/文件检查通过，细目见下节 |
| 全部文档与交互 | 21篇双语原始 HTML、每页桌面截图、搜索/键盘/锚点、移动菜单、代码局部滚动和深色主题通过；语言软导航/历史回退与竞争响应通过 |
| 打包/端口/Zeabur 文件 | 运行闭包/版权3、端口回归5、Zeabur配置/生成10通过；只证明文件与本地行为，不代表镜像/Zeabur部署验收 |
| 静态检查 | check:docs、check:packages、check:ports、check:sdk-usage、check:legacy-client-auth、OpenSpec严格校验与diff检查通过 |
| 依赖安装 | pnpm生成锁文件并通过frozen-lockfile安装；没有手工整理依赖块 |

主要命令：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @mosaic-base/server-sdk build
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/portal test
pnpm --filter @mosaic-base/reference-site build
MOSAIC_API_URL=http://127.0.0.1:1/api pnpm --filter @mosaic-base/reference-site build
pnpm --filter @mosaic-base/reference-site typecheck
pnpm --filter @mosaic-base/reference-site exec jest --config jest.config.cjs --runInBand
pnpm --filter @mosaic-base/reference-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/client-sdk test
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/server-sdk test
pnpm --filter @mosaic-base/auth-ui test
node packages/mosaic-site/scripts/acceptance.mjs
node --test scripts/package-cms-runtime.test.mjs scripts/check-port-allocation.test.mjs
pnpm check:zeabur
```

Core、Shell/Auth MF 的前置构建见[参考站点说明](../../../packages/mosaic-site/README.md)。工具链 Node22.22.1、pnpm9.15.4、Next16.3.8、React19.2.3 与当前锁文件。已有全库类型债不由本次定向检查替代。

## A09实际流程

1. 全新隔离 Core执行真实 Setup/管理员认证，通过管理 API登记应用/分端 MF、owner 服务及 shell-config:read。Node bootstrap 不回退写死配置；公开页面实际请求 browser remoteEntry/chunk，原始 HTML 不含 Node 制品、内部 API 地址或 Harness 连接地址。
2. 创建站点中英文品牌与真实词条，经所选 MF读取；后台修改后新的 SSR与CSR清缓存显示更新值。公开应用不因页头有登录按钮就发 Auth 请求。
3. 真正上传 PNG 到独立临时本地存储，经 Portal匿名读取的 SHA256/MIME 与上传字节一致；文章使用相同 URL。私有文件匿名拒绝，页面图片实际加载，不是占位。
4. 新建/发布英文与中文译文，原始文章 HTML、canonical/SEO/hreflang 正确；缺少 slug/语言为404。编辑v2草稿保持v1公开，合法预览只展示有 token 的当前草稿，无效 token/匿名预览404；再次发布更新 SSR/sitemap，撤下中文后对应详情与公开译文消失。
5. browser Shell/MF 503时保留已发布正文并明确重试；恢复后加载真实所选实现。已有用户的可选 Auth MF 失败时，正文保持，浏览器不显示未重新校验的私有身份。
6. 实际本地密码用户经 Auth MF登录并读资料；用临时Core自己的签发器将真实 access Cookie重新签为过期后，Portal续期、同次SSR与两条HttpOnly Cookie交接通过。双标签退出后另一页跳离资料，后端不再验证旧会话。
7. 真实服务目录/Gateway转发独立HTTP Zone夹具的深链、查询和POST原始请求体，注入Gateway标记并剥离refresh Cookie；停用该服务后，Portal已有目录缓存也不能绕过Core拒绝。该夹具只证明路由，完整Notes用户CRUD/授权仍属P5。
8. 参考站点单独以Next production启动，Portal可改为外部renderer而不包含页面组件。默认组合仍只有一个Portal/站点进程；独立站点8184只是开发/单独运行入口，不新增必需公网域名。
9. 所有双语文档与真实SDK演示、键盘搜索、语言、目录锚点、窄屏/深色主题及返回历史验证通过。截图补充博客列表、授权预览、登录与资料。生产模式明确不渲染HarnessScript；按安装包实际契约修正此前“自动禁用”的错误注释。

## 清理、数据与限制

- 已删除迁移后的旧 SDK 委托/默认业务客户端、无当前消费者的三组旧 API 调试页及被真实站点验收替代的旧 Auth Portal fixture；当前文档示例、调用方与检查路径随源码归属更新，无旧路径占位。
- Admin基础/Better Auth旧验收脚本已同步新入口与显式MF配置，做了语法检查；本轮未重跑这两套完整旧测试，不将其列为通过。实际行为由上面的新隔离验收与SDK/UI测试证明。
- 所有写入只落在脚本新建的Core临时SQLite、用户/Session与本地文件目录。脚本忽略工作区.env，使用本次生成凭据，结束关闭自建Core、Portal、Next、MF源与Zone夹具并清理临时数据；体验库/账号/媒体/已有会话未改动。
- 截图与非秘密结果位于忽略目录 packages/mosaic-site/artifacts/p4；文档/语言专项截图位置记录在该目录的日志。已查看首页/文章、资料、移动文档与深色等代表截图；每篇文档另有自动截图/溢出检查，不冒充逐图人工重设计。
- 批量文档验收曾触发现有公开词条120次/分钟限流；移除重复扫描并按自然窗口分组后通过，未提高或关闭生产限流。真实代理拓扑下的限流容量不由此记录承诺。
- Docker/Zeabur构建入口、运行闭包及变量模板已同步角色；**新组合未完成空卷安装/自动MF登记/分端资源网络/卷重建验收**。当前需先经后台配置MF/应用和服务身份，再启动Portal，完整默认部署闭环留P6。保持无Redis默认，不新增必需制品服务。

下一步从[5.1](tasks.md#5-p5zone中的真实用户业务)改造Notes，验证其自己的MF SDK、用户CRUD与Gateway/Zone授权。主变更继续执行，P5/P6与仓库外T17均未补勾或归档。
