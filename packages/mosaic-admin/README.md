# Mosaic Base Admin

新后台包为 `@mosaic-base/admin`，目录为 `mosaic-admin`。共享包已统一按实际 `@mosaic-base/*` 名称引用；SDK导出、CLI与运行协议的剩余迁移见[技术标识](../../docs/NAMING.md)。

## 运行

```sh
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/permission build
pnpm --filter @mosaic-base/admin build
pnpm dev:admin
```

开发入口为 `http://localhost:8090`，8091 是本应用保留槽位。端口规则见[端口规范](../../docs/PORT_ALLOCATION.md)。

将 [.env.example](.env.example) 的非敏感配置写入本地配置：

| 配置 | 用途 |
| --- | --- |
| `MOSAIC_API_URL` | 服务端访问 Core 的 API 基准地址，开发默认 `http://localhost:8084/api` |
| `MOSAIC_ADMIN_PUBLIC_URL` | 浏览器使用的规范 origin，开发默认 `http://localhost:8090`；生产环境必须明确配置 |

浏览器访问的 origin 应与 `MOSAIC_ADMIN_PUBLIC_URL` 一致。HTTPS 入口下会话 Cookie 使用 Secure。旧后台继续使用 8082；本变更没有切换生产 Caddy 或 Docker 入口。

## 当前页面

| 路径 | 行为 |
| --- | --- |
| `/setup` | 未安装实例创建站点与首个管理员；已安装实例拒绝再次初始化 |
| `/login` | 账号密码登录，连续失败后计算验证，保留非敏感输入 |
| `/` | 当前账号与实际可访问的工作区入口 |
| `/personal`、`/personal#help` | 当前账号资料、自主改密和实际帮助；不需要用户管理权限 |
| `/articles` | 搜索、语言/状态筛选、分页和译文状态；编辑器提供版本摘要、媒体、译文及发布/撤下 |
| `/categories`、`/media` | 分类配置、真实上传、媒体预览与文章选取 |
| `/site` | 通用站点品牌、默认 SEO 与启用语言；页面导航保持固定 |
| `/i18n` | 命名空间、人工词条/多语言编辑、缺失筛选、事务导入与导出 |
| `/users`、`/roles`、`/client-users` | 管理账号、角色资源授权与 C 端用户 |
| `/auth-providers` | 超级管理员认证来源接入、项目发布和高级管理 |
| `/services` | 服务目录、运行状态、声明审批、安装失败/重试与事件 |
| `/storage` | 存储连接、候选测试/应用、默认/用途上传位置及待处理操作 |
| `/embed/{key}` | 按入口权限显示的动态应用菜单和真实子应用宿主 |

UI 语言通过本地中英文 JSON 切换，独立于文章内容语言。主题使用中性色语义变量与浅深模式，Logo 复用 [B2 品牌资产](../../docs/BRAND.md)。

组件来自[官方 shadcn new-york-v4 registry](src/components/ui/SOURCE.md)，许可在 [LICENSE.md](src/components/ui/LICENSE.md)。组件放在 `src/components/ui`，应用表单、侧栏和列表共同使用；新增页面复用这些组件和 `globals.css` 的语义变量。

存储使用独立的`platform:storage:read/write`，媒体读写权限不授予连接或凭据管理。连接位置创建后固定；先测试确切候选，再明确应用。密钥只在表单提交时写入，回读和SSR属性不含原值。使用边界和部署约束见[存储指南](../../docs/STORAGE.md)。

## 开发观测与敏感入口

Harness仅在开发模式启用。当前`HarnessScript`接口没有按请求屏蔽正文的配置，`@harness-fe/runtime@4.5.2`的`stop()`也不会移除已安装的浏览器采集hook。共用[观测边界](src/components/development-observation-boundary.tsx)因此对存储、认证、账号、个人改密、恢复改密、登录和Setup入口关闭浏览器采集；从已观测页面进入时通过新文档隔离原运行时，保留其他页面的开发调试。

