# Spec Delta

## Purpose

定义部署供应商(执行部署的外部平台)的接入抽象:Driver(供应商类型)× Target(具体实例)两层模型、供应商责任契约与一致性测试套件,使控制面只依赖契约、不依赖任何具体产品。

## ADDED Requirements

### Requirement: Driver 与 Target 两层拆分

控制面 SHALL 将供应商能力分为 Driver(代码,标识一种供应商类型)与 Target(配置,代表一个具体实例,含 driverKey、baseUrl、凭据引用、能力快照、健康状态);同一 Driver SHALL 支持多个 Target,内置 sidecar 实例与外部实例 SHALL 使用同一 Driver、管理语义相同。新 Driver 注册前 SHALL 通过一致性测试套件。

#### Scenario: 同 Driver 双 Target

- **WHEN** 实例同时接入内置 Coolify sidecar 与一个外部 Coolify 实例
- **THEN** 两者以同一 `coolify-api` Driver 注册为两个 Target,管理操作集完全一致

#### Scenario: 未过套件的 Driver 不可注册

- **WHEN** 一个新 Driver 实现未通过一致性测试套件
- **THEN** 控制面拒绝注册该 Driver

### Requirement: 供应商责任契约

契约 SHALL 分 MUST / SHOULD / NEVER 三层,控制面 SHALL 只依赖契约行为:部署执行、来源支持、状态可读、token 鉴权、域名产出可查、生命周期收尾、失败摘要拉取为 MUST;env 注入不回读、健康检查、回滚、持久卷为 SHOULD。状态语义 SHALL 区分「停止/休眠」与「失败」;无休眠语义的供应商 SHALL 映射为「永不 sleeping」。供应商 SHALL NOT 感知平台服务目录/网关/权限、持有平台用户、或做编排决策(NEVER)。契约 SHALL 只做加法演进。

#### Scenario: 状态语义映射

- **WHEN** 供应商返回「已退出但非失败」状态
- **THEN** Driver 将其映射为停止态而非失败态;无 scale-to-zero 语义的供应商永远不产生 sleeping

#### Scenario: 失败摘要为 MUST

- **WHEN** 一致性套件校验任一 Driver
- **THEN** 「拉取失败部署的阶段尾部摘要」用例必须通过,否则注册被拒

#### Scenario: 旧应用健康时新构建失败

- **WHEN** 同一应用的旧版本保持运行，而供应商返回新一次部署失败
- **THEN** Driver 按供应商部署 ID 返回本次失败并取得本次构建的尾部摘要，应用运行健康不能覆盖部署结果

### Requirement: 一致性测试套件

平台 SHALL 提供与供应商无关的一致性测试套件,对内置 fake driver 与每个真实 Driver 执行同一组契约用例;fake driver SHALL 作为默认实现随控制面可用,支撑无真实供应商的开发与测试。

#### Scenario: 同一套件跑两种实现

- **WHEN** CI 执行一致性套件
- **THEN** fake driver 与已注册真实 Driver 的同一契约用例产出一致结论
