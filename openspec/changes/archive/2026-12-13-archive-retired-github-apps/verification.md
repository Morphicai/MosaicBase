# Morphix dev 验收

Admin 的 GitHub App 列表为已取消、已过期、已停用或撤销且无绑定仓库的记录提供「清理记录」。操作确认显示记录名称。Core 复核管理员权限和连接引用，拒绝活动流程、启用的连接、仓库绑定、代码源或有效拉取授权。通过 API 归档时记录审计事件。

2026-12-13，Morphix dev 发布到 `mosaic-base/mosaic:2b4f650d-github-archive-8780816d57b8`。验证过的 PostgreSQL 和部署配置备份位于 `<internal evidence path>`。

用户指定的两条线上记录已在备份和回滚演练后通过精确事务归档。事务仅更新 Onboarding Flow 的状态、版本和归档时间。

| 记录 | 结果 |
| --- | --- |
| `morphix-ai · Morphicai` | 已取消的流程已归档 |
| `morphix-dev-d2edd8 · morphix-e2e` | 无绑定仓库的停用连接已归档 |
| `morphicai-org · Morphicai` | 保持 READY，在 MCP 连接列表可见 |

MCP 已复查停用测试连接退出列表。正式营销仍使用健康部署 13，集成与 Portal 审批均为 approved。实测首页、营销页及样式、Blog 及文章和 Admin 登录页返回 200。Coolify Target 1 与外部 GitHub 安装使用原有记录。

验证通过 Core 66 项测试、Admin 94 项测试和类型检查。发布镜像的隔离测试确认两个合格记录显示清理控件，普通操作者和跨站请求无法归档，同源超级管理员请求可调用归档接口。
