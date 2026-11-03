# REVIEW.md — identity-source-method-application 独立深度评审

评审人：Air（Hermes）｜日期：2026-11-03｜性质：只读评审——除本报告 `REVIEW.md` 外未修改 `~/auth-change-review/` 下任何文件，未 push，未动 `~/.hermes` 配置

---

## 0. 评审方法与证据边界

**材料**：`auth-change-review.patch`（f7b0360..HEAD，165 文件，+10589 / −2344）+ 解包代码树。

**方法**：先读 patch 统计与 `design.md`(D1-D9)/`tasks.md`/`specs/*`，再按「spec requirement → 实现 → 测试」三向对照读实现；对可执行的校验与测试在**只读副本**（`~/.hermes/cache/scratch/auth-run`）上真实执行。

**关键前提已验证**：在代码树上执行 `git apply --check --reverse auth-change-review.patch` 返回 0 —— 代码树即 HEAD 状态，我读到的文件就是变更后的代码。

**我实际执行并通过的检查**：

| 检查 | 结果 |
| --- | --- |
| `git apply --check --reverse`（树 == HEAD） | 通过 |
| `node --test scripts/check-docs.test.mjs` | 8/8 通过 |
| `node scripts/check-port-allocation.mjs` | 通过 |
| `node scripts/check-licenses.mjs` | `{ok:true, packages:35, distributable:13}` |
| `node scripts/check-admin-ui.mjs`（副本，含依赖） | `{ok:true, files:46, interfaceKeys:436}` |
| `openspec validate --changes --strict` | 8/8 通过（含目标变更） |
| `openspec validate --specs --strict` | **84 通过 / 3 失败**（见 M6） |
| jest `src/system/client-auth`（副本，50 套件） | **386/386 用例通过** |
| jest `src/migrations` + `src/system/user` + `src/shared`（43 套件） | **197/197 用例通过**；1 个套件编译失败（见 L9，与本变更无关） |
| jest **optimus-api 全量**（副本，`jest.unit.config.js` 白名单全量） | **170 套件中 163 通过 / 6 失败 / 1 跳过；1225 用例中 1199 通过 / 5 失败 / 21 跳过**。5 个失败全部落在本变更**未触及**的存量套件（`business/contact/*`、`system/document/*` 的 Nest DI 解析失败，`sensitive-word-validation.decorator.spec` 引用不存在的模块，`setup/initialize-system-rollback.property.spec` 60s 超时），patch 中这 6 个文件的命中数为 0 → **与本变更无因果关系** |
| mosaic-admin `typecheck` / `test` | RC=0 / 66 通过 0 失败 |
| `git diff --check` 等价检查（冲突标记、行尾空白） | 0 冲突标记、0 行尾空白 |

**未能复核的项（环境限制，非代码缺陷）**：
- 材料**没有 `.git`**，因此 `check:docs`、`check-legacy-client-auth-references`（两者都依赖 `git ls-files`）无法运行；也**无法从历史核对「旧管理端 begin 端点被删除」这个动作本身**——见 §4 的说明。
- `verification.md` 记的「optimus-api 全量 1187 用例通过」在本环境**未逐字复现**：我跑出 1225 用例 / 1199 通过 / 5 失败（失败项与本变更无因果关系，见上表）。计数与失败项都不同，建议在留档里注明跑法与排除项，否则后来者无法判断哪一版才是基线。

---

## ① 方向判定：**正确（主干成立），但「应用是数据」只走通了三分之二 —— 不是迷失，是三个未收口的支点**

### 成立的部分（有代码证据）

1. **三层边界真的落地了，不是纸面分层。**
   - 来源层拒收消费策略：`onboarding/provider-onboarding.registry.ts:10-11` 归一化时遇到 `loginDomains/ssoEnforced` 直接抛错，manifest `runtimePublicFields` 已剔除（`provider-onboarding.registry.spec.ts:88-99` 钉住）。
   - 方式层唯一权威：`auth-login-domains.ts:76-92` 的 `collectLoginDomainClaims` 只读 Connection 自身 `publicConfig`，不再向来源合并；`auth-provider-source.service.ts:48-52` 在解析时显式剥离两键后才进指纹。
   - Realm 持标量 `applicationKey`（`entities/auth-realm.entity.ts`），Connection 不再持归属（`dto/auth-control.dto.ts:119-120` 注释 + 迁移 `1793020000000` 删列），方式归属只经 `binding → realm` 发布关系。
