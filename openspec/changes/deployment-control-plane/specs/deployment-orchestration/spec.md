# Spec Delta

## Purpose

部署编排与治理:手动触发、状态投影、失败摘要、服务目录回写、集成闸(fail-closed、diff 触发、挂起态)、部署权限码、健康总览与告警。

## ADDED Requirements

### Requirement: 手动部署与状态投影

部署 SHALL 由有权限者在管理端手动触发;控制面 SHALL 轮询供应商并维护带时间戳的状态投影,失联降级为「最后已知状态」、超时转 unknown,SHALL NOT 误报 healthy。失败部署 SHALL 提供失败阶段尾部摘要。MVP SHALL NOT 编排回滚与预览——深链供应商控制台。

每次触发 SHALL 固定 manifest 快照并保存独立记录；后台以供应商部署 ID 判断本次构建结果。同一应用和环境的活跃发布 SHALL 串行。只有当次构建确认成功且应用健康，才能推进集成。

#### Scenario: 失败摘要可见

- **WHEN** 一次部署构建失败
- **THEN** 部署记录展示失败阶段的尾部摘要,用户无需登录供应商控制台即可定位排错方向

#### Scenario: 旧版健康不等于新版成功

- **WHEN** 旧版仍健康且新部署排队、失败或结果未知
- **THEN** 新纪录不会显示健康或进入审批，旧版的平台接线保留，失败摘要刷新后仍可查询

### Requirement: 部署权限码带应用维度

触发部署 SHALL 要求能力码 `deploy:{env}:{app}`(env 与 app 为已登记的环境与应用),经平台统一守卫与通配权限匹配;SHALL NOT 存在无应用维度的部署授权。

控制台 SHALL 允许有部署读取及该动态授权的部署员触发部署，无需目标管理权限；批准或拒绝 SHALL 独立鉴权。

#### Scenario: 授权不到的应用不可部署

- **WHEN** 开发者持有 `deploy:prod:app-a` 但尝试触发 `app-b` 的生产部署
- **THEN** 请求被守卫拒绝

### Requirement: 部署完成回写服务目录

部署转 healthy 后 SHALL 自动在服务目录登记/更新该应用的条目(scope、baseUrl、信任级别)并标记集成待审批;审批通过前该应用 SHALL NOT 获得任何平台能力授权(fail-closed)。

#### Scenario: 未审批应用无平台能力

- **WHEN** 部署 healthy 但集成审批未通过
- **THEN** 应用可经其域名访问(部署即暴露),但自省/授权等受保护平台接口按其空 grants 拒绝

#### Scenario: 审批通过同一版本

- **WHEN** 审批人提交某次健康部署的 ID 作出决定
- **THEN** 只对当前待审批的该次部署快照生效；编辑登记内容不能改写审批快照，被替换的审批请求被拒。首次批准后网关可到达该次版本。

### Requirement: 集成闸挂起态规则

声明 diff 待审期间:grant 增加 SHALL 使新增部分未批不生效、已批部分保持;grant 减少 SHALL 随下一次部署拆线,且部署前 SHALL 显式确认;volumes 删减 SHALL 在部署前触发强制确认(提示数据丢失风险)。域名声明变更 SHALL 在批准前不下发供应商。

#### Scenario: 删除 grant 不立即断线

- **WHEN** 开发者在新版本 manifest 中删除一条已批准的 grant 但尚未部署
- **THEN** 运行中的旧授权保持;部署时要求显式确认后拆线

#### Scenario: 误删 volumes 被拦截确认

- **WHEN** 新版本 manifest 删除了上一版存在的 volumes 声明
- **THEN** 部署前出现强制确认,明示卷数据将丢失

### Requirement: 域名唯一性预检

应用注册 SHALL 对 manifest 声明的域名做全实例唯一性预检;冲突 SHALL 在注册/部署前报错,不允许到供应商侧才失败。

#### Scenario: 域名冲突前置报错

- **WHEN** 两个应用声明同一环境的相同域名
- **THEN** 后注册者在注册时被拒并指明冲突方

### Requirement: 健康总览与告警边界

控制面 SHALL 提供健康总览（全部 Target 与应用的投影聚合一页，含 stale/unknown 标记）。供应商失联和投影超时 SHALL 提供结构化事件供后续通知能力订阅；投影和状态查询 SHALL NOT 依赖订阅方。应用级运行告警 SHALL 以供应商通知为准。

#### Scenario: 无通知通道也能查询状态

- **WHEN** Target 失联或应用状态读取超时，且没有配置通知通道
- **THEN** 后台仍显示失联和最后已知状态，或将超时的应用状态显示为未知；恢复后可读到新状态