新增会提交或显示秘密的工作区时，同步更新该边界，并验证从普通页面软导航进入后没有旧采集实例。敏感表单使用隔离Playwright会话检验；截图中的密钥字段必须隐藏值，日志和验收产物只记录安全摘要。生产构建不渲染Harness脚本。

## 会话与权限

浏览器通过本应用的同源 BFF 登录。JWT 只存入 host-only、HttpOnly、SameSite=Lax Cookie，不返回到页面 JSON 或本地存储。每次登录有独立随机 sid，Core 同时检查持久会话、凭据版本及权限。当前退出撤销该 sid，个人页面可在固定有效期内续期或确认退出全部设备。Core 不可达时清本地 Cookie，并明确提示服务器撤销未确认；外部自省缓存按 TTL 感知变化。

重置返回 60 分钟有效的随机临时口令，登录后只进入 `/recover` 设置不同的新密码；受限会话最多 15 分钟，不可访问业务、WS 或嵌入委托。首次改密成功消费恢复资格，并撤销旧恢复身份。完整端点、期限与故障语义见[管理员会话指南](../../docs/ADMIN_LOGIN.md)。

正常登录只需要账号密码；同一账号 15 分钟内累计三次凭据失败后，显示 ALTCHA 自动计算和可重试控件，无需识图。挑战本地运行，跟随中英文和主题。规则及限流边界见[管理员登录保护](../../docs/ADMIN_LOGIN.md)。

BFF 按模块白名单开放已交付的内容、媒体、站点、用户、词条、认证控制面和服务治理路由。认证管理保持 Core 的超级管理员边界；服务与词条分别检查读写权限。写请求验证 Origin；请求体不能选择转发地址或 Authorization。未实现的管理页面不进入默认导航。UI 不代替 Core 的最终权限检查。

## 验证

```sh
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin build
pnpm --filter @mosaic-base/core build
MOSAIC_ACCEPTANCE_PHASE=ui MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
pnpm check:ports
pnpm check:docs
```

HTTP测试使用独立上游fixture。当前foundation-acceptance脚本在随机端口、全新临时SQLite启动完整Core和独立后台产物；ui阶段检查真实工作区双语/控件和部分360px布局，并启动临时Portal检查内容/SDK消费。该fixture使用真实登录保护策略，不提供固定验证码或旁路；完整 production 安装与计算验证使用 `test:setup`，全部页面360/768/1440体验需另验。测试不修改已有站点数据。

当前脚本使用Playwright Chromium，结果和截图输出到本机临时artifacts目录。基础阶段的旧截图保留在`docs/history/public-build/screenshots/mosaic-admin-foundation/`，不替代当前流程验收。`test:e2e` 已接到上述 foundation-acceptance 脚本，支持同一组阶段环境变量；`test:setup` 单独验证正常 production 安装路径。

Core fixture 使用完整 TypeScript emit，保留 TypeORM 引用类型别名的装饰器元数据；不能改为 transpile-only 后把缺失的类型信息当作 SQLite 模型错误。已有 API 类型诊断进入独立测试日志，fixture 可运行不代表 API 全库类型检查通过。Playwright 辅助启动器使用 CommonJS，避免此工作区中的 CommonJS 测试转换与 `.mjs` 混用。

需求状态和各模块验收见 [Public Build 需求](../../docs/PUBLIC_BUILD_REQUIREMENTS.md)。当前已交付范围不代表整版发布、云供应商授权或生产部署验收完成。

具体操作的证据层级与未完成项见[后台实现与验证清单](../../docs/public-build/ADMIN_FUNCTION_VERIFICATION.md)。个人/帮助已有真实页面；完整版本回滚和统计仪表盘未交付；`/demo`仅为外观稿。合伙人、营销和订单暂不开放，不默认登记或展示。

## 认证管理

