# Mosaic Base 品牌

对外产品名称为 **Mosaic Base**，短名 **Mosaic**，产品独立运营。CMS是首个内置内容应用，不追加到产品名；Morphix Foundation可作为共享技术基础。

产品描述：**Self-hosted application platform / 可自部署的应用平台**。平台统一身份、权限与服务接入，内置内容管理；原生Auth Core独立部署、完整module微前端与应用市场按路线图推进，不作为首版已交付能力宣传。

## 名称与部署者品牌

产品常量与图形来源在[品牌包](../packages/brand/src/index.ts)。自有包统一使用@mosaic-base/*，根项目名mosaic-base。后台包@mosaic-base/admin、Core包@mosaic-base/core、Portal包@mosaic-base/portal，旧后台为@mosaic-base/legacy-admin；实际源码目录保持原路径。

站点名称、Logo、描述、SEO和语言来自通用站点配置，导航/页脚布局由应用维护。新安装默认产品品牌，已有自定义配置不自动覆盖；网站、图标和安装清单优先使用部署者设置。

## 命名迁移约定

| 层 | 当前或目标命名 | 实施边界 |
| --- | --- | --- |
| 产品显示名 | Mosaic Base / Mosaic | 产品与默认视觉品牌已采用；旧启动页等剩余文案见技术命名清单 |
| 自有包 | @mosaic-base/* | 已统一实际清单、导入、依赖、包选择器及锁文件，不保留旧scope委托包；公共npm发布另验 |
| 根项目 | mosaic-base | package.json的实际名称；Git仓库与源码目录不随包名自动改变 |
| CLI | 目标mosaic | CLI包已是@mosaic-base/cli，当前bin和根命令仍为optimus，命令迁移单独闭环 |
| SDK导出 | 目标Mosaic前缀 | 包导入路径已改，现有Optimus类/工厂名尚保留，需与调用方和示例一起迁移 |
| 环境变量/请求头 | 目标MOSAIC_* / x-mosaic-* | 新配置已采用；存量OPTIMUS_*及协议仍须沿注入、签名、验证和代理链迁移 |
| 数据与身份 | 表继续op_* | Cookie、服务key、audience、issuer、salt和状态目录单独定义影响，不因包改名重置数据或秘密 |
| C端基座 | Mosaic Shell | 独立前端基座及MF提供/组装模块名，工程/包已创建（`@mosaic-base/shell`）；服务端入口称Portal / Web Gateway，整体产品仍为Mosaic Base |
| Foundation / 保留名 | Foundation独立；Morphix Shell保留 | 不将Morphix Shell作为当前产品或外壳名 |

剩余Optimus位置、目标名和验收顺序见[包名与技术标识](NAMING.md)。新增包直接使用@mosaic-base/*，新增配置与消息协议用Mosaic短名；引用现有接口时使用真实导出，不创建旧名委托层。冻结历史保留原始名称与版本语义。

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
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/brand assets
```

生成器从 `BRAND_MARK` 导出纯色、黑白 SVG、组合字标、PNG 和包含 16/32/48px 的 ICO，并同步官网、旧后台和 `mosaic-admin` 的默认图标及旧后台 manifest 主色。修改几何或颜色后重新构建品牌包并生成资产，不分别手工编辑各应用的 favicon。

Next 的默认 favicon 与 Apple touch icon 由 public 目录及站点元信息提供；不保留独立的旧 App Router 图标文件，以免与部署者品牌配置冲突。

历史设计探索和[旧层叠变体快照](../packages/brand/design/mosaic-retained-variants/README.md)保留用于追溯，不作为当前品牌。正式资产生成不覆盖这些设计目录；旧间距对照生成器以其保存的 B2 快照为基准，与当前品牌几何隔离。

Logo几何与技术标识独立维护；包名已统一，其余命令、配置、协议与身份迁移按上述命名边界和验收处理。
