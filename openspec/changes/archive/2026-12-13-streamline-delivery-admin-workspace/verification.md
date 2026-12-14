# Morphix dev 验收

2026-12-13 发布共享镜像 `mosaic-base/mosaic:2b4f650d-delivery-workspace-d0d8f45e7033`，镜像 ID `sha256:7d8f96393729b242f84a98ca4078f8ad1599f738c61d185d897962298dc056a6`。发布前的配置和数据库备份位于 `<internal evidence path>`，已通过 `pg_restore -l` 和 SHA-256 清单校验。源码快照的校验和为 `/tmp/mosaic-delivery-workspace.xuqJd1/source.sha256`。

## 本地验证

| 范围 | 结果 |
| --- | --- |
| Core：`deploy`、`mcp`、`service-ops`、`migrations` | 96 个套件、716 项测试通过 |
| Core 生产源码类型检查（`tsconfig.build.json`） | 通过 |
| Admin 测试与 `tsc --noEmit` | 105 项通过 |
| `pnpm check:docs`、`openspec validate --specs --strict`、`git diff --check` | 通过 |
| 发布镜像内的 Admin（隔离夹具） | 渲染「应用管理」导航、显示名称与「管理来源」入口、部署目标「改名」、仓库页的编辑连接、更新凭据和「返回注册应用」；站外 `returnTo` 被忽略 |
| 发布镜像内的 Core（UID 1000） | 新迁移、改名、显示名称、声明同步和来源编辑路由可加载 |

`pnpm check:admin-ui` 仍报告 `content-models`、文章编辑器等既有页面的问题，本次改动的文件没有新增发现。

## Morphix dev

- 迁移 `ApplicationDisplayNameOverride1798200000000` 已执行一次，`op_deployable_app.display_name_override` 存在且全部为空。
- 六个服务在镜像上健康，首页、`/api/health`、`/marketing`、`/marketing/site.css`、`/blog`、`/blog/1` 和 Admin 登录页均返回 200；服务目录路由与发布前一致。
- MCP 回读：正式连接 `morphicai-org` 可见；应用 `4` 显示名称仍为 `Mosaic Base`，部署 `13` 健康且已审批。
- 唯一的部署目标 `1` 名称与状态未变。

## 未覆盖

- dev 上没有用管理员会话实际修改显示名称或给目标改名，这两项只有单元测试和镜像内渲染验证。
- 部署前核对、同步后部署和注册引导依赖浏览器交互，未做真实浏览器验收。
- 发布后 dev 根分区剩余约 592MB。
