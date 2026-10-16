# Mosaic Base 品牌

对外产品名称已确定为 **Mosaic Base**，对外短名是 **Mosaic**。CMS 是内置内容应用，不是产品名称后缀。产品独立运营、采用独立视觉标识；Morphix Foundation 可作为共享技术基础。

产品描述：**Self-hosted application platform / 可自部署的应用平台**。

产品介绍：可自部署的应用平台，统一身份、权限与服务接入，内置内容管理。原生 Auth Core 独立部署、完整 module 微前端与应用市场仍按平台路线图推进，不作为首版已交付能力宣传。

## 名称与部署者品牌

产品名称与图形来源在 [品牌包](../packages/brand/src/index.ts)。产品常量与默认文案已采用 Mosaic Base / Mosaic；新后台包为 `@mosaic-base/admin`，新增配置与会话标识使用 Mosaic。现有共享包仍引用其真实的 `@optimus/*` 名称，旧 CLI、变量和协议尚未批量迁移，留到本轮功能交付后统一处理。公开 CLI 目标为 `mosaic`，数据库表保持 `op_*`。

站点的名称、Logo、导航、页脚和元信息来自站点配置。新安装默认使用产品品牌；已保存的配置不自动覆盖。部署者保存自有名称与 Logo 后，网站、浏览器图标和安装清单使用其配置。

## 命名迁移约定

以下区分已确定的品牌与技术标识目标、仍需实施的迁移。包 scope 与仓库/镜像名称属于后续分析结果，尚未注册或改名：

| 层 | 目标命名 | 说明 |
| --- | --- | --- |
| 产品显示名 | `Mosaic Base` | 官网、后台、登录、元信息、README、发布资产 |
| Foundation | `morphix-foundation` | 可共享的技术基础，不是本产品名，也不是本产品 Logo 来源 |
| Portal/Admin 外壳 | 暂不命名 | 后续按真实拆分范围决定 |
| workspace 包 scope | `@mosaic-base/*` | 新私有后台包已采用；旧包批量改名尚未实施，公开发布前确认账号权限 |
| 根项目 / 仓库 / 镜像 | 候选 `mosaic-base` | 后续统一确认具体路径；独立于 CLI 命令 |
| CLI | `mosaic` | 已确定命令目标；npm 包名与 bin 命令分开，尚未改动 |
| 环境变量 | `MOSAIC_*` | 新后台配置已采用；已有 `OPTIMUS_*` 配置后续统一迁移 |
| HTTP headers | `x-mosaic-*` | 替换 `x-optimus-*`；与包迁移作为协议变更单独验收 |
| 数据库表 | 保留 `op_*` | 既有数据库结构，不因产品改名而改表 |

现阶段采用“新增优先、存量后迁移”：新应用目录使用 `mosaic-*`，新私有 workspace 包优先使用 `@mosaic-base/*`，新增配置使用 `MOSAIC_*`，新增产品协议标识使用 `x-mosaic-*`。引用已有共享包时使用其当前真实包名，不创建名称委托层。当前已有包名和协议不作为新后台的改动范围。

`@optimus/*` 的统一迁移在本轮功能交付后安排，覆盖现有包、导入、lockfile、CLI、变量、协议、文档和测试。迁移前建立独立 OpenSpec 并核对全仓引用；不添加旧 scope 委托包。公开发布新 scope 前确认账号权限。

### 技术标识迁移边界

公开命令与配置使用短名，npm 包名和命令名称彼此独立。CLI 可以由 `@mosaic-base/cli` 包提供 `mosaic` 命令，不需要发布无 scope 的 `mosaic` 包。

| 现有标识 | 目标 | 需同步核对 |
| --- | --- | --- |
| `optimus` CLI 与 `bin/optimus.mjs` | `mosaic` 与对应 bin 入口 | 根脚本、CLI package.json 的 bin、帮助输出、状态目录、示例与测试 |
| `OPTIMUS_API_URL` / `OPTIMUS_GATEWAY_URL` | `MOSAIC_API_URL` / `MOSAIC_GATEWAY_URL` | 启动脚本、配置来源、Docker、SDK 与页面服务；密钥值保持不变 |
| `NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY` | `NEXT_PUBLIC_MOSAIC_AUTH_REALM_KEY` | 浏览器构建变量与 SSR 消费方，保留框架的公开变量前缀 |
| `x-optimus-*` | `x-mosaic-*` | Gateway、签名生成与验证、代理透传、CORS 和跨服务调用 |
| `@optimus/*`、`OptimusClientSDK` 等导出 | 待命名迁移统一处理 | package manifest、imports、构建解析、锁文件、调用方与正式接口文档 |