`/auth-providers` 为超级管理员提供来源接入与配置、供应商检查、方式导入、项目发布、状态/会话处理，以及用户目录、归档恢复和争议审查。审查记录保持归属或需人工恢复，均不自动转移身份。供应商字段/帮助/方式描述随中英文界面变化；目录/凭据的安全约束由Core校验。

C 端通过 `@mosaic-base/auth-sdk` 或 `@mosaic-base/auth-ui` 消费项目的 realmKey；公开按钮预览使用实际 public-config，不靠后台示例数据。原生用户名只接受字母、数字与下划线。外部供应商的真实授权、邮件和短信需实际部署与供应商配置，不能以本地验收替代。

## 动态应用与嵌入

目录树按入口权限过滤，直达 `/embed/{key}` 另行检查。主会话不下发给子应用；服务限定的短期身份由握手传递，语言和主题实时同步。第二/第三方应用运行于 opaque sandbox，管理 API 显式携带 Bearer，资产与 API 使用相对 `/admin/{scope}/` 地址。服务停用后代理重新自省并拒绝请求。

Gateway 根路径必须保留尾斜杠。Next 配置跳过自动斜杠跳转，避免把 `/admin/{scope}/` 的 Cookie 作用域和子应用相对资源路径破坏。

接入协议见 [admin-embed](../admin-embed/README.md)，真实后端示例见 [mosaic-service](../../examples/mosaic-service/README.md)。

隔离验收命令：

```sh
MOSAIC_ACCEPTANCE_PHASE=embed MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

生产模式先构建独立 Next 输出目录，再启动测试服务；证据写入系统临时目录。省略 PRODUCTION 使用开发服务器；每次运行检测页面异常与水合错误，不复用用户库。

真实工作区的中英文、控件使用与后续检查见 [界面审计](../../docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md)。新增界面文案后运行 `pnpm check:admin-ui`；界面语言与内容语言分开。

## Setup 独立验收

Core 正式入口在监听前执行现有 TypeORM 迁移，生成结构不会标记实例已安装。只有 Setup 事务完成后才记录安装状态；重复请求返回冲突，已有实例不允许再次创建管理员。

安装和登录页在未登录时可用官方 Select 切换中英文，不依赖 CMS 或当前账号。Setup 确认密码只用于界面，口令原样送往 Core，可选姓名/邮箱留空时省略；失败保留非敏感输入并清理口令。

```sh
pnpm --filter @mosaic-base/core build
mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:setup
```

该命令启动 production Core 和 production 后台，使用临时 SQLite/local 目录及随机秘密，默认无 Redis。后台在不包含私有 env 的临时目录中构建；验证正常登录、失败后实际浏览器计算、挑战单次使用/重启、双语和主题。完成后清理进程、秘密和数据库；失败时保留的私有 runtime 目录仅供排查，结束后应清理。此模块验收不替代平台三镜像 Docker/Compose 部署验收。

## 个人账户

`GET/PUT /api/me` 只读写当前主体的安全资料；更新仅允许 fullName/email/phoneNum，不接受用户ID、角色、状态或凭据字段。`POST /api/me/password` 校验旧口令，新口令至少8个字符、最多72个UTF-8字节且原样传递；成功撤销旧身份、清除当前Cookie并要求登录。Core版本化迁移保留现有账号，无sid旧管理身份需要重新登录。

```sh
MOSAIC_ACCEPTANCE_PHASE=account MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

这是管理员自身的维护能力，不加入面向C端用户的AuthSDK。当前退出只撤销当前sid；个人页面“退出全部设备”撤销本账号全部已有管理身份。受控服务器密码恢复通过部署者权限执行，并只授予限时改密会话。

## 运营账号与权限

`/users` 创建账号使用5–20字符标识和8–72字符初始口令，姓名/联系方式可留空。编辑时读取现有角色，资料更新不隐式清空角色；取消勾选后对应授权消失。用户目录的读取不要求角色目录读取权限，无法读取角色目录的操作者只修改资料。

