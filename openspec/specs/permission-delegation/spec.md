# permission-delegation Specification

## Purpose
「谁可以把权限授予谁」——授权本身也是一种能力，需要被约束。覆盖角色可见性、
配权限与改角色两个能力的拆分、防止非超管让权限回流到自身、提权类权限码的
禁授清单、变更审计与超管等价账号的盘点。

权限码本身的规则见 `permission-codes`；判定逻辑见 `permission-core`。
## Requirements
### Requirement: 角色可见性不由成员关系决定
角色列表的可见范围 SHALL 由权限码决定：持有 `platform:role:read` 的主体
SHALL 能看到全部角色。SHALL NOT 用「主体是否属于该角色」作为可见性判据。

可见 SHALL NOT 蕴含可改——修改由 `platform:role:write` 与
`platform:permission:write` 分别管辖。

创建角色时 SHALL NOT 把创建者自动加入该角色。

#### Scenario: 非超管看得到自己不属于的角色
- **WHEN** 一个 `type=1`、持有 `platform:role:read`、不属于「运营」角色的主体请求角色列表
- **THEN** 返回结果包含「运营」

#### Scenario: 看得到不等于改得动
- **WHEN** 该主体不持有 `platform:permission:write`，尝试修改「运营」的权限码
- **THEN** 403

#### Scenario: 建角色不再自动获得它
- **WHEN** 一个 `type=1` 的主体创建角色「客服」
- **THEN** `op_sys_user_role` 中 SHALL NOT 新增该主体与「客服」的关联，
  且该主体仍能在列表中看到「客服」

### Requirement: 配置权限与修改角色是两个能力
给角色配置权限码 SHALL 由 `platform:permission:write` 管辖，
SHALL 有独立端点；角色本体（名称、备注、成员、负责人）的增删改
SHALL 由 `platform:role:write` 管辖。

创建与更新角色的请求体 SHALL NOT 接受权限码字段——同一个端点按请求体内容
切换所需权限码，守卫层无法表达，可达性基线也无法表达。

#### Scenario: 只持有 role:write 的主体配不了权限
- **WHEN** 主体持有 `platform:role:write` 但不持有 `platform:permission:write`，
  调用配置权限的端点
- **THEN** 403

#### Scenario: 只持有 permission:write 的主体改不了角色成员
- **WHEN** 主体持有 `platform:permission:write` 但不持有 `platform:role:write`，
  尝试增删角色成员
- **THEN** 403

#### Scenario: 建角色时夹带权限码不生效
- **WHEN** 创建角色的请求体里带了权限码字段
- **THEN** 该字段被忽略或请求被拒绝，角色 SHALL 以空权限创建

#### Scenario: 配权限的能力不要求持有被配的权限
- **WHEN** 主体持有 `platform:permission:write`，且**不持有**任何订单相关权限
- **THEN** 他仍可以把 `platform:order:read` 配给「运营」角色，
  且他本人访问订单接口仍然 403

### Requirement: 非超管不得使权限回流到自身
`type != 0` 的主体 SHALL NOT 修改自己所属任一角色的权限码，
SHALL NOT 把自己加入任何角色。

把自己移出角色 MAY 允许——移出不扩大权力。

此约束 SHALL 覆盖所有能写入角色成员关系的路径，不止角色模块自身的端点。

#### Scenario: 改自己所属角色的权限被拒
- **WHEN** 主体属于「运营」，持有 `platform:permission:write`，
  尝试修改「运营」的权限码
- **THEN** 403，且该角色的权限码集合保持不变

#### Scenario: 改自己不属于的角色正常
- **WHEN** 同一主体修改他不属于的「客服」角色的权限码
- **THEN** 成功

#### Scenario: 把自己加入角色被拒
- **WHEN** 主体持有 `platform:role:write`，尝试把自己加入「管理员」
- **THEN** 403

#### Scenario: 从用户侧改角色归属同样被拒
- **WHEN** 主体经由用户模块的角色更新端点把自己加入「管理员」
- **THEN** 403——这条路径与角色模块受同一约束

#### Scenario: 超管不受此约束
- **WHEN** `type=0` 的主体修改自己所属角色的权限
- **THEN** 成功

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

### Requirement: 权限变更可审计
修改角色权限码的操作 SHALL 记入操作日志，包含操作者、目标角色、
以及**变更前后的码集合**。

#### Scenario: 记录改前改后
- **WHEN** 某角色的权限从 `[a, b]` 改为 `[a, c]`
- **THEN** 日志中能读出改前 `[a, b]` 与改后 `[a, c]`，而不只是「更新了角色 X」

### Requirement: 超管等价的持有组合可被盘点
SHALL 提供一种方式列出「`type != 0` 但持有的码等价于超管」的账号，
判据至少包括：持有全局或命名空间通配，或同时持有
`platform:permission:write` 与 `platform:role:write`。

#### Scenario: 盘出同时持有两种写权限的账号
- **WHEN** 某 `type=1` 账号所属角色合计持有 `platform:role:*` 与 `platform:permission:*`
- **THEN** 盘点结果包含该账号，并说明它可以「造高权角色再把自己加进去」
