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

## 独立黑盒复验（2026-11-03，Air/Hermes + 受控测试网关）

复验方式：MBP 侧受控测试网关（凭据不出本机）经 SSH 隧道暴露给 Air，Hermes 仅调用无鉴权 `POST /run-suite` 黑盒跑断言，连跑 3 次评估稳定性；未登录任何系统、未接触凭据。原始产物见 `docs/history/auth-e2e-2026-11-03/`（report.md + run1/2/3.json）。

稳定性：3 次套件全部 7/7（累计 21/21，零 flaky，结果逐字节一致）。

独立复验结论（Hermes）：链路在套件断言层面闭环成立；证据分层——强闭环 C1/A1/A3；C2 安全判据达成但错误码为 500（质量差）；C4 只有标志位推断缺负向观测。另确认 A1 `sessionPurpose=normal` 为预期（purpose 只区分 normal/password-change，SSO 来源标记在 authMethod）。

## 收尾补验（2026-11-03，按独立复验建议）

- **C2 错误码修正**：state/redirectUri 拒绝从裸 Error（→500）改为结构化 `BadRequestException`（`code: "invalid_state"`, 400）；feishu.spec 锁定 `getStatus()===400` + `code: "invalid_state"`。
- **C4 负向观测补齐**：`POST /auth/identifiers/claims` 实测命中 enforced 域名邮箱 → **403 + `code: "ssoRequired"`**（`msg=该邮箱所属企业要求统一经企业身份源登录`）。
- **业务码透传修正**：异常过滤器此前把结构化业务码覆写为 HTTP 状态码（生产环境与测试环境不一致，SDK 的字符串 code 解析拿不到 `ssoRequired`）；两过滤器改为保留结构化 code、无则回落状态码。
- **claim 门禁顺序修正**：策略拒绝（ssoRequired）先于发信通道就绪判定——enforced 拒绝独立于基础设施状态可见，不被 503 掩盖；sqlite 用例锁定（发信不可用时仍先报策略拒绝）。

复跑结果（本地受控环境，2026-11-03）：套件 8/8（C1 全链、C2 400+会话未建立、C3/C4、C5 403 ssoRequired 负向、A1 票据换会话、A2 发布路由、A3 公开配置）；optimus-api 全量 1187 用例通过。