创建运营账号的Core接口`POST /register`要求`platform:user:write`，不用于C端注册；C端注册由AuthSDK消费已发布认证方式。普通管理员不能给自己新增角色或修改自己所属角色的权限。当前账号不能删除、停用或管理重置自身密码，超管不能被普通管理员修改；自主改密使用个人中心。

重置密码先确认，再返回32字符随机临时口令，只在本次弹窗显示，可复制或手动选取。旧密码和旧管理员身份失效，提示持有人登录后自主改密；这不等于系统强制单次使用。Core操作日志不保存该响应。停用/重新启用递增凭据版本，旧JWT不会恢复。

```sh
MOSAIC_ACCEPTANCE_PHASE=users MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

命令在临时SQLite上操作真实账号/角色，使用独立浏览器登录，并通过实际AuthSDK验证C端用户的详情、停用和重新登录。截图屏蔽临时口令。

## 内容发布

文章首次直接发布后进入实际ID编辑页。保存、发布、译文和分类请求失败会显示错误并解除忙碌，保留输入；写入期间其它写操作互斥。分类直接使用应用内官方Card/Table，不再复用演示表格封装。

“授权预览”先保存当前正文、slug和分类，再签发该文章ID的短期能力并打开Portal的`/{language}/preview/{id}`；API为`/api/public/articles/preview/{id}?token=...&language=...`。预览需要内容写权限，页面不被索引；缺少、过期或文章不匹配的身份被拒绝。只改草稿不会改变公开的URL、正文和译文列表，必须再次发布才对访客生效。

```sh
MOSAIC_ACCEPTANCE_PHASE=content MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

该验收启动独立Core、后台和Portal；页面消费真实SDK，检查v1/v2、授权预览、语言隔离、失败重试、只读及360/768px。当前不提供完整历史版本恢复或定时发布产品流程。

## 媒体

`/media` 明确选择公开或私有上传，默认私有。拥有者通过认证ID地址预览、复制和打开；文章和站点选择器只可选公开图片。上传/删除/选择器失败可恢复；已引用文件拒绝删除。存储路径、访问和SDK消费见[媒体指南](../../docs/MEDIA.md)。

```sh
MOSAIC_ACCEPTANCE_PHASE=media MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

先构建Core与client-sdk。验收使用临时SQLite/local目录，检查真实对象字节、权限、匿名文章图片及完整Core重启；不写体验库，不等于Docker卷重建或云存储验收。音视频生成案例需要本机ffmpeg。

## 通用站点配置

`/site` 管理通用品牌、按语言文案/SEO和启用/默认语言；保存、回退、权限与公开API/SDK见[站点指南](../../docs/SITE_CONFIGURATION.md)。隔离验收使用 `MOSAIC_ACCEPTANCE_PHASE=site`，其余构建/production参数与媒体验收相同；包含真实SDK和匿名Portal页面回读。

## 多语言词条

`/i18n` 的人工管理、回导、权限、超时/重试与SSR/CSR消费见[词条指南](../../docs/TRANSLATIONS.md)。专用隔离验收使用 `MOSAIC_ACCEPTANCE_PHASE=i18n` 和既有compiled/production参数；同时验证后台真实写入、SDK及Portal独立SSR/CSR。AI翻译暂不接入。

当前认证集成验收使用 `MOSAIC_ACCEPTANCE_PHASE=auth` 和既有compiled/production参数，启动临时真实Better Auth与Portal，包含策略/争议、只写凭据、设置冲突、重启、Callback复制、实际登录和吊销。Scope及限制见[认证验收](../../docs/AUTH_ACCEPTANCE.md)；测试需要已构建Core、共享契约、AuthSDK和供应商浏览器资产。运行Next构建/验收时串行执行，避免生成配置快照相互恢复；不同输出目录保护正在使用的服务。

独立持久化应用与页面/API/管理接入见[应用指南](../../docs/APPLICATIONS.md)和[Mosaic Notes](../../examples/mosaic-notes/README.md)；`app`验收阶段使用独立平台与应用SQLite，不写体验数据。
