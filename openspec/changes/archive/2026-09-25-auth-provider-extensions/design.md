# Design

## Context

Provider Runtime 已定义统一结果；扩展不能通过把任意代码导入认证中心来获得该结果。

## Goals / Non-Goals

**Goals:** 为审核代码和开发者私有协议提供安全扩展路径。

**Non-Goals:** 不提供未审核第三方 npm marketplace 或动态代码执行沙箱。

## Decisions

### 两种扩展路径

npm Driver 只用于一方/二方受审核代码，Remote Provider 用于第三方。两者都消费独立 contract 包并跑 conformance suite；后者使用现有 service identity 模型加新 grant。

Remote Provider 的响应不是“HTTP 200 就可信”：Auth 以自己的服务身份调用固定 endpoint 并附上
一次性 transaction ID；响应还必须带以 Remote Provider 自身服务身份签发、audience 为
`AUTH_SERVICE_KEY` 的 `X-Optimus-Service-Assertion`。Auth 校验签名、service key、服务目录
enabled 状态和 `identity:assert` grant，然后才接收其统一身份结果。请求与审计只含公开
Connection 配置和 transaction ID，不含 credentialRef 解析出的密钥。

## Risks / Trade-offs

- [远程 Provider 成为身份伪造点] → 显式注册、service token、identity:assert、超时和审计。
- [npm 供应链风险] → 构建期 lockfile/allowlist 与审核，不运行时加载。

## Migration Plan

先交付 mock Remote Provider 和契约测试，完成一次服务身份 E2E 后再开放真实开发者登记。
