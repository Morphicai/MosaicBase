# Spec Delta

## Purpose

DeployTarget(一个具体供应商实例)的生命周期管理:接入握手、能力快照、凭据轮换、停用/移除与健康巡检。

## ADDED Requirements

### Requirement: Target 接入握手

接入 Target SHALL 执行握手流程:探活 → 权限探测 → 能力发现,产出能力快照落库后方可启用;凭据 SHALL 以 write-only 方式写入密钥管理,Target 记录只存引用句柄。托管 SaaS 类供应商 SHALL 要求实例管理员显式确认「云目标」标注后才可启用。

#### Scenario: 接入外部 Coolify 实例

- **WHEN** 管理员提交 baseUrl 与 API token
- **THEN** 握手成功、能力快照落库、Target 可用;凭据不以明文出现在任何响应中

#### Scenario: 握手失败不留半成品

- **WHEN** baseUrl 不可达或 token 权限不足
- **THEN** Target 不启用,错误原因可见,不产生可用配置

### Requirement: 凭据轮换与停用/移除

Target token 轮换 SHALL 以 write-only 更新并版本化引用。停用 SHALL 仅拒绝新部署,已部署应用不受影响。移除 SHALL 只删除平台侧引用与投影;供应商侧资源默认保留,「同时拆除」SHALL 要求显式确认。

#### Scenario: 停用不误伤运行中的应用

- **WHEN** 管理员停用某 Target
- **THEN** 该 Target 上已部署应用的状态投影继续更新,新部署请求被明确拒绝

#### Scenario: 移除默认保留供应商资源

- **WHEN** 管理员移除 Target 且未勾选「同时拆除」
- **THEN** 平台侧引用与投影删除,供应商侧应用继续运行

### Requirement: 健康巡检与失联降级

控制面 SHALL 定期探活 Target；不可达时 SHALL 将其投影标为 stale（展示最后已知状态与时间戳），对该 Target 的部署操作 SHALL 明确报错；应用状态读取超时 SHALL 将相关部署投影转为 unknown，SHALL NOT 允许投影无限停留在进行中状态。巡检与状态查询 SHALL 独立于通知通道。

#### Scenario: 失联降级不误报

- **WHEN** Target 连续探活失败
- **THEN** 其应用投影展示「最后已知状态 + 时间戳」，标记 stale，不展示为当前 healthy

#### Scenario: 恢复后重新核实状态

- **WHEN** Target 探活恢复
- **THEN** 只有重新读取了应用状态，才展示当前状态并更新时间戳
