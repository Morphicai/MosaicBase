# 验收

2026-10-11，基于 0545075 暂停 partner-service / marketing-service / order-service 的平台接入，不把旧构建或示例服务的验收当成三个业务闭环。模板 revision 为 2026-10-11.3，种子仍为 10 表、87 行；本次移除的是此前启动阶段自动生成的登记。

## 代码与自动化

- 当前 Builtin_Subapp 清单为空，配置服务地址也不会自动登记；SQL 引导中的三条服务登记移除。后台不保留这三项的特例菜单文案，其他显式登记的应用继续显示其目录标题。
- Core 5 个定向套件 64 项通过：真实 SQLite 迁移、精确 key 删除、自定义同前缀服务和子节点保留、业务内容与授权保留、重复运行及重启不回填、可达业务地址也不进入 Setup、新安装和通用接入。
- 通用接入属性测试 2 个套件 3 项通过，使用显式 audit fixture 继续覆盖登记/安装协议，避免默认清单为空后出现空断言。
- 后台 BFF 15 项通过；端口检查 5 项通过，源码端口槽位保留，不要求延期业务默认登记。seed fixture、权限码/目录、后台组件/词条审计通过。
- Core 生产构建通过。后台生产模式浏览器 32 项通过，含中英菜单与服务目录无三项业务、签发入口 404、Core Gateway 的旧管理/API 路由 404、旧 embed 页无 iframe，以及内容、词条 SDK 文档、只读权限和移动布局回归。

最终浏览器证据为本机临时目录 `/var/folders/l3/5z51vwgj77v4g1clkhzqhxgc0000gn/T/mosaic-foundations-cigLSF/`，含 `result.json` 与页面截图。复现使用 `MOSAIC_ACCEPTANCE_PHASE=ui MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs`（先构建 Core）。

SDK 文档页最初在文本尚未显示时立即读取，得到空文本；改为 Playwright 对实际文案的等待断言后完整验收通过，没有改变产品内容或忽略错误。

## 当前体验库

通过生产 TypeORM CLI 执行 DeferBusinessSubapps1791690000000，移除 `packages/optimus-api/data/optimus-api.sqlite` 中三条登记；本机没有对应 manifest 历史或需要提升的子节点。迁移前后 44 张业务表与允许变化后的 SHA-256 对照全部一致。角色授权、身份和凭据、文章/译文、媒体、站点与字典均保持完整；各独立业务库未修改。

Core 重启后登记仍为 0，Setup 状态接口 200；`/admin/partner/`、`/admin/marketing/`、`/admin/order/` 和对应 `/api/{scope}/health` 均为 404。

后台独立生产构建与类型检查通过，体验入口更新为 `.next/deferred-business-delivery` 产物。测试和构建临时修改的 Next 生成文件已恢复。

更新后的后台 `/api/health`、`/api/setup/status`、`/login` 均返回 200，文档引用与 69 项正式规范检查通过。

## 边界

三项业务源码与既有功能保留，但暂不开放。完成各自的业务、界面与真实集成验收后再显式登记。MySQL/PostgreSQL 未在此轮运行真实升级；当前迁移验证为 SQLite。AI 翻译、备份、真实支付和整版公网发布不在此变更内。