2. **零兼容是真执行的**：DB `entry_domain` 列在迁移里删除（`migrations/1793020000000-AuthApplication.ts:60-61`），无兼容列、无双写、无旧端点别名；`docs/AUTH_ADMIN_SSO.md:11` 明确把旧模型指向 git 历史。
3. **统一链四道关卡自洽且相互独立**（这是我重点复核的安全面，结论见 §3）：
   - 关卡① 写入侧：`createRealm` 要求 `applicationKey` 指向已注册启用的应用行（`auth-control-plane.service.ts:215-219`），归属创建后不可改。
   - 关卡② 发布侧：`bindConnection`/`updateBinding` 对 admin 入口拒收域名与内置密码（`:270-277`、`:326-336`），域名应用内唯一性按发布桶复核（`:592-603`）。
   - 关卡③ 事务侧：begin 声明 vs Realm 归属同值判定（`providers/auth-provider-runtime.service.ts:88-104`）、complete/actionSource/challengeStatus 三处统一用「事务冻结的 applicationKey ↔ 当前 Realm 行」+ binding 存在性（`:214`、`:389-390`、`:426-431`）。事务 applicationKey 只来自服务端 Realm 行，回调请求无法声明。
   - 关卡④ 完成侧：唯一分叉点是 `completionLane()`（`:491-499`），admin 泳道提前 return、不进 `ClientSessionService`；client 泳道拿不到 `AdminSessionService`。两域互不可达。
4. **测试是行为级的，不是桩测试**：`sso-enforcement.http.sqlite.spec.ts`、`sso-discovery.http.sqlite.spec.ts`、`auth-application-control.http.sqlite.spec.ts` 都是真 HTTP + SQLite + 真 Runtime；386 个 client-auth 用例我在副本上全绿（首跑有 1 个套件因我副本里 `auth-sdk` 未构建而失败，补齐构建后 23/23 通过，非代码问题）。
5. **异常处理没有掩盖性 catch**：全模块无空 catch；仅有的吞异常点（发现目录 fail-open、解密失败跳过历史行、单方法解析失败 continue）都带了「为什么可以吞」的注释，且服务端强制判定直查库不走缓存（`auth-sso-enforcement.ts:15`）。

### 有偏差的部分（方向对，收口没做完）

- **「行为差异全部来自行内能力引用」只在完成出口成立。** 发布准入、预绑定登记、管理端方式列举仍然是 `=== admin-app` 式硬编码（见 H2、L1）。后果是 spec 里明写的「第三应用复用内置策略零代码」场景**实际上跑不通**。
- **`sessionIssuerRef` 是只写列**（M1）：spec 承诺的「按 `sessionIssuerRef`/`completionPolicyRef` 分流」只实现了一半。
- **「按应用隔离的强制 SSO」×「全局共享账号目录」组合出跨应用绕过的口子**（H1）：这是设计层取舍，需要显式裁定，而不是留给实现去兜。

**判定：方向正确，未迷失。** 但三个支点不收口就进 P3 抽包，会把「半套数据驱动」原样搬进新包，返工成本翻倍。

---

## ② 问题清单（按严重度排序）

### 高

**H1｜强制 SSO 的作用域跟随事务/会话所属应用，而账号目录是全局共享的 → 换个应用即可绕过 `ssoRequired`**

- 位置：`auth-sso-enforcement.ts:17`（`loadEnforcedLoginDomains(src, applicationKey)` 按应用收敛）、`client-identity-directory.service.ts:232`（用 `identity.applicationKey` 选桶）、`account-identifier-claim.service.ts:54-57,69,110`（用会话 `realm` 选桶）。
- 失败场景：按 spec 场景 3 注册第三个应用（如 `partner-console`，引用 `client-jit`）并建 Realm、发布一个本地密码方式；某员工的 `corp.com` 在 client-app 被 enforced。该员工经 partner 入口密码登录 → `resolveOrCreate` 以 `applicationKey=partner-console` 判定 → partner 桶内无 enforced 声明 → **放行并签发 C 端会话**。标识绑定路径同理（会话 `realm` 属 partner 即按 partner 桶判定）。
- 现状可利用性：**仅内置两应用时不可利用**（admin 泳道不走 `resolveOrCreate`、不签发 C 端会话）；一旦按 spec 落地第三个会签发会话的应用即成立。注意 M2（应用行缺失回落 client-jit）会让它在内置两应用下也提前成立。
- spec 冲突：`specs/tenant-sso-domain-routing/spec.md:59`「强制语义按应用隔离」与 `specs/unified-auth-chain/spec.md:19`「判定 SHALL 只依据服务端持久化的方式声明与已验证标识」——两者都对，但没回答「**跨应用共享账号时，enforced 是账号属性还是应用属性**」。
- 建议：先在 design 里补一条 D10 明确裁定（我的建议：enforced 对**标识**全局生效、按**声明它的应用**收敛判定范围，即账号进入任一被 enforced 的应用桶即受约束），再改实现。

