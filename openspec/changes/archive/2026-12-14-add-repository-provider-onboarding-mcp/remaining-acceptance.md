# 仓库供应商验收收尾

当前交付范围为 GitHub 与 Gitea 私有仓库，经 Mosaic MCP 接入和管理，由 Coolify 构建并经审批发布到 Portal。GitHub 已在 Morphix dev 验证，Gitea 已在本地隔离环境使用真实供应商验证。两个链路均覆盖拉取授权、生效版本和撤权后的部署拒绝。三个已发布的变更已归档，原验收清单保留当时的勾选状态。详见[接入验收记录](verification.md)。

| 原验收项 | 当前证据与后续安排 |
| --- | --- |
| 9.1 GitHub | 最终 dev 镜像通过新 App 创建、安装、私有仓部署、暂停与恢复。回调重放和 Administration 权限降级已在较早候选实测；回调或权限逻辑变更时复验。 |
| 9.2 Gitea | 已通过受保护 token 接入、只读 Deploy Key、Coolify 构建、SHA 回读、Portal 审批和撤权阻断。见[真实回执](gitea-coolify-local-evidence.json)。 |
| 9.4 Coolify | 隔离 Target 的登记、探测、启用及 Gitea 部署回读已通过。GitLab 部署回读随 GitLab 验收执行；Target 接管策略变更时复验既有 Target 的拒绝接管。 |
| 9.5 OAuth、权限与审计 | OAuth 或权限边界变更时，以隔离账号复验 operator 对 `operatorIds`、Target 和连接级操作的限制，并核对撤权、429、`retryAfter`、`requestId` 和回执脱敏。 |
| 9.3 GitLab | 最后单独安排真机验收，由项目任务 `e0a439f7-92fc-4284-b574-7ee18542716a` 跟踪。原验收范围包括用户、组、子组、权限、分页、指定 SHA、部署回读与清理。 |
