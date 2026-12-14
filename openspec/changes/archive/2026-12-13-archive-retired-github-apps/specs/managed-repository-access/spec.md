## ADDED Requirements

### Requirement: 超级管理员可以清理闲置的 GitHub App 记录

仓库管理 SHALL 提供带确认的本地归档操作。服务器 SHALL 校验会话角色、接入状态以及连接引用，并保留操作审计。

#### Scenario: 清理无引用的 GitHub App 记录

- **WHEN** 超级管理员确认清理已结束的接入流程，或已停用且没有仓库绑定、代码源和有效拉取授权的 GitHub App 连接
- **THEN** 对应记录从日常列表和选择器移除
- **AND** GitHub 安装及供应商部署资源维持当前状态

#### Scenario: 拒绝清理使用中的连接

- **WHEN** 请求清理有效接入流程、启用的连接或仍有管理引用的连接
- **THEN** 服务器拒绝该操作并维持现有连接