**H2｜第三应用复用 `admin-prebind` 泳道跑不通：预绑定登记与管理端方式列举硬编码 admin-app**

- 位置：`admin-identity-link.service.ts:54-57`（登记前置 `isPublishedToAdminApp`）、`:126`（判定 `authEntryDomainOf(realm) === AuthEntryDomain.ADMIN`，第三应用会被折叠成 CLIENT 而拒绝）；`providers/auth-provider-runtime.service.ts:250`（`adminPublicConfig` 只列 ADMIN Realm）。
- 失败场景：注册 `partner-console` 并引用 `admin-prebind`（正是 `identity-application-model/spec.md:45-47` 的场景 3）→ 无法为它登记任何预绑定身份（一律「只能为已发布到管理端应用的方式登记」）→ 登录必然命中 `ForbiddenException 该身份未绑定管理员账号`；它的 redirect 方式也不出现在任何公开方式清单里（`public-config` 走 client 过滤、`adminPublic-config` 走 admin 过滤）。**零代码新增应用的承诺在这个泳道上不成立。**
- 测试缺口：现有套件里没有「第三应用跑 admin 泳道」的用例（`auth-application-control.http.sqlite.spec.ts` 只验到注册 + 发布关系读出）。

### 中

**M1｜`sessionIssuerRef` 只写不读；两个能力引用可组合出互相矛盾的行为**

- 位置：写入/校验 `auth-control-plane.service.ts:62-63`、`dto/auth-control.dto.ts:68-69`、实体 `entities/auth-application.entity.ts:29-34`；实际分发 `providers/auth-provider-runtime.service.ts:494-499`（admin 泳道硬编码调 `adminCompletion`）、`:529`（client 泳道硬编码 `sessions.issueFor`）。全仓 grep：`sessionIssuerRef` 除实体/DTO/控制面读写/迁移播种外**零读取点**。
- 失败场景：`createApplication({sessionIssuerRef:"admin-ticket", completionPolicyRef:"client-jit"})` 校验通过（两个 ref 各自都在注册表内，**无组合一致性校验**）→ 该应用登录走 JIT 并签发 C 端会话，`admin-ticket` 形同虚设；反过来 `admin-prebind + client-session` 同理。
- spec 冲突：`specs/identity-application-model/spec.md:35`「会话签发与完成策略 SHALL 按事务所属应用行持的能力引用（`sessionIssuerRef`/`completionPolicyRef`）分流」。
- 附带：`COMPLETION_LANES = Object.fromEntries(KNOWN.map(ref => [ref, ref]))`（`:544-545`）是恒等映射——所谓「注册表」目前只是两个字符串的白名单，handler 选择仍是硬编码 if。

**M2｜完成泳道对「未知/停用应用行」回落 `client-jit`，注释写 fail-closed 实为 fail-open**

- 位置：`providers/auth-provider-runtime.service.ts:542-550`（`findOne({applicationKey, enabled:true})` 查不到 → `?? "client-jit"`），注释 `:542` 写「未知归属/未知 ref 一律落 client-jit(fail-closed…)」。
- 失败场景：把 `op_auth_application` 里 `admin-app` 行 `enabled` 置 0（或行被删）→ 管理端 SSO 事务落入 client-jit → **为管理端身份自动创建 ClientUser 并签发 C 端会话**，管理端登录页变成开号入口。`client-jit` 是最宽松的泳道，把它当默认值与「fail-closed」的语义相反。
- 触发条件评估：控制面目前没有停用应用的端点（grep 无 `AuthApplicationEntity` 的 update/save 路径），所以今天只能靠直接改库触发——但既然实体有 `enabled` 列且被查询，回落方向就应当是 **deny**（拒绝完成 + 审计），而不是 JIT。

