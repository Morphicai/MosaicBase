## MODIFIED Requirements

### Requirement: 提权类权限码不可由非超管授予
`type != 0` 的主体 SHALL NOT 把下列码授予任何角色，包括他本人不属于的角色：

- 全局与命名空间级通配 `*` / `<ns>:*`
- 配置权限的能力 `platform:permission:write`
- 修改角色的能力 `platform:role:write`

判定 SHALL 用共享的 `matches` 实现。该约束只作用于本次新增的码，既有码可以
原样保留或删除。除此之外，角色授权记录统一禁止持久化任何通配码；资源级通配
不是提权，但也必须在角色授权端点被拒绝。

#### Scenario: 授予全局或命名空间通配被拒
- **WHEN** 非超管把 `*` 或 `platform:*` 配给任一角色
- **THEN** 请求以 403 拒绝，整份授予不生效

#### Scenario: 授予资源级通配不落库
- **WHEN** 非超管把 `platform:order:*` 配给任一角色
- **THEN** 请求被拒绝，原因是角色授权只接受具体动作码，数据库不产生通配记录

#### Scenario: 超管也不把通配写入角色授权表
- **WHEN** `type=0` 的主体把 `*` 配给某角色
- **THEN** 请求被拒绝；超管的全局能力来自身份判定，不通过角色通配记录表达

#### Scenario: 超管可以授予具体提权能力
- **WHEN** `type=0` 的主体把 `platform:permission:write` 配给某角色
- **THEN** 成功

#### Scenario: 既有的禁授码可以原样保留或删除
- **WHEN** 某角色已有 `platform:role:*`，非超管提交的集合仍含它，或提交时去掉它
- **THEN** 提交成功；删除之后再次新增该码仍被拒绝
