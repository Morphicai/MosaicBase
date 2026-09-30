# 联邦基础验收（2026-09-30）

基准 e6e7991 + 本轮工作树；这是本地 fixture/构建证据，没有真实外部 Google 授权。

## 实际检查

- API 的 8 个相关 suite：78 项通过，含标准 OIDC/JWKS、nonce/issuer/audience/azp/iat/再认证时间、Remote 独立签名与当前 grant/注册 origin、scope/配置改变、jti 重放、公钥轮换、目录 SQLite 和 HTTP→SQLite→平台 Cookie。
- Contract：8 项通过，含有界 accessTokenType 元数据、真实凭据拒绝及上下文匹配。
- Remote sample：4 项通过，含供应商自有私钥、错调用方、敏感输出、新 endpoint 的真实 HTTP、旧 /assert 404 和重复完成 401。
- `pnpm --filter nest-service build` 通过；Node 22.22.1。
- Linux 临时工作目录生成新增依赖条目，仅合入 jose 6.2.12、oauth4webapi 3.8.8、openid-client 6.8.8，保留全部既有 package/snapshot 解析；宿主 filtered frozen 安装通过。
- OpenSpec strict、Birdview 地图/活动验证、git diff --check 通过。

## 交付边界

平台 begin/complete 与 RCAM/Session 保留；供应商标准 OIDC 无私有 ticket。必要 Remote 用 optimus.auth-credential/v1，签名内包含身份和固定上下文，普通 service token 不当用户证明。

供应商账号锚点为平台内部构造的 providerAccountIdentity，原始 Google canonicalIdentity 仍单独核验；两者可同时使用现有 CanonicalIdentity 表。实例关系尚需方法管理变更接通到管理员操作；有字段和准入不代表整个实例控制台完成。

本轮没有新增数据库结构，不需要新迁移；SQLite 测试复用现有目录 schema。没有安装/运行 Better Auth、接 SMS、实现 Microsoft、完成 Supabase Google 或真实 Google/Auth0 OAuth 验收。运行镜像版本已更新，但没有宣称完整生产镜像构建验收。

## 检查中的调整

Jest 27 VM 不支持原生 ESM require 与部分 Node Web globals。产品通过 Node 22 builtin-module API 使用原生 loader，fixture 仅补真实 Headers/Response/Request 类，没有 mock JOSE/OIDC 或签名。直接全项目 tsc --noEmit 会被既有 fast-check 现代声明解析阻断；正式 Nest build（排除测试）已通过，相关测试单独编译/执行通过。

更新现有测试的标准 token response/iat 与会话认证时间参数；未保留只为旧调用形状的兼容分支。