**M3｜「管理域不受理域名」护栏是顺序依赖的，可两步绕过；spec 文本与实现不一致，测试把实现钉成了契约**

- 位置：写入侧 `auth-control-plane.service.ts:550-561` 只在「**仅**发布到 admin」（`apps.size===1 && has(ADMIN)`）时拒绝；发布侧 `:270-277` / `:326-336` 才是绝对拒绝。
- 失败场景：①先 `bindConnection(adminRealm, enabled=true)`（此时方法无域名，放行）→ ②再 `bindConnection(clientRealm)` → ③`updateConnectionConfiguration` 写 `loginDomains`（`apps={admin,client}`，size=2，不触发拒绝）→ **一条已启用发布到 admin-app 的方式带着登录域名存活**。
- spec 冲突：`specs/auth-control-plane/spec.md:7`「admin-app 方式 SHALL 拒绝保存登录域名」+ 场景「管理域不受理域名」。
- 测试问题：`auth-control-plane.service.spec.ts:136-151` 明确注释「双绑定下 apps 非 admin-only，声明被接受」并把这个行为断言为正确——**测试固定的是实现而不是 spec**。实际影响有限（admin 桶的 enforced 判定当前无消费方），但 spec/实现/测试三方必须对齐一个说法。

**M4｜来源（integration）停用不级联停用派生方式 → 违反本变更新写的 spec 条款，且可造成 enforced 域名锁死**

- 位置：`onboarding/auth-provider-integration.service.ts:161-167`（`setIntegrationStatus` 只改来源行，不碰派生 Connection）；`auth-sso-discovery.service.ts:69-89` 与 `auth-sso-enforcement.ts:20-34` 只看 `connection.enabled/archivedAt`，**不看来源是否启用**。
- 失败场景：停用某企业 IdP 来源 → 其派生方式仍 `enabled=true` → ①发现目录仍把 `corp.com` 路由到它（用户被引导到必然失败的入口，`begin` 里 `resolve()` 抛 NotFound → 404）；②该方式的 `ssoEnforced` 仍在生效 → 同域名账号经其它方式登录一律 `403 ssoRequired`。**结论：该域名全员锁死，且唯一的「正确」路径也点不进去。**
- spec 冲突：`specs/tenant-sso-domain-routing/spec.md:9`「来源停用时其派生方式 SHALL 不参与路由与强制」（本变更 MODIFIED 的条款，未实现）。

**M5｜解除预绑定 / 解除发布 不使既有管理会话失效（与 C 端吊销不对称）**

- 位置：`admin-identity-link.service.ts:102-119`（revoke 只改状态）；`user/admin-session.service.ts:78-84`（SSO 会话只校验来源 Connection 行的 enabled/archived/sessionVersion，**不看 `AdminAuthIdentity` 行**）；`auth-control-plane.service.ts:344,364`（`revokeByRealmConnection`/`revokeByConnection` 都是 `ClientSessionService` 的方法，管理会话没有对应撤销）。
- 失败场景：①超管解除某管理员的 SSO 预绑定 → 其在途管理会话继续有效至 `record.expiresAt`（prod `refreshExpiresIn=2h`），期间 `renew()` 照常换发新 token；②把方式从 admin-app 解绑（`updateBinding enabled=false`）→ C 端会话被撤销，**管理会话不撤销**。
- 评估：有界（2h，不续期 `expiresAt`）、非提权；但与本次「吊销等价性（任务 5.2）」的立意不一致，属于同一类问题的半成品。

**M6｜`openspec validate --strict` 在 HEAD 上不通过，tasks 3.4/4.4 的验证声明不成立**

- 证据：`openspec validate --specs --strict`（CLI `@fission-ai/openspec@1.16.0`）→ **84 通过 / 3 失败**：`auth-provider-extension`、`auth-ui-presentation`、`seed-governance`，失败原因均为「Requirement text > 500 characters」的 strict 规则。
- 其中 `auth-provider-extension` 的超长需求正是本变更新增的 **「Adapter 注册契约与来源目录形态」**（575 字符，任务 3.4 交付物）——即 **3.4 的「验证：openspec validate --strict」在当前 HEAD 复跑不通过**。另两项为既有失败，与本变更无关。
- `openspec validate --changes --strict` 8/8 通过（目标变更本身合规），所以这更像「验证命令写得不精确 + 新增内容踩了 strict 规则」，不是结构性问题——但 4.4 已勾选，需要改文本或改验证口径。

