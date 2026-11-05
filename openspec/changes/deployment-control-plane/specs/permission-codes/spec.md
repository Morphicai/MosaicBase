# Spec Delta

## MODIFIED Requirements

### Requirement: 权限码采用三段式

所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；角色授权记录也 MUST 使用
具体码。服务身份的 `grants` 是独立的能力边界，MAY 使用后缀通配，但不写入
`op_sys_role_menu`。

写入角色权限之前，每个**新增**的角色码 MUST 通过 `validate()`，且其命名空间
MUST 属于某个已登记的应用（`belongsTo`）。任一项不通过，整份授予 SHALL NOT
生效。校验 SHALL 只作用于本次新增的码；存量坏码仍必须允许被提交以便清理。

**部署触发码例外**：部署控制面的部署授权码 SHALL 采用 `deploy:{env}:{app}` 形态，
其中 `deploy` 命名空间归属平台，`{env}` 与 `{app}` 为已登记的环境与应用 slug；
此类码按具体码处理（不是通配），校验时 SHALL 核实 env 与 app 真实存在。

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

#### Scenario: 部署触发码按存在性校验

- **WHEN** 给角色授予 `deploy:prod:member-points`，且 `prod` 环境与 `member-points` 应用均已登记
- **THEN** 该码可落库并用于判定；env 或 app 不存在时整份授予不生效