上述存量技术标识尚未统一迁移；新后台已使用 `@mosaic-base/admin` 与 `MOSAIC_*`。迁移旧代码时按依赖与调用链处理，不用简单全局替换；账号、Cookie/会话、服务目录 key、签名与外部集成另行核对，数据库表保持 `op_*`。Foundation 的现有包名保持独立。`Morphix Shell` 暂不作为 Portal/Admin 的名称。

## Logo

当前主 Logo 为 **A：三块俯视图、左宽右窄、横向底座**。上方两个模块宽度约为 6:4，下方完整底座占图形高度的 37.5%。模块组合呼应 Mosaic，底座呼应 Base；图形不对应运行时的技术架构层数。

网站、新旧后台和浏览器图标统一采用 A。主色为纯色紫色 `#7973E8`，浅色与深色背景使用相同轮廓和主色；单色印刷或特殊背景使用黑色、白色版本。字标为 `Mosaic Base`，紧凑场景可显示 `Mosaic`。

图形由三个圆角矩形组成，使用 `512×512` 画布：左上模块为 `(64,64,224,224)`，右上模块为 `(304,64,144,224)`，底座为 `(64,304,384,144)`；圆角半径均为 20，模块间距为 16，四边留白为 64。正式 SVG 以三个等价闭合路径表达，不加渐变、阴影或额外层叠，不拉伸或改变模块比例。

几何和颜色的唯一来源是品牌包中的 `BRAND_MARK`。官网、新旧后台使用同源 SVG，PNG、ICO 和安装图标从同一几何导出。部署者自己的站点 Logo 仍优先。

| 用途 | 资产 |
| --- | --- |
| 正式图形 | [紫色 SVG](../packages/brand/assets/mosaic-base-mark.svg)、[黑色 SVG](../packages/brand/assets/mosaic-base-mark-black.svg)、[白色 SVG](../packages/brand/assets/mosaic-base-mark-white.svg) |
| 组合字标 | [浅色背景](../packages/brand/assets/mosaic-base-wordmark.svg)、[深色背景](../packages/brand/assets/mosaic-base-wordmark-dark.svg) |
| 浏览器与安装图标 | [小尺寸 SVG](../packages/brand/assets/mosaic-base-mark-small.svg)、[ICO](../packages/brand/assets/mosaic-base.ico)、[32px PNG](../packages/brand/assets/mosaic-base-32.png)、[192px PNG](../packages/brand/assets/mosaic-base-192.png)、[512px PNG](../packages/brand/assets/mosaic-base-512.png) |
| 当前视觉预览 | [品牌预览页](../packages/brand/design/preview.html)、[预览图](../packages/brand/design/mosaic-base-approved.png)，包含浅深背景、黑白版本和实际尺寸 |

图形周围至少保留宽度 1/8 的空白，导出图内已有基础留白。16px 只使用图形，普通界面建议使用 24px 或更大尺寸。所有尺寸使用相同的 A 版几何，不另行改变比例；小尺寸 SVG 与标准 SVG 轮廓一致。字标 SVG 的文字可编辑，采用应用的系统字体栈；需要跨设备完全一致的印刷字形时另行转曲。

## 生成与维护

```sh
pnpm --filter @optimus/brand build
pnpm --filter @optimus/brand assets
```

生成器从 `BRAND_MARK` 导出纯色、黑白 SVG、组合字标、PNG 和包含 16/32/48px 的 ICO，并同步官网、旧后台和 `mosaic-admin` 的默认图标及旧后台 manifest 主色。修改几何或颜色后重新构建品牌包并生成资产，不分别手工编辑各应用的 favicon。

Next 的默认 favicon 与 Apple touch icon 由 public 目录及站点元信息提供；不保留独立的旧 App Router 图标文件，以免与部署者品牌配置冲突。

历史设计探索和[旧层叠变体快照](../packages/brand/design/mosaic-retained-variants/README.md)保留用于追溯，不作为当前品牌。正式资产生成不覆盖这些设计目录；旧间距对照生成器以其保存的 B2 快照为基准，与当前品牌几何隔离。

视觉品牌不改变工作区 scope、CLI、环境变量、请求头和数据库表名；技术命名迁移仍按前文约定独立处理。
