## ADDED Requirements

### Requirement: 权限码采用三段式
所有权限码 SHALL 形如 `namespace:resource:action`，三段均为小写 slug。
声明侧（`@Perm`、菜单 `requires`）MUST 使用**具体**码；授予侧
（角色、服务目录）MAY 使用后缀通配。

#### Scenario: 后端接口声明具体码
- **WHEN** 一个管理端接口声明权限
- **THEN** 其码形如 `platform:content:read`，能通过 `validate()`

#### Scenario: 角色授予通配码
- **WHEN** 给角色授予 `platform:content:*`
- **THEN** 该角色可访问 `platform:content:read` 与 `platform:content:write` 两类接口

#### Scenario: 代码库中不存在扁平码
- **WHEN** 静态检查扫描所有 `@Perm(...)` 与菜单 `requires`
- **THEN** 每个值都能通过 `validate()`，不存在 `ContentManagement` 这类扁平串

### Requirement: 命名空间标识归属
命名空间 SHALL 标识该码属于哪个服务。平台自有资源用 `platform`；
业务服务用其在服务目录中的 `key`。

#### Scenario: 平台资源
- **WHEN** 码守护 optimus-api 自有资源（用户、文章、文件…）
- **THEN** 命名空间为 `platform`

#### Scenario: 子服务资源
- **WHEN** 码守护 partner-service 的资源
- **THEN** 命名空间为 `partner-service`，与服务目录的 key 一致

### Requirement: action 段区分读写
`action` SHALL 至少区分 `read` 与 `write`。派生规则：`GET` 为 `read`，
其余 HTTP 方法为 `write`；用 POST 实现的读操作 MUST 显式标为 `read`。

#### Scenario: 读接口
- **WHEN** 接口是 `GET /article/list`
- **THEN** 其码为 `platform:content:read`

#### Scenario: 写接口
- **WHEN** 接口是 `DELETE /article/:id`
- **THEN** 其码为 `platform:content:write`

#### Scenario: 用 POST 实现的读操作
- **WHEN** 接口是 `POST /document/getResById/:id`（查询，非修改）
- **THEN** 其码为 `platform:document:read`，不因 HTTP 方法误判为 write

#### Scenario: 只读角色可表达
- **WHEN** 某角色只持有 `platform:content:read`
- **THEN** 它能访问文章列表，但写接口被拒

### Requirement: 判定逻辑收敛到单一实现
平台守卫、子服务守卫、管理端前端 SHALL 使用 `@optimus/permission` 的同一份
匹配实现，不各自实现。

#### Scenario: 三处消费同一个包
- **WHEN** 检查 `@optimus/permission` 的引用
- **THEN** optimus-api 守卫、partner-service 守卫、optimus-ui 均在其中

#### Scenario: 超管通过通配规则放行而非特判
- **WHEN** 主体持有 `*`
- **THEN** 任意合法码的判定为放行，且该结论由通配匹配得出，不依赖单独的 if 分支

### Requirement: 迁移不改变任何角色的可访问范围
迁移 SHALL 保持行为不变。每个角色迁移前后可访问的端点集合 MUST 完全一致。

#### Scenario: 可达性基线比对
- **WHEN** 对每个角色 × 每个管理端端点生成可达性快照
- **THEN** 迁移后的快照与迁移前逐条一致

#### Scenario: 换判定引擎后仍一致
- **WHEN** 三处判定改为调用 `@optimus/permission`
- **THEN** 快照仍与迁移前一致

## MODIFIED Requirements

### Requirement: 菜单节点声明它依赖的接口码
菜单节点 SHALL 用 `requires: string[]` 声明进入该页面需要的接口码。
码 MUST 是三段式，且 MUST 是后端某个 `@Perm` 实际使用的码。

#### Scenario: 持有依赖码即可见
- **WHEN** 节点声明 `requires: ['platform:content:read']`，用户持有
  `platform:content:*`
- **THEN** 该节点可见，其路径可访问

#### Scenario: 菜单声明读权限而非通配
- **WHEN** 菜单节点声明进入页面所需的权限
- **THEN** 声明的是具体的 `:read` 码——进页面只需要读，不该要求写
