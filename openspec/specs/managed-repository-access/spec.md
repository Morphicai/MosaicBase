# managed-repository-access Specification

## Purpose
Mosaic manages repository identity, scoped access, and deployment pull grants consistently across GitHub Apps, Gitea and GitLab.

## Requirements

### Requirement: Shared repository provider contract
Mosaic SHALL use one contract for GitHub, Gitea and GitLab to inspect connections, discover and identify repositories, create private repositories, edit descriptions, read branches and commits, and read files at an exact commit. Providers SHALL create, read and remove repository-level read-only Deploy Keys. Onboarding SHALL reuse this contract.

#### Scenario: Read a declaration for an immutable revision
- **WHEN** an operator requests a file using a repository ID and a full commit SHA
- **THEN** Mosaic reads the file at that SHA and does not substitute the current branch tip.

#### Scenario: Select a provider by discovered strategy
- **WHEN** an Agent chooses GitHub App Manifest for GitHub or access-token onboarding for Gitea/GitLab
- **THEN** the READY connection confirms the selected namespace is readable and bindable; read-only Deploy Key support is a provider mechanism, and only an explicit, authorized repository-by-Target grant may exercise it

#### Scenario: Namespace support differs without weakening the common model
- **WHEN** onboarding discovers GitHub organizations, Gitea users/organizations, or GitLab users/groups/subgroups
- **THEN** each remote namespace retains a stable ID and normalized kind/path/parent identity, and unsupported variants are rejected rather than emulated with an arbitrary path

#### Scenario: Additive namespace references keep existing callers valid
- **WHEN** an existing caller supplies only an ID/path for an already supported namespace, or a new caller supplies kind for a user/subgroup
- **THEN** the former keeps its established behavior and the latter receives kind-aware dispatch; `ProviderNamespace` retains optional kind, parentId and depth, and callers can supply an optional namespaceRef without creating a parallel provider contract

#### Scenario: GitLab user namespace never uses group APIs
- **WHEN** an operator discovers, binds, or resolves a repository in a GitLab user namespace
- **THEN** Mosaic dispatches by persisted user kind and remote project identity and never calls a group namespace endpoint for that user

#### Scenario: GitLab reads preserve kind-aware scope
- **WHEN** Mosaic lists branches or commits, or reads a manifest at a full SHA for a GitLab user/group/subgroup repository
- **THEN** each operation rechecks the repository's current persisted namespace kind and explicit authorization; user reads do not resolve through group APIs and parent groups do not authorize unselected subgroups

#### Scenario: Future read-only clone credential remains an extension
- **WHEN** a future provider cannot meet a deployment need with a Deploy Key but can issue another read-only clone credential
- **THEN** ReleaseCredentialProvider SPI can advertise that type without changing repository identity or MCP setup tools; the first version need not implement it and never exposes credential material

### Requirement: Scope and repository identity
Mosaic SHALL authorize explicit namespaces and identify each repository by provider instance and remote ID. Creation and binding SHALL be distinct operations. Connections and bindings SHALL persist verified instance and namespace identity and enforce uniqueness. Subsequent use SHALL recheck operator, installation, token and namespace authorization.

#### Scenario: A new repository name is already occupied
- **WHEN** a create request encounters an existing name
- **THEN** Mosaic reports a conflict without binding or changing the existing repository.

#### Scenario: Repository has moved out of scope
- **WHEN** a managed repository moves to a namespace outside the authorized set
- **THEN** ordinary management actions are denied until the new scope is configured.

#### Scenario: Unbind with active references
- **WHEN** an operator unbinds a repository with application references or live or unconfirmed grants
- **THEN** Mosaic denies the unbind and leaves the remote repository in place.

#### Scenario: Same remote ID on different instances
- **WHEN** two provider instances return the same numeric repository or namespace ID
- **THEN** Mosaic keeps their bindings, callbacks, credentials and authorization separate by stable instance identity

#### Scenario: Permission is revoked after binding
- **WHEN** the remote token/installation loses access, the repository leaves its selected namespace, or the caller is removed as a connection operator
- **THEN** subsequent discovery, binding, reads and deployment checks fail closed without deleting history or exposing metadata to the revoked caller

#### Scenario: Existing connections and bindings are backfilled
- **WHEN** the identity migration reverifies existing connections and managed repositories on each supported database
- **THEN** it persists instanceKey and namespace kind/path/parent/depth, enforces unique connection instance and `(instanceKey, remoteId)` identity, and preserves valid existing bindings without runtime legacy branches

#### Scenario: Backfill cannot prove identity
- **WHEN** existing rows have conflicting instance identities or cannot reverify their remote account, namespace or repository
- **THEN** migration reports a governed reconciliation item instead of merging by name/path, and runtime code does not infer missing identity through a legacy compatibility branch

#### Scenario: A future namespace kind retains stable hierarchy semantics
- **WHEN** a provider introduces another namespace kind with parent and depth
- **THEN** discovery can preserve the new kind without changing explicit scope or descendant rules, and unsupported operations fail closed instead of dispatching it as a group

### Requirement: Target-specific pull authorization
Mosaic SHALL issue a read-only pull grant for a repository and deployment target and keep provider credentials and private keys in existing secret storage. Deployment SHALL receive only the pull credential for the selected target.

#### Scenario: Retry and verify an authorization
- **WHEN** an operator retries a grant for the same repository and target
- **THEN** the same grant is recovered, and it is shown as verified only after pull verification for that target.

#### Scenario: Revocation outcome is unknown
- **WHEN** the supplier cannot confirm that a managed key is absent
- **THEN** Mosaic retains the record and shows revocation as unconfirmed.

#### Scenario: Rotate without breaking a release source
- **WHEN** a target supports rotation and the replacement key cannot be verified on the application
- **THEN** Mosaic retains the old key and does not report rotation as complete.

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

### Requirement: 超级管理员可以清理闲置的 GitHub App 记录

仓库管理 SHALL 提供带确认的本地归档操作。服务器 SHALL 校验会话角色、接入状态以及连接引用，并保留操作审计。

#### Scenario: 清理无引用的 GitHub App 记录

- **WHEN** 超级管理员确认清理已结束的接入流程，或已停用且没有仓库绑定、代码源和有效拉取授权的 GitHub App 连接
- **THEN** 对应记录从日常列表和选择器移除
- **AND** GitHub 安装及供应商部署资源维持当前状态

#### Scenario: 拒绝清理使用中的连接

- **WHEN** 请求清理有效接入流程、启用的连接或仍有管理引用的连接
- **THEN** 服务器拒绝该操作并维持现有连接
