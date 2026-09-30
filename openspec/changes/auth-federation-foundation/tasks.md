# Tasks

## 1. 协议验证基础

- [x] 1.1 固定 openid-client/jose 与 Node 运行边界，Linux 生成 lockfile、宿主 frozen 安装及 API 构建通过。
- [x] 1.2 使用成熟 OIDC/JOSE 替换手写验签/响应验证，真实本地 HTTP fixture 验证 Code/PKCE、签名、issuer/audience/azp/nonce/state、时间和错误回调。

## 2. 必要 Remote 凭据

- [x] 2.1 Contract 重写为固定事务/身份签名负载；删除无调用的 redirect/ticket 形状；序列化、敏感输出和上下文替换测试通过。
- [x] 2.2 Remote sample 与平台使用供应商私钥/JWKS、现有服务 grant/身份和原子消费；HTTP 验证错签名/受众/scope、过期、重放、权限撤回与凭据失败，不保留旧 /assert。

## 3. 锚点与平台闭环

- [x] 3.1 受审核供应商账号锚点通过固定 Domain/Integration/RP 准入；SQLite 验证多路径同 userId、错误 namespace、伪造 Google、邮箱变化和归属冲突。
- [x] 3.2 平台 HTTP fixture 验证认证→RCAM→Session、补证与失败不发会话；API/相关包构建、spec 严格验证和 diff 检查通过，更新当前事实/图与验收记录。
