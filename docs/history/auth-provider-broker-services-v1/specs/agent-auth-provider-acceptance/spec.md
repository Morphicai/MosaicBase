# Spec Delta

## Purpose

为开发者和 Agent 提供稳定可组合的 API 调用与验收证据，能够从供应商实例配置、方法导入和发布一直验证到平台账号、Cookie 会话及撤销，并区分本地模拟和真实外部登录。

## ADDED Requirements

### Requirement: Config to session CLI acceptance
CLI SHALL 支持组合平台 API 完成实例配置、方法发现／导入、检查、Realm 发布、注册／登录、session、refresh、logout 和撤销；身份状态 SHALL 能跨 CLI 进程安全复用。

#### Scenario: Provider password round trip
- **WHEN** Agent 配置并发布 Better Auth 密码路径，注册后退出并再次登录
- **THEN** API 验收获得相同平台 userId，刷新和退出符合真实 Cookie 状态

### Requirement: Safe evidence and external limits
验收报告 SHALL 记录实际 HTTP 结果及场景结论，不输出 token、密码或 Secret；fixture SHALL NOT 被报告为真实 Google/Auth0/Supabase 成功。CLI SHALL 不新增固定业务 CI 流程。

#### Scenario: Missing external credential
- **WHEN** 真实 Google 未配置或用户未完成授权
- **THEN** 对应场景保持待验收，已通过的本地场景单独报告
