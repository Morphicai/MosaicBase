## MODIFIED Requirements

### Requirement: 子应用用一份 manifest 自描述

子应用 SHALL 提供版本化 Manifest，描述应用名称、版本、健康检查、管理入口和权限目录等应用级能力。Manifest SHALL NOT 要求逐条列出 `/list`、`/create-order` 等全部业务路由；业务路由由子应用代码中的 Controller 和认证/权限装饰器决定。

#### Scenario: Manifest 不列出全部路由仍可接入
- **WHEN** 平台拉取子应用的应用级 Manifest，且子应用自身包含合法的本地 Controller 路由
- **THEN** 平台 SHALL 能获得应用能力和权限摘要，Gateway SHALL 继续按照平台分配的 scope 通配转发本地路由

#### Scenario: Manifest 与应用实现同版本
- **WHEN** 子应用发布一组新的应用能力或权限声明
- **THEN** 生成 Manifest SHALL 与该版本代码一起发布，平台拉取到的摘要不得来自另一版本

### Requirement: 平台按约定路径拉取 manifest

子应用 SHALL 在约定的固定路径上暴露只读的 Manifest 端点。平台 SHALL 主动拉取，SHALL NOT 依赖子应用推送。Manifest 拉取 SHALL NOT 成为业务路由自动转发的前置条件。

#### Scenario: 子应用无需逐条注册路由
- **WHEN** 已登记且启用的服务新增一个带合法装饰器的本地路由
- **THEN** 服务重新发布后 Gateway SHALL 按既有 scope 通配规则提供该路由，不要求子应用向平台提交单独的路由注册请求

### Requirement: manifest 字段分为自声明与平台裁决两类

平台 SHALL 采信 Manifest 的应用能力、权限目录和管理入口等自声明摘要；服务标识、scope、目标地址、启用开关、信任级别和 grants SHALL 由平台服务目录裁决，Manifest 不得改变这些字段。

#### Scenario: 自声明 scope 不生效
- **WHEN** Manifest 中包含 scope 或其它目标地址字段
- **THEN** 平台 SHALL 忽略该自声明，继续使用服务目录中的 scope 和 target，或将该修订标记为非法

### Requirement: 声明是自动生成结果，代码是权限事实来源

权限目录 SHALL 从 `@Perm`、`@PermResource` 等代码声明自动生成，用于平台授权和 CI 对账。生成工具 SHALL NOT 要求开发者手工维护第二份完整权限清单；运行时具体权限判断仍由目标服务 Guard 执行。

#### Scenario: 新增权限触发对账变化
- **WHEN** 子应用新增一个代码权限声明但未更新生成结果
- **THEN** CI SHALL 报告代码与 Manifest/权限目录不一致，且不得静默放行

#### Scenario: 无后端路由的应用仍可声明能力
- **WHEN** 子应用没有可扫描的业务 Controller 但需要声明管理入口或权限能力
- **THEN** 应用级 Manifest SHALL 仍然可以通过显式应用声明生成，不得要求虚构业务路由
