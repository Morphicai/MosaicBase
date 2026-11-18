# Spec Delta

## Purpose

`mosaic.app.yaml` 仓内声明式部署契约:人、code agent 与控制面三方共享,声明驱动部署参数、域名治理与集成再审批。

## ADDED Requirements

### Requirement: 声明文件结构

应用仓库根目录的 `mosaic.app.yaml` SHALL 声明:应用名、按环境的域名(domains)、服务数组(services:MVP SHALL 校验恰好 1 个元素)、每服务的来源/构建/端口/健康检查/持久卷(volumes)、env 条目(四态:`secret` / `generate` / `value` / `ref`)与 grants(每项 SHALL 带非空用途说明 reason)。解析 SHALL 按不可信输入严格校验,非法声明 SHALL 以稳定错误拒绝并指明字段。

#### Scenario: 现有平台能力码含连字符

- **WHEN** 部署声明申请 `shell-config:read` 并提供用途说明
- **THEN** SHALL 接受该能力码并交由集成审批；通配或空分段仍 SHALL 被拒绝

#### Scenario: 合法声明解析成功

- **WHEN** 仓库含结构完整的 `mosaic.app.yaml`(含 domains.prod、一个 service、volumes、grants 带 reason)
- **THEN** 解析通过,部署参数全部来自声明

#### Scenario: 缺用途说明被拒

- **WHEN** 某 grant 条目缺 `reason` 或为空
- **THEN** 解析被拒并指明该条目

#### Scenario: 多服务声明 MVP 被拒

- **WHEN** `services` 含两个元素
- **THEN** 解析以「MVP 仅支持单服务」稳定错误拒绝

### Requirement: env 四态与秘密边界

env 条目 SHALL 按 kind 处理:`secret` = 管理员在平台侧按环境填值(入密钥管理);`generate` = 部署时自动生成;`value` = 普通值(可带默认值);`ref` = 引用密钥管理的 `分组/键`,部署时经解析 SPI 只注入被引用的键。声明文件 SHALL NOT 包含任何秘密明文。

#### Scenario: ref 按需注入

- **WHEN** 部署一个声明了 `OPENAI_API_KEY: { kind: ref, name: "ai-providers/OPENAI_API_KEY" }` 的应用
- **THEN** 部署时仅解析注入该引用键的当前环境值,不分发同组其它键

### Requirement: 声明 diff 驱动再审批

控制面 SHALL 计算相邻部署间 manifest 的声明 diff;仅当 grants 或 domains 声明变化时,应用 × 环境 SHALL 重新进入待审批;其它字段(构建、env、volumes)变化 SHALL NOT 触发再审批。

#### Scenario: 无 diff 不过闸

- **WHEN** 两次部署间 grants 与 domains 声明未变
- **THEN** 已批准的集成状态保持,部署不等待审批

#### Scenario: 新增 grant 触发再审批

- **WHEN** 新版本 manifest 新增一条 grant
- **THEN** 该应用 × 环境重新进入待审批,新增 grant 在批准前不生效
