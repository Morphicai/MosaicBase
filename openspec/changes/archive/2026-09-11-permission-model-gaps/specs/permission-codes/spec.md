## ADDED Requirements

## MODIFIED Requirements

### Requirement: 权限码采用三段式
所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；角色授权记录也 MUST 使用
具体码。服务身份的 `grants` 是独立的能力边界，MAY 使用后缀通配，但不写入
`op_sys_role_menu`。

写入角色权限之前，每个**新增**的角色码 MUST 通过 `validate()`，且其命名空间
MUST 属于某个已登记的应用（`belongsTo`）。任一项不通过，整份授予 SHALL NOT
生效。校验 SHALL 只作用于本次新增的码；存量坏码仍必须允许被提交以便清理。

#### Scenario: 角色授予具体动作码
- **WHEN** 给角色授予 `platform:content:read`
- **THEN** 该具体码可以落库并用于判定

#### Scenario: 角色授予通配码被拒
- **WHEN** 给角色授予 `platform:content:*`
- **THEN** 角色授权端点拒绝，`op_sys_role_menu` 不产生通配记录

#### Scenario: 服务身份 grants 可以保持独立通配
- **WHEN** 服务目录为服务身份配置 `points:grant` 范围内的 grants
- **THEN** 该字段按信任模型处理，不被角色授权的具体码规则误伤

#### Scenario: 存量通配只允许清理，不允许新增
- **WHEN** 角色历史上已有 `platform:role:*`，提交时原样保留或删除它
- **THEN** 提交可以继续完成；若本次新增该通配，则拒绝

### Requirement: 授权记录必须是具体码
存进 `op_sys_role_menu` 的权限码 SHALL 是具体的三段码。
通配 SHALL 只作为**界面档位**与**判定语义**存在，SHALL NOT 被持久化为授权记录。

理由：授权是在某个时点做出的决定，必须被固定。通配码存进库意味着
"这个角色能做什么"取决于代码里当前有哪些 action——新增一个 action
就等于给所有持通配的角色发了一次权限，且不经过任何人。

#### Scenario: 授予"读写"落库为具体码
- **WHEN** 在授权界面把某资源设为"读写"并保存
- **THEN** 落库的是该资源当前全部动作的具体码，而不是 `ns:res:*`

#### Scenario: 新增动作不影响已有角色
- **WHEN** 代码中为某资源新增一个动作（如 `platform:content:delete`）
- **THEN** 已有角色的可访问端点集合不变——获得该动作必须是一次显式授权

#### Scenario: 档位回填不受影响
- **WHEN** 角色持有某资源的全部具体动作码
- **THEN** 授权界面仍显示为"读写"档（界面语义不变）

#### Scenario: 打开不改直接保存仍不改变权限
- **WHEN** 打开授权界面、不做修改、直接保存
- **THEN** 该角色的权限码集合与保存前完全一致

### Requirement: 身份性通配与授权性通配区分对待
主体因**身份**而获得的通配 SHALL NOT 被展开或持久化。

包括：超管的 `['*']`（由 `type === 0` 在登录时算出，不存在于 `op_sys_role_menu`）、
服务目录中服务身份的 grants。这些不是"某次授权决定"，不存在被静默扩大的问题。

#### Scenario: 超管不受展开影响
- **WHEN** 执行通配展开迁移
- **THEN** 超管的判定路径不变，仍由 `type === 0 → ['*']` 得出

#### Scenario: 服务身份的 grants 不在本要求范围内
- **WHEN** 检查服务目录中登记的 grants
- **THEN** 该处 MAY 继续使用通配——它描述的是服务能力边界，不是角色授权

### Requirement: 展开迁移不改变任何角色的可访问范围
将存量通配码展开为具体码 SHALL 保持行为不变。
每个角色展开前后可访问的端点集合 MUST 完全一致。

#### Scenario: 可达性基线比对
- **WHEN** 展开前后各生成一次可达性快照
- **THEN** 每个角色的可访问端点集合逐条一致