### 低

**L1｜「无 applicationKey 值分支」护栏测的是拼写，不是语义** — 见 §3-H1。
**L2｜死代码/死 API**：`resolveSplit`/`policyConfig` 全仓零调用方（`auth-provider-source.service.ts:31,49,65`，D8 承诺的「两段式读取、调用方各取所需」没落地）；`assertLoginDomainPolicy(_entryDomain, …)` 首参三个调用点全传 `undefined`（`auth-control-plane.service.ts:174,355,417` vs 定义 `:550`）；`toProviderConnection` 定义未用（`auth-provider-runtime.service.ts:603-605`）。
**L3｜`entryDomain` 半迁移**：DB 列已删，但 API 层保留 `CreateAuthRealmDto.entryDomain` 与 `applicationKey` 双字段并带优先级（`dto/auth-control.dto.ts:44-53`、`auth-control-plane.service.ts:212-223`），响应仍回 `entryDomain`（`:235,524`），管理端 UI 有 13 处读它并写 `?? (entryDomain==="admin" ? …)` 的兜底（`auth-workspace.tsx:264,445,449,457,1085,1157,2129`、`auth-management.ts:167`）。旧词汇在三个层面各留一半。
**L4｜为一个业务码改了全局异常过滤器的 `code` 语义**：`shared/libs/log4js/exceptions-filter.ts:31-33`、`http-exceptions-filter.ts:36-39` 把 `code` 从「恒等于 HTTP 状态码」改为「异常负载里是字符串就透传」。目的是让 `ssoRequired` 透传（合理），但这是**跨全站 API 契约的变更**，任何按数字 `code` 解析的消费方都会拿到字符串。变更理由写在注释里，但 design/tasks 未登记这条跨域改动。
**L5｜i18n 双文件整文件重排**：`mosaic-admin/src/lib/messages/{zh-CN,en-US}.json` 各 1119+/1056−，缩进从 2 空格改成 4 空格，**2112 行纯格式 churn 占整个 diff 的 20%**，把真正新增的界面词条淹没在噪声里（review 不可读）。
**L6｜性能**：`loadEnforcedLoginDomains` 每次调用全表 `find()` connections+bindings+realms（`auth-sso-enforcement.ts:20-24`），而 `resolveOrCreateOnce` 一次登录会调它两次（`client-identity-directory.service.ts:90` 与 `:169`，found 分支重复判定）；`summary()` 对每条 Connection 各做 2 次发布关系查询（`auth-control-plane.service.ts:492-495` + `:516-520`）。当前数据量无感，抽包后成为包内热点。
**L7｜`complete` 的非票据路径没有 owner 校验**（`auth-provider-runtime.service.ts:398-401`）：只有带 `completionTicket` 时才 `readOwnedTransaction` 验 `transactionToken`；redirect/form 且 driver 有 `complete` 时，任何知道 transactionId 的调用方都能打到 `driver.complete`。实际利用需要上游 authorization code，风险低，且**疑似改动前既有**（本 diff 未动该判定），列出供确认。
**L9（环境外）**：`src/shared/decorators/__tests__/sensitive-word-validation.decorator.spec.ts` 编译失败（引用了树里不存在的模块），不在本 patch 内，属既有坏测试。

---

## ③ hack 形态清单（团队担心的「在修复循环里迷失」，诚实回答）

**结论：没有发现掩盖性 hack（空 catch、被注释掉的断言、`.only/.skip`、TODO 挂账、兼容端点别名——这些我都专门扫过，auth 相关代码里为 0）。但有 6 处「为了让检查通过而让检查变松」的形态，按危险度排序：**

1. **护栏测拼写、不测语义（最需要修）**
   `__tests__/no-application-key-branch.spec.ts:22-32` 只用正则抓 `=== "admin-app"` 字面量，并白名单 `auth-application-domain.ts`；扫描范围还只覆盖 `client-auth/`（跳过 `__tests__`、不覆盖 migrations）。而代码实际用的是 `AuthEntryDomain.ADMIN` 常量——**换一种写法即可绕过**。实测：client-auth 非测试代码里按归属值做**行为分支**的有 **7 处**（`auth-control-plane.service.ts:270,327,558`、`auth-provider.controller.ts:43`、`admin-identity-link.service.ts:126`、`providers/auth-provider-runtime.service.ts:250,265`，另有 `:88` 的缺省 key 选择），**全部通过了这个「基线」**；另有 4 处属于响应塑形/字面量解析（`:235,524,779`、`auth-entry-domain.ts:26-27`），可接受。**测试断言的是「没人用这个字面量」，而 spec 要的是「不按归属值决定行为」。**
