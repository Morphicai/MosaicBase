# 验收

2026-10-11，基于 d741d53 更新英文初始化模板。模板 revision 为 2026-10-11.2，10 表、87 行；稳定身份/服务 key、权限码及双语文章标识不变。

## 自动化

| 检查 | 结果与范围 |
| --- | --- |
| Core 6 个定向套件 | 34 项通过；种子清单、Auth baseline、真实 SQLite 标签升级、自定义值保留与重复执行、Setup 并发初始化、站点 HTTP/契约 |
| Portal | 207 项通过；新安装默认英文、配置失败回退英文；已有配置的中文默认仍遵从配置 |
| 后台 BFF | 15 项通过 |
| 旧后台种子 fixture | 5 项通过，角色名称同步为英文，72 条角色授权保持原集合 |
| 浏览器 | 31 项通过；独立 SQLite + 真实 Core + 后台生产构建 + Portal 开发服务，Setup/登录、英文默认角色与姓名、标准菜单中英文切换、公开配置、双语文章 API 与真实详情页、词条 SDK 文档与权限边界 |
| 静态检查 | seed fixture 同步、权限码与目录对账、后台官方组件/本地词条审计通过 |

浏览器证据位于本机临时目录 `/var/folders/l3/5z51vwgj77v4g1clkhzqhxgc0000gn/T/mosaic-foundations-rSj4TF/`，含 `result.json`、后台截图与 `welcome-zh-CN.png` / `welcome-en-US.png`。目录不是仓库持久资产；可用 `MOSAIC_ACCEPTANCE_PHASE=ui MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs` 重跑（先构建 Core）。

## 本地体验库升级

短暂停止 Core 后，通过 TypeORM CLI 使用 `dist/ormconfig` 执行 EnglishBootstrapLabels1791680000000。源码版 CLI 启动过慢，停止后使用已构建的同一 migration，不更改连接解析或迁移机制。

在 `packages/optimus-api/data/optimus-api.sqlite` 中更新 17 个默认显示字段：3 个角色的名称/备注、首个管理员姓名、默认身份目录/入口名称、5 个已登记服务名称和 3 个应用菜单标题。业务服务现有自定义/占位名称不满足旧默认值谓词，保留原值。

迁移前生成预期字段变更后的逐表 SHA-256，迁移后在启动 Core 前对照：44 张业务表全部符合预期，其他行/列完整保留。文章、版本、词条、自定义站点、身份数据、密码、授权均未改写；只有 migrations 表正常新增执行记录。

当前体验库已有的默认语言 zh-CN 保留。实际公开站点与中英文欢迎文章请求均为 200，中文正文包含“主要能力”，英文正文包含“Key Features”，两版互不覆盖。

共享站点契约、Core 和后台生产构建，以及后台类型检查通过。体验 Core 使用更新后的生产产物；后台使用独立 `.next/english-bootstrap-delivery` 构建，Portal 保持当前开发入口。临时测试/构建改动的 Next 生成文件已恢复，没有把测试输出目录写入源代码配置。

更新后后台 `/api/health`、`/api/setup/status`、`/login` 均为 200；Portal `/` 遵从已有配置跳转 `/zh-CN`，两种语言的欢迎文章页面均为 200。

## 验证边界

此变更不翻译业务内容，不调整 UI 的初始界面语言，不迁移包名或协议标识。MySQL/PostgreSQL 使用引擎对应占位符和列转义，未在此轮运行真实数据库升级；记录中的数据库验证为 SQLite。生产 Core 构建通过不代表 API 全库测试类型检查已通过。可选 L2 服务未启动不影响基础种子验收，也不表示各业务已验收。
