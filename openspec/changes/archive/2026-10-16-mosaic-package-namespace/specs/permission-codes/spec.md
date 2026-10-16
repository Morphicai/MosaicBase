## MODIFIED Requirements

### Requirement: 判定逻辑收敛到单一实现
平台守卫、子服务守卫、管理端前端 SHALL 使用 `@mosaic-base/permission` 的同一份
匹配实现，不各自实现。

#### Scenario: 三处消费同一个包
- **WHEN** 检查 `@mosaic-base/permission` 的引用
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
- **WHEN** 三处判定改为调用 `@mosaic-base/permission`
- **THEN** 快照仍与迁移前一致

### Requirement: 判定不得绕过共享实现
任何"主体持有的码"与"所需码"的比对 SHALL 通过 `@mosaic-base/permission`，
SHALL NOT 使用字符串相等或数组 `includes`。

#### Scenario: 手写判定被静态检查拦下
- **WHEN** 代码中出现 `perms.includes(requiredCode)` 形式的比对
- **THEN** 静态检查失败——通配码下该比对恒为假，症状是"除超管外全员静默拒绝"

#### Scenario: 覆盖不挂装饰器的消费方
- **WHEN** 某服务不使用 Nest 守卫、自行调 introspect 后比对权限
- **THEN** 该处同样受检查覆盖