2. **测试把实现钉成契约**
   `auth-control-plane.service.spec.ts:136-151` 用注释承认「双绑定下声明被接受」并断言其为正确——与 spec「admin-app 方式 SHALL 拒绝保存登录域名」直接冲突（M3）。同类：`auth-entry-domain.spec.ts` 断言 `parseAuthEntryDomain("partner-console")` 为 `null`，等于把「旧 entryDomain 通道拒绝第三应用」固化成不变量。
3. **只写列 + 恒等注册表（半套数据驱动）**
   `sessionIssuerRef` 零读取（M1）、`COMPLETION_LANES` 是 `ref→ref` 恒等映射。表面上「行为差异来自能力引用」，实际只有一个 ref 真的在分发。
4. **复制粘贴变体的门禁**
   admin 发布门禁在 `bindConnection`（`:270-277`）与 `updateBinding`（`:326-336`）各写一遍，靠一条 `// review 修复：updateBinding 不得绕过` 的注释维系；而第三条路径（`updateConnectionConfiguration` 写域名）用的是**另一套更弱的规则**（`:550-561`），于是出现了 M3 的顺序绕过。这类「同一规则三处三写」是下一轮 review 最容易再出问题的地方。
5. **过程噪音注释**
   `client-auth` 非测试代码里 **41 处** `review` 字样（如 `admin-sso-completion.service.ts:93,134`、`auth-login-domains.ts:11`、`auth-control-plane.service.ts:324,726`），另有「任务 5.2」这类编号引用。它们多数在解释**为什么**（有价值），但「(review 修复 6)」这类过程叙事会在下一次重构后变成误导。规模评估：占该模块注释的约 1/5，**尚可接受，但不应再增长**。
6. **`jest.unit.config.js` 的 `testMatch` 显式白名单**
   配置注释自述「新增模块的测试必须往这里加一行，否则写了也不会被执行」。我核对过：本变更新增的 32 个 spec 全部落在 `**/client-auth/**`、`**/migrations/**`、`**/user/__tests__/**`、`**/guards/**`、`**/log4js/**` 白名单内，**都能被执行**（实跑 50 套件对上 `find` 的 50 个文件）。但这个机制本身是「测试静默失效」的温床，抽包（3.1）时新包必须显式登记。

**另外两条与 hack 无关但要记的观察**：patch 里 **0 个被删文件、0 条被删路由装饰器**（见 §4）；diff 无冲突标记、无行尾空白，`git diff --check` 层面干净。

---

## ④ 对 3.1/3.2 抽包与 4.x 收尾的影响

### 3.1（抽 `@mosaic-base/auth` 能力包）：**前置条件被本次改动加重了一处，SPI 清单需要补两项**

- **新增了一条 host→auth 的反向依赖**：`AdminSessionService` 现在注入 `AuthConnectionEntity` 并在每次 `read()` 查库做吊销等价（`user/admin-session.service.ts:4,80-84`）。D7 附的裁定是「admin 会话签发器留宿主、包不反向依赖宿主」——现在**反向也多了一条边**（宿主 user 模块依赖包内实体）。抽包时要么把「来源连接撤销状态」做成 SPI，要么把该判定下沉进包。
- **新增了一条包→宿主用户的硬外键**：`migrations/schema/1793010000000-AdminAuthIdentity.schema.ts:32` 建 `op_auth_admin_identity.user_id → op_sys_user.id (RESTRICT)`，实体 `entities/admin-auth-identity.entity.ts:54-55` 同样 `@ManyToOne(UserEntity)`。D7 附裁定「包表不持对宿主用户表的 FK」，这条是本变更新造的债（既有 `auth-account-identifier`、`auth-canonical-identity`、`auth-session` 等同类 FK 是存量债）。**3.1 立项时必须把这条一并列入去 FK 清单。**
- **SPI 清单（D7 附）需要增补**：①「来源/方式撤销状态查询」（管理会话 `read` 用）；②「完成策略注册表」——目前硬编码在 `AuthProviderRuntimeService.COMPLETION_LANES` + `if (lane === "admin-prebind")`，抽包时必须变成注入的 handler 表，否则包内无法表达新泳道；③`loginProtection.beforeAdminSsoBegin` 已在清单内 ✓。
- **可直接复用的资产**：本次新增的 50 个 client-auth 套件（386 用例，真 HTTP+SQLite）正好是 3.1 要求的「包内闭环验收」素材；但要连同 `jest.unit.config.js` 的白名单机制一起搬（见 §3-6）。
- **未被破坏的部分**：3.1 的「共享单 DataSource、审计同事务、迁移跑批」前提没有被本次改动破坏（新增迁移仍走 `@mosaic-base/database-config` 的 portable 机制，与宿主同序）。

