# subapp-manifest Specification

## Purpose
定义子应用通过一个版本化 Manifest 自描述应用能力和权限目录，同时保留平台对服务身份、scope、
target、启停、信任级别和 grants 的最终裁决权。

## Requirements

### Requirement: Manifest 是应用级能力摘要

子应用 SHALL 提供名称、版本、健康检查、管理入口和权限目录等摘要；Manifest SHALL NOT 要求逐条
列出 `/list`、`/create-order` 等业务路由。业务路由由子应用 Controller 和认证/权限装饰器决定。

#### Scenario: 新增本地路由
- **WHEN** 已登记 scope 的子应用新增合法 Controller 路由并发布
- **THEN** Gateway SHALL 按既有 scope 通配规则提供该路由，不要求 Manifest 或后台增加一行路由配置

#### Scenario: 权限摘要可用于授权
- **WHEN** 子应用通过 `@Perm` 或 `@PermResource` 声明资源动作
- **THEN** 平台 SHALL 能将该声明纳入权限目录对账，且不要求维护第二份逐路由清单

### Requirement: 平台主动拉取固定 Manifest

子应用 SHALL 在 `GET /.well-known/optimus-manifest` 暴露只读 Manifest；平台 SHALL 主动拉取，
SHALL NOT 依赖子应用推送，也 SHALL NOT 把 Manifest 拉取作为业务路由可达的前置条件。

#### Scenario: 拉取失败不阻断业务路由
- **WHEN** 已登记服务的 Manifest 暂时不可达但服务本身在线
- **THEN** Gateway SHALL 仍按服务目录 scope 转发业务路由

### Requirement: 平台裁决字段不可由 Manifest 改变

平台 SHALL 由服务目录裁决 `key`、`baseUrl`、`scope`、`gateway_targets`、`enabled`、`trustLevel`、
`grants`、菜单归属和排序。Manifest 中出现这些字段时 SHALL 忽略并记录给管理员。

#### Scenario: 自报 scope 不生效
- **WHEN** Manifest 自己声明一个与平台目录不同的 scope 或 target
- **THEN** Gateway SHALL 继续使用平台目录配置

### Requirement: 权限目录由代码声明对账

`@Perm`、`@PermResource` 等代码声明 SHALL 能生成权限目录并参与 CI 对账。开发者 SHALL NOT 维护
第二份完整权限清单；运行时具体权限仍由目标服务 Guard 执行。

#### Scenario: 代码与摘要不一致
- **WHEN** 代码权限声明与 Manifest/生成权限目录不一致
- **THEN** CI SHALL 失败并指出差异

### Requirement: Manifest 版本和指纹可追溯

平台 SHALL 按 Manifest 协议版本选择解析分支，记录当前版本、内容指纹、成功/失败时间和历史。
指纹 SHALL 由平台基于自声明内容计算，不能只采信子应用自报 revision；拉取失败 SHALL NOT 清除
上一次有效 Manifest。

#### Scenario: 未知版本
- **WHEN** Manifest 版本高于平台支持范围
- **THEN** 新内容 SHALL 不生效，旧版本继续有效，管理员可见失败原因
