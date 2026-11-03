# 联调复验留档（tasks 4.3）

日期：2026-11-02。环境：本地 Core :8084、Admin BFF :8090、自托管 Keycloak :8180（realm `demo`），夹具账号 alice。全部在新模型（来源 → 方式 → 应用 + 发布记录、统一链、车道分发）下复跑。

## C 端线（scripts/auth-sso-probe.sh）

1. `POST /auth/discover`（alice@corp.test）→ `mode: sso`，realm `default-client`，命中方式 `oidc-12431236-oidc-36f68f6c`（即 P1 迁移后来源行派生的方式行），`enforced: true` —— 域名策略在方式层生效，发现目录按发布记录过滤。
2. 统一链 begin → Keycloak 授权地址 → 提交凭据 → Core callback 302。
3. `GET /auth/session` → 200，`email alice@corp.test`、`emailVerified: true` —— `oidc-domain-email` 证明采信与 JIT 归属正常。

## 管理端线（scripts/auth-admin-sso-probe.sh）

1. `GET auth/admin/public-config` → 管理端方式「Keycloak 管理端」在列（发布到 `admin-app` Realm）。
2. 统一链 begin（`applicationKey: "admin-app"`，旧独立 begin 端点已删除）→ Keycloak 授权地址。
3. 提交 alice 凭据 → Core callback 302 → 命中预绑定身份，302 至 Admin `/sso/callback` 并携带一次性票据（`admin-prebind` 车道出口）。
4. BFF 换会话：303 回工作区，HttpOnly 管理会话 Cookie 写入；`GET /api/session` 返回正常会话。

两条链路共享同一 begin/callback/complete 路径，出口差异仅由事务所属应用行的完成策略车道决定；浏览器侧不出现事务 ID 与密钥材料。
