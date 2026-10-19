# SDK 接入入口

产品名称为Mosaic Base，自有包名统一使用`@mosaic-base/*`。包名与SDK导出/运行协议分开：现有Optimus类/工厂名仍按真实导出使用，剩余迁移见[技术标识](NAMING.md)。当前以本仓库workspace和实际构建制品为接入来源，不能假设目标版本已发布到公共npm。仓库外应用与package通过[开发kit](DEVELOPER_KIT.md)独立安装、构建和部署，不借用平台源码或node_modules。

仓库外安装可使用[开发kit](DEVELOPER_KIT.md)。其首批内部闭包包含Shell、AuthSDK/AuthUI、ClientSDK、ServerSDK、admin-embed以及brand/site-contract/permission；platform-client不在该首批闭包。生成业务SDK和第二个Next消费者具有独立构建与实际容器/MF验收，范围见开发kit交付矩阵。

| 能力 | 包与当前用法 | 调用环境 |
| --- | --- | --- |
| 站点、已发布文章、集合/动态内容、词条和HTTP | [client-sdk](../packages/client-sdk/README.md) | 浏览器或公开SSR；不包含Auth客户端 |
| 登录配置、会话与认证事务 | [auth-sdk](../packages/auth-sdk/README.md) | 浏览器客户端或每请求创建的服务端客户端 |
| React登录面板与上下文 | [auth-ui](../packages/auth-ui/README.md) | React；依赖独立AuthSDK |
| 服务身份、自省、内部服务调用 | [server-sdk](../packages/server-sdk/README.md) | Node服务端，服务专属派生密钥不进入浏览器 |
| 用户委托文件上传、短链、环境读取 | [platform-client](../packages/platform-client/README.md) | Node服务端；身份要求以对应API为准，不用服务身份代替用户身份 |
| 受控管理页握手、上下文与身份续期 | [admin-embed](../packages/admin-embed/README.md) | 管理子应用浏览器页面；不是C端身份协议 |

Mosaic Shell按[架构](../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md)和[设计](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)提供MF运行SDK。已交付基础、配置与认证接线见本页Shell入口，独立参考站点已通过当前应用映射消费站点、文章、词条与 Auth MF，Portal 只负责服务端接入。

业务运行统一通过Shell当前映射取得领域SDK；表中的workspace包用于组织生产端实现、类型及适配，不构成另一套静态默认客户端回退。

## 构建与验证

文章的管理写协议、冲突处理和固定快照预览见[内容指南](CONTENT.md)；公开ArticleSDK仍只读已发布投影。

文件业务通过现有媒体API与用户委托上传接口访问，无需按RustFS、R2、Supabase、AWS S3或TOS引入浏览器存储SDK。连接、凭据和上传用途规则由Core管理，公开/私有与文章引用规则保持平台统一。`platform-client.uploadFile`显式重试复用同一`uploadId`，只接受实际用户身份；返回确认后的连接身份和认证`contentUrl`，私有字节由`downloadFile`读取。调用方不提交厂商、桶或物理对象键；变量、服务边界和云端待验范围见[文件存储](STORAGE.md)。

使用仓库锁定的Node/pnpm，安装依赖后构建需要的包及其workspace依赖。完整命令与环境区分位于Portal的`/docs/sdk`；现有包的README及导出类型描述精确接口。[参考站点](../packages/mosaic-site/README.md)展示真实消费，[应用接入](APPLICATIONS.md)说明已交付扩展边界。

公开SSR使用绝对API地址，不向共享客户端放入用户Cookie/Authorization。浏览器使用同源`/api`。ServerAuthSDK按请求创建，服务端密钥只在受保护进程环境中使用。

```sh
pnpm --filter @mosaic-base/reference-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/reference-site check:doc-examples
pnpm --filter @mosaic-base/reference-site test:documentation
```

第一条命令只编译共享示例，不需启动Core。第二条命令编译[文档共享代码](../packages/mosaic-site/src/components/docs/examples.ts)并运行适用的公开API/匿名会话读取，需要隔离 Core 及该应用的显式服务身份配置。第三条检查实际双语文档、目录、搜索、SSR/CSR和窄屏/主题，需要Portal及Core已启动；这些检查不执行真实云授权、短信/邮件投递或任意业务写入。

## 文案与运行规则

- 公开文档内容、侧栏、搜索与页内目录共用[双语目录](../packages/mosaic-site/src/components/docs/content.ts)。新增页面要同步该目录，不另维护虚假搜索数据。
- 文档默认英文，通过`?locale=zh-CN`或`?locale=en-US`选择；文档语言与文章/站点语言配置分别管理。
- 文章和站点SDK只合并在途读取；词条SDK默认TTL60秒。后台保存不自动向所有已打开应用推送，详见[词条指南](TRANSLATIONS.md)。
- 文档覆盖已交付Shell/MF、Zone/Notes用户流程与Skill；仓库外制品/部署使用开发kit；公共npm发布与本地制品交付分别管理。

## Shell / MF 接入

独立[Mosaic Shell](../packages/shell/README.md)及[最小Next消费者](../examples/mosaic-shell/README.md)提供基础宿主、分端MF、结构化HTTP/storage和真实词条。P2后台登记/应用映射与正式bootstrap已接通，管理权限、Node服务授权/owner和公开投影分别校验。业务通过能力名称取得SDK，React使用预加载/useSdk，示例包含真实SSR/CSR。

当前参考站点与 Portal 的职责已分离，部署及完整能力验收按[T16任务](../openspec/changes/archive/2026-10-17-headless-capability-foundation/tasks.md)推进。领域SDK须注入HTTP契约，基础HTTP无固定认证刷新；Auth MF支持真实平台登录、请求级SSR、可写边界续期、退出与身份范围重建，AuthUI显式接收所选实例。独立参考站点已验证 SSR、内容、媒体、文档和跨标签页退出；Notes Zone 用户流程也已通过独立验收，标准生产组合见[自部署指南](SELF_HOSTING.md)，仓库外交付使用开发kit，公网与额外云端组合仍单独验证。

独立[Notes参考](../examples/mosaic-notes/README.md#select-the-shell-and-mf-capabilities)提供业务自有`notes.personal` MF、类型补充和用户CRUD消费；browser明确带同源凭据，Node按请求传递access Cookie，后端独立验证项目/用户归属。新增领域能力不要求修改Shell或Core业务路由。

管理员登录/恢复与 C 端 AuthSDK 的 Realm 会话不同。后台主身份有独立服务端 sid，embed 短期委托绑定父会话；父会话退出或凭据版本变化后，Core 自省拒绝旧委托。业务 SDK 不接收管理员主 Cookie/Token，受限恢复身份也不能获得委托。第三方 SDK 的自省缓存按其 TTL 感知撤销，见[管理员会话指南](ADMIN_LOGIN.md)。