### 3.2（抽 `auth-providers`）：**无阻碍**

- 本次改动没有触碰 `Dockerfile*`、`docker-compose*`、`.github/`（patch 文件清单里没有）；`check:ports`、`check:licenses` 在 HEAD 通过；`auth-providers` 的候选材料（`providers/`、`onboarding/` registry+adapters）内部依赖仍是 `auth-provider-contract` + Core 内的 `AuthCredentialService`/`AuthStateStoreService`，与 3.2 既有评估一致。
- 唯一提醒：`providers/auth-provider-runtime.service.ts` 本轮长了 8 行关卡逻辑并直接依赖 `AdminSsoCompletionService`——**抽 providers 包时不要把它一起带走**（统一链留在 3.1 的能力包里）。

### 4.x 收尾：**4.1/4.2/4.3 有证据，4.4 有一项不成立、两项无法复核**

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 4.1 文档重写 | ✅ | patch 含 `AUTH_ARCHITECTURE.md`(+95/−95)、`AUTH_ADMIN_CONFIGURATION_DESIGN.md`、新建 `AUTH_ADMIN_SSO.md`/`AUTH_TENANT_SSO.md`；`check-docs.test` 8/8 |
| 4.2 TASKS.md 登记 | ✅ | patch 中 `TASKS.md` 登记了当前主线与剩余项 |
| 4.3 联调复验留档 | ✅ | `scripts/auth-sso-probe.sh`、`auth-admin-sso-probe.sh`（新建，已改用统一链 `applicationKey:"admin-app"`）、`verification.md` 留档、`docs/history/auth-e2e-2026-11-03/` |
| 4.4 `check:docs` | ⚠️ 未复核 | 依赖 `git ls-files`，材料无 `.git` |
| 4.4 `check-docs.test` | ✅ 8/8 | 实跑 |
| 4.4 `check:ports` / `check:licenses` | ✅ | 实跑 |
| 4.4 `openspec validate --strict` | ❌ **不通过** | `--specs --strict` 84/3（M6），其中 1 项由本变更新增 |
| 4.4 `git diff --check` | ✅（等价检查） | 0 冲突标记、0 行尾空白 |
| 4.4 权限基线快照 | ✅ | `scripts/__snapshots__/perm-baseline.json` 379→388，+9 条全部对应新增端点（`/auth/control/applications`、`/auth/control/admin-identities*`、`/auth/discover`、`/auth/admin/public-config`、`/auth/admin/sso/exchange`、`/auth/admin/sso/link/complete`），**无意外删除** |

**关于「零兼容删除旧端点」的验证边界（必须诚实说明）**：patch 内 **0 个被删文件、0 条被删的 `@Post/@Get` 装饰器**，perm-baseline 里也没有对应删除项。HEAD 上确实只剩两个 begin（`auth/realms/:realmKey/begin` 与 trial 版），`admin-sso.controller.ts` 只剩 `public-config`/`sso/exchange`/`sso/link/complete`，BFF 侧 `POST /api/auth/admin/sso/begin` 只是转发到统一端点并补 `applicationKey:"admin-app"`（`mosaic-admin/src/lib/server-api.ts:107-118`）。**所以「删除后无残留」在 HEAD 上成立，但「删除动作」本身不在这个 diff 的可见范围内**——要么发生在 f7b0360 之前，要么被净 diff 掩盖（先建后删）。建议用 `git log -p --follow -- '*admin*sso*'` 补一条证据链再归档。

---

## ⑤ 下一步实施建议（按优先级）

