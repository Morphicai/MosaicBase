## MODIFIED Requirements

### Requirement: 权限码采用三段式
所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；授予侧
（角色、服务目录）MAY 使用后缀通配。

授予侧的宽松 SHALL NOT 被理解为「不校验」。写入角色权限之前，
每个**新增**的码 MUST 通过 `validateGrant`，且其命名空间 MUST 属于
某个已登记的应用（`belongsTo`）。任一项不通过，
**整份授予 SHALL NOT 生效**——部分生效会留下一个没有人做过的授权决定。

校验 SHALL 只作用于本次新增的码。存量里若有形态非法或命名空间已注销的码，
对它们报错会让那个角色**永远保存不了**，而清理它们的唯一办法恰恰是
保存一次去掉它。这类码本身是惰性的——要求侧必须是具体码，
一个形态非法的授予永远匹配不中任何接口。

静态检查覆盖的是**代码与种子数据**里的码；运行期经接口传入的码
不在其射程内，因此这道校验 MUST 在写入路径上实现，不能只靠 CI。

#### Scenario: 后端接口声明具体码
- **WHEN** 一个管理端接口声明权限
- **THEN** 其码形如 `platform:content:read`，能通过 `validate()`

#### Scenario: 角色授予通配码
- **WHEN** 给角色授予 `platform:content:*`
- **THEN** 该角色可访问 `platform:content:read` 与 `platform:content:write` 两类接口

#### Scenario: 代码库中不存在扁平码
- **WHEN** 静态检查扫描所有 `@Perm(...)` 与菜单 `requires`
- **THEN** 每个值都能通过 `validate()`，不存在 `ContentManagement` 这类扁平串

#### Scenario: 经接口传入的扁平码被拒
- **WHEN** 授权请求里出现 `ContentManagement`
- **THEN** 拒绝，整份授予不生效

#### Scenario: 经接口传入的未登记命名空间被拒
- **WHEN** 授权请求里出现 `unknown-service:foo:read`，而该命名空间未登记
- **THEN** 拒绝，整份授予不生效

#### Scenario: 停用服务的码不因停用而失效
- **WHEN** 某已登记的子服务被停用，角色已持有它的码
- **THEN** 已持有的码原样保留——停用是运维状态，不是授权决定

#### Scenario: 存量里的坏码不阻塞保存
- **WHEN** 某角色历史上被写入过一个形态非法的码，本次提交仍包含它
- **THEN** 保存成功——否则这个角色再也改不了，而去掉那个码正需要保存一次
