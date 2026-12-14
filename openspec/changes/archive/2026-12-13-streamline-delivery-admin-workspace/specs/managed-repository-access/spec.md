# Spec Delta

## MODIFIED Requirements

### Requirement: Manage and inspect repository state
Admin SHALL show authorized connections, repository state and application references, and observable pull grant status. 仓库页 SHALL 把仓库连接和托管仓库保持为两个独立区域，各自支持查看、新增、修改和移除，并沿用现有权限与引用检查。Operators SHALL only see and perform operations permitted in their Mosaic scope. 托管来源的内部名称 SHALL 不出现在普通应用和仓库界面。

#### Scenario: 在仓库连接区域管理连接

- **WHEN** 有权限的用户查看仓库连接区域
- **THEN** 可以新建 GitHub App、GitLab 或 Gitea 连接，查看连接状态，修改授权范围或操作员，更新凭据或重新授权，探测，停用或恢复
- **AND** 该区域只呈现连接及其状态，不混排已绑定的仓库

#### Scenario: 归档只适用于 GitHub App 连接

- **WHEN** 用户对已停用且没有仓库绑定、代码源和有效拉取授权的 GitHub App 连接选择清理记录
- **THEN** 该记录从列表和选择器移除，GitHub 安装保持不变

#### Scenario: Gitea 和 GitLab 连接不提供归档

- **WHEN** 用户查看 Gitea 或 GitLab 连接
- **THEN** 可以停用该连接，但没有归档操作

#### Scenario: 停用前看到影响

- **WHEN** 用户准备停用一个仍被托管仓库引用的连接
- **THEN** 确认界面列出引用该连接的托管仓库，停用后经该连接的新操作和部署被拒绝，已运行的应用继续服务

#### Scenario: 在托管仓库区域管理已绑定仓库

- **WHEN** 有权限的用户查看托管仓库区域
- **THEN** 可以绑定已有仓库或在授权范围内新建私有空仓库，刷新远端信息，编辑描述，查看引用应用，管理只读拉取授权，并从该仓库开始注册应用
- **AND** 每个仓库显示所属连接名，来自不同连接的同路径仓库可以区分

#### Scenario: 拉取授权只有一个来源

- **WHEN** 用户在托管仓库区域或应用部署对话框中授予、查看或撤销只读拉取授权
- **THEN** 两处显示并修改同一批授权记录

#### Scenario: 解除绑定只移除 Mosaic 记录

- **WHEN** 用户对没有应用引用和有效拉取授权的托管仓库确认解除绑定
- **THEN** 仅移除 Mosaic 的绑定记录，远端仓库保持不变

#### Scenario: 有引用的仓库不能解除绑定

- **WHEN** 仓库仍被应用引用，或存在有效、未确认的拉取授权
- **THEN** 界面说明阻止原因，不提供可完成的解除操作

#### Scenario: Lost response after a create request

- **WHEN** a create request times out after it has been sent
- **THEN** the operation remains queryable and no automatic resubmission or adoption occurs without proof of the remote outcome.

#### Scenario: Start registration from a repository

- **WHEN** an authorized deployment editor chooses to register from an eligible repository's detail page
- **THEN** the application registration form opens with that repository selected, and no application is created until confirmation.

#### Scenario: A candidate repository is no longer available

- **WHEN** the selected repository is no longer eligible or is outside the operator's scope
- **THEN** Admin does not preselect it, does not reveal its metadata, and shows only eligible repositories.

#### Scenario: A repository has no initial commit

- **WHEN** a repository has no default branch
- **THEN** its detail prompts the operator to push a commit before starting registration and does not offer the registration shortcut.