**P0 — 先裁定，再动手（避免又一轮「修 A 破 B」）**
1. **裁定 H1（enforced 的作用域）**：在 design 里补一条决策，明确「enforced 是标识级约束、按声明它的应用收敛判定」还是「真的按应用隔离」。前者要改 `client-identity-directory.service.ts:232` 与 `account-identifier-claim.service.ts:69,110` 的选桶逻辑，后者要改 spec 措辞并明确告知业务方。**不裁定就抽包，等于把口子搬进新包。**
2. **裁定 H2（第三应用的 admin 泳道）**：要么把 `isPublishedToAdminApp` 改成「按 `completionPolicyRef` 判定」（与 D4 的分发口径统一，我倾向这个），要么把 spec 场景 3 降级为「仅内置应用」并改写 `identity-application-model/spec.md:45-47`。同时补一条「第三应用跑 admin 泳道」的端到端用例。

**P1 — 一批小改动，收掉「数据驱动」的半成品**
3. **M1+M2 合并做**：`createApplication` 校验 `(sessionIssuerRef, completionPolicyRef)` 组合合法性；`completionLane()` 查不到应用行或 ref 未知时改为 **deny（拒绝完成 + 审计）**，而不是回落 JIT；把 `COMPLETION_LANES` 从恒等映射换成真正的 handler 注册表（正好是 3.1 的 SPI 雏形，现在做比抽包时做便宜）。
4. **M4**：`setIntegrationStatus(disable)` 级联停用其派生方式（或在 `collectLoginDomainClaims`/`loadDirectory` 里补 `integration.enabled` 过滤）——这条是 spec 明文要求，且直接关系到锁死风险。
5. **M5**：管理会话的吊销等价补两条——预绑定 `REVOKED` 即失效、admin 发布关系解除即失效（与 `revokeByRealmConnection` 对齐）。

**P2 — 一致性，别再靠注释维系**
6. **M3**：把 admin 发布门禁抽成一个函数，`bindConnection` / `updateBinding` / `updateConnectionConfiguration` 三处共用；然后**统一 spec 与测试的口径**（要么实现改成绝对拒绝，要么 spec 改成「仅发布到 admin 时拒绝」）。三选一，不要留三方各说各话。
7. **L1**：把 `no-application-key-branch.spec.ts` 从「正则抓字面量」改成语义检查——统计 `authEntryDomainOf(x) === AuthEntryDomain.ADMIN` 这类用法并要求逐条白名单+理由，或者干脆让 `AuthEntryDomain` 不再暴露比较能力（改成 `isSurfaceOf(realm, capabilityRef)` 之类的能力查询）。
8. **M6**：把 3.4 新增需求拆短（>500 字符），并把 4.4 的验证命令写精确（`validate --changes --strict` + `validate --specs --strict` 分别记结果）。

**P3 — 清理（可与 3.1 并行）**
9. **L2/L3**：删 `resolveSplit`/`policyConfig`、`_entryDomain`、`toProviderConnection`；`entryDomain` 要么彻底删（DTO/响应/UI 三处一起），要么明确标成「只读展示派生字段」并去掉 UI 里的兜底推断。
10. **L4/L5**：把异常过滤器 `code` 语义变更登记进 design（跨域契约）；i18n 用格式化脚本单独提交一次纯格式 commit，别和词条变更混在一起。
11. **注释纪律**：`review 修复` 类过程叙事停止新增（已有 41 处），新注释只写「为什么这样安全」，不写「第几轮修复」。

**明确不建议做的**：不要为了「彻底无值分支」再引入一套抽象层去包装 `admin-app`——现有 `authApplicationKeyScalar`（同值比较）与 `authApplicationKeyOf`（fail-closed 归一化）的分工是对的，问题只在**能力规则硬编码**（H2/M1），把那三处改成按 ref/能力判定即可，不必推翻 D9。

---

## 附：本轮验证产物

- 测试日志：`~/.hermes/cache/scratch/jest-client-auth2.log`（50 套件 / 386 用例全绿）、`jest-rest.log`（43 套件 / 197 用例全绿）、`jest-full.log`（optimus-api 全量 170 套件 / 1225 用例，1199 通过、5 失败均为存量）、`admin-typecheck.log`（typecheck RC=0，66 用例全绿）
- 只读副本（含 node_modules 与构建产物）：`~/.hermes/cache/scratch/auth-run`（评审结束后可直接删除）
- 评审过程除本报告外未修改 `~/auth-change-review/` 下任何文件；未 push；未改动 `~/.hermes` 配置。
