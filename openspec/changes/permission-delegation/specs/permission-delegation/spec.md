## ADDED Requirements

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

- 全局通配 `*` 与命名空间级通配 `<ns>:*`
- 配置权限的能力 `platform:permission:write`
- 修改角色的能力 `platform:role:write`

判定 SHALL 用共享的 `matches` 实现——待授予的码置于**持有侧**，
凡能覆盖上述任一能力的码一律拒绝。禁授清单 SHALL 由权限包统一导出，
SHALL NOT 在前后端各维护一份。

本约束 SHALL 只作用于**本次新增**的码（提交的集合减去该角色已持有的集合），
既有的码 SHALL 原样放行。否则「打开授权界面、不改、直接保存」会对
已持有此类码的角色失败，非超管将连改它一个不相干的资源都做不到。

本约束 SHALL NOT 回收既有授权——收不收由超管按盘点结果裁决。

#### Scenario: 授予全局通配被拒
- **WHEN** 非超管把 `*` 配给任一角色
- **THEN** 拒绝，整份授予不生效

#### Scenario: 授予命名空间通配被拒
- **WHEN** 非超管把 `platform:*` 配给任一角色
- **THEN** 拒绝——这条最容易漏，因为它不等于清单里的任何字符串，
  只有走 `matches` 才拦得住

#### Scenario: 授予资源级通配正常
- **WHEN** 非超管把 `platform:order:*` 配给「运营」
- **THEN** 成功——资源级通配不构成提权

#### Scenario: 授予配权限的能力被拒
- **WHEN** 非超管把 `platform:permission:write` 或 `platform:permission:*`
  配给任一角色
- **THEN** 拒绝——否则可以借同事之手改回自己的角色

#### Scenario: 超管可以授予
- **WHEN** `type=0` 的主体把 `platform:permission:write` 配给某角色
- **THEN** 成功

#### Scenario: 一份授予里混入禁授码则整份不生效
- **WHEN** 一次授予包含 9 个正常码与 1 个 `platform:*`
- **THEN** 拒绝，且另外 9 个码**也没有**生效

#### Scenario: 既有的禁授码可以原样保留
- **WHEN** 某角色已持有 `platform:role:*`，非超管提交的集合里仍含它，
  同时新增一个普通业务码
- **THEN** 成功——「不得授予」说的是新增，留着一个早就在那儿的码不是授予

#### Scenario: 既有的禁授码可以删除
- **WHEN** 非超管提交的集合里去掉了该角色原有的 `platform:role:*`
- **THEN** 成功——清理存量的唯一办法就是保存一次去掉它

#### Scenario: 删除之后不能再加回来
- **WHEN** 某角色当前不持有 `platform:role:*`，非超管提交的集合里含它
- **THEN** 拒绝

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
