# 手动体验闭环指南（identity-source-method-application）

日期：2026-11-03｜状态：**可手动体验闭环版本**（收尾批次已合入工作区，待 commit）

## 0. 本版闭环了什么

Air 深度 review 后的收尾批次（P1 + P0 裁定实施）：

| 项 | 结论 | 实现位置 |
| --- | --- | --- |
| H1/D10 | enforced 是**标识级约束、全局生效**，允许集=任意应用声明方并集——堵掉「换应用绕过 ssoRequired」 | `auth-sso-enforcement.ts`、`client-identity-directory.service.ts`、`account-identifier-claim.service.ts` |
| H2/D11 | 预绑定门禁/管理端方式列举按 **completionPolicyRef 泳道**判定，第三应用可复用 admin-prebind | `admin-identity-link.service.ts`、`auth-provider-runtime.service.ts`（adminPublicConfig） |
| M1 | `(sessionIssuerRef, completionPolicyRef)` 组合一致性校验 | `auth-control-plane.service.ts`、`auth-application.entity.ts` |
| M2 | 完成泳道未知归属/停用应用/未知 ref **一律 deny**（不再回落 client-jit 开号） | `auth-provider-runtime.service.ts:completionLane` |
| M4 | 来源停用 → 派生方式不参与路由与强制（防 enforced 域名锁死） | `auth-login-domains.ts`、`auth-sso-discovery.service.ts` |
| M5 | 预绑定 REVOKED / 解发布 / 来源纪元 bump → 管理会话即时失效（与 C 端吊销同构） | `admin-session.service.ts`、`admin-sso-completion.service.ts` |

回归：optimus-api 全量 **1217 用例 0 失败**；`openspec validate --specs --strict` **87 passed / 0 failed**（另 3 条 INFO 级长文本提示，非失败——Hermes 的「3 失败」为误报）；`git diff --check` 干净。

## 1. 体验栈（已在本机运行）

| 服务 | 地址 | 用途 |
| --- | --- | --- |
| Core（optimus-api） | http://127.0.0.1:8084/api | 统一认证链 |
| 管理后台（mosaic-admin） | http://localhost:8090 | 三段式身份工作区、SSO 配置 |
| Keycloak（demo realm） | http://127.0.0.1:8180 | 企业身份源（IdP） |

管理员凭据在 git-ignored `.env.auth-e2e.local`（不打印值）；Keycloak 测试账号密码在 `/tmp/kc-alice.pw`（600 权限）。

## 2. 建议体验路径（约 20 分钟）

### A. 标识符优先发现 + 强制 SSO（C 端）
1. 打开管理后台 → 三段式身份工作区 →「登录方式」页，确认企业方式声明了 `loginDomains`（如 corp.test）。
2. 到 C 端登录面板输入 `alice@corp.test` → 发现应答路由到企业 IdP（`mode:"sso"`）。
3. 负向：对该邮箱走本地密码/验证码路径 → 服务端 403 `code:"ssoRequired"`，不建会话、不写 Cookie。
4. 正向：经企业 IdP（Keycloak alice）完成登录 → 会话建立、企业邮箱绑定。

### B. 管理端 SSO（admin-prebind）
1. 管理后台 → 预绑定：为管理员账号登记 issuer+subject（对应 Keycloak 用户）。
2. 管理端登录页 → 企业 SSO 按钮（来自 `auth/admin/public-config`）→ Keycloak 登录 → 一次性 ticket → BFF 会话。
3. 吊销等价（M5）：超管解除预绑定 / 停用方式 → 该管理员在途 SSO 会话**即时失效**（无需等 2h 过期）。

### C. 本轮加固点的可观察行为
- **H1**：注册第三个应用（`createApplication` 引用 client-jit）并发布本地密码方式——对其它入口用 enforced 域名的邮箱登录/换绑，**依然被拒**（不再可绕过）。
- **H2**：注册 `partner-console`（admin-ticket + admin-prebind）→ 可为其方式登记预绑定、其 redirect 方式出现在 `admin/public-config?applicationKey=partner-console`。
- **M2**：把应用行 `enabled` 置 0 → 该应用事务完成被拒（不再回落 JIT 开号）。
- **M4**：停用某来源 → 其派生方式的域名声明不参与发现与强制（域名可被其它方式重新声明）。

## 3. 未闭环 / 有意留待

- **3.1/3.2 抽包**：`op_auth_admin_identity→op_sys_user` 硬外键与 `AdminSessionService→AuthConnectionEntity` 反向依赖仍待去 FK（本次新增了绑定行查询，抽包清单需一并纳入）。
- **M3**（admin 域名门禁顺序绕过，spec/实现/测试三方口径）、**L1**（护栏语义化）、**L2/L3**（死代码/entryDomain 半迁移）、**L5**（i18n 纯格式噪声）——按 review 的 P2/P3，未在本批做。
- **M6** 已核实为误报，无需修。

## 4. 复现验证命令

```sh
cd packages/optimus-api && npx jest --config jest.unit.config.js --silent   # 1217 用例
cd ../.. && openspec validate --specs --strict                                # 87 passed
node --test scripts/check-docs.test.mjs && pnpm check:ports                   # 文档/端口
git diff --check
```