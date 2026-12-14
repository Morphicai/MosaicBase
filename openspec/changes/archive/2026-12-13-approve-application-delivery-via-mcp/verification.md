# 验证记录

2026-12-13，Morphix dev Core/Admin 切换到 `2b4f650d-explicit-origins-410d3fa19036`。两端健康，无新增数据库迁移。备份 `<internal evidence path>` 包含此前镜像覆盖、数据库和 JWKS，清单已校验。回滚可以恢复备份中的 Compose 覆盖并只重建 Core/Admin。

- 本地通过 14 套定向 Core 测试共 172 项、两端类型检查、文档和 diff 校验。主会话复跑 OAuth 与 MCP 生命周期两套共 41 项通过。宽范围测试在 Supabase 表单和文章发布夹具处失败后停止，本次不以其作为全库通过证据。
- 已有 Morphix dev 部署写授权可以读取 `deploy_get_approval_candidate`，工具列表中无两项审批操作。经浏览器再次同意同一客户端的新 `platform:deploy:approve` scope，确认两项审批工具都可发现。
- 线上选用现有 `morphix-marketing` 应用 `4/default/Target 1` 的部署 `10`。当时集成待审，Portal 已批准。先用错误摘要提交，确认 `STALE_DEPLOYMENT_APPROVAL`，状态仍待审。使用读取回来的候选批准后，集成回读为 `approved`，Portal 仍是已批准的部署 `10`。没有触发重发。首页、营销页与 Blog 返回 200。
- Portal 候选批准、版本漂移、实时权限撤销和保护旧路由通过本地隔离回归。线上营销候选已经批准，因此未另建公开测试服务或重新批准该路由。
- 通过 Trellis 为项目工作区登记同一个 Morphix dev MCP 地址，未部署新的 MCP 服务。Pi 原生工作区配置需要使用者信任该工作区；上述线上验收复用本机已有 OAuth 客户端并重新授权审批 scope。
