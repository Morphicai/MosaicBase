# Tasks

## 1. Core：Connection 域名配置面

- [x] 1.1 控制面 Connection 创建/更新支持 `publicConfig.loginDomains`（小写规范化、合法主机名校验、拒绝通配/端口/路径）与 `publicConfig.ssoEnforced`（boolean），admin 入口域 Connection 拒绝保存 loginDomains；验证：auth-control-plane 单元测试覆盖合法保存、非法格式拒绝、admin 域拒绝
- [x] 1.2 同入口域内启用且未归档 Connection 的域名唯一性校验，冲突拒绝并指明冲突 Connection，变更写审计；验证：冲突场景单元/HTTP 测试返回明确错误且原配置不变
- [x] 1.3 保存 `ssoEnforced: true` 的前置护栏：该 Connection 最近一次 onboarding check 必须成功，否则拒绝开启；验证：未通过 check 的 Connection 开启 enforced 被拒绝的测试通过
- [x] 1.4 新增稳定业务错误码 `ssoRequired`（200007，沿用现有码段与 ResultData 约定）；验证：错误码常量与中英文文案存在，单测通过

## 2. Core：标识符优先发现端点

- [x] 2.1 新增 `POST /auth/discover`（`@AnonymousAuth("external")`、no-store、按 IP 限流复用登录限流 200006）：请求体仅 `{ identifier }`，按 D2 语义匹配 client 域启用中未归档 Connection 的 loginDomains 并解析其启用 Realm binding（默认 binding 优先）；验证：HTTP SQLite 测试覆盖命中、未命中、非法输入、admin 域 Connection 不参演
- [x] 2.2 域名目录内存缓存（TTL ≤30s）与控制面写入后的主动失效，缓存失败回落 `{mode:"default"}`；验证：缓存失效后新域名即刻可路由的测试通过，缓存故障注入时回落默认应答
- [x] 2.3 应答防枚举：同域名下已注册/未注册邮箱应答逐字节一致，应答不含凭据与内部 ID 以外字段；验证：对比测试通过

## 3. Core：统一链强制 SSO 拦截

- [x] 3.1 `complete()` 在 resolveOrCreate 之后、会话签发前执行 enforced 判定（直查库）：账号已验证邮箱命中 enforced 域名且当前 Connection 非该强制 Connection → 抛 `ssoRequired`，不写 Cookie；验证：HTTP SQLite 测试覆盖本地密码与社交 Connection 两条绕行路径均被拒、经强制 Connection 本身放行
- [x] 3.2 注册与标识绑定路径同判定：本地注册、OTP 注册、账号安全换绑、pending-link 完成在写入 enforced 域名邮箱标识前拒绝；验证：各路径测试返回 ssoRequired 且账号标识不变
- [x] 3.3 admin 域事务不经此拦截、行为回归不变；验证：管理域 SSO 既有测试套件（含 admin-sso 归档对应测试）全绿

## 4. auth-sdk 与 auth-ui：identifier-first 入口

- [x] 4.1 auth-sdk Client 增加 `discover(identifier)`（POST /auth/discover，noStore）及类型导出；验证：auth-sdk 单测通过
- [x] 4.2 auth-ui AuthPanel 增加 identifier-first 前置步骤：enforced+sso 直接发起 redirect begin，sso 非 enforced 主按钮+保留本地方式，default 渲染现有面板；验证：auth-ui 组件测试/类型检查通过，三态行为有用例
- [x] 4.3 Portal 经 auth-ui 获得能力，确认无 Portal 专属改动；验证：Portal 构建通过，登录页三态手工走查记录

## 5. mosaic-admin：域名配置界面

- [x] 5.1 auth-workspace 的 client 域 OIDC 类 Connection 对话框增加 loginDomains（每行一个）与 ssoEnforced 开关，admin 域对话框不显示；验证：`pnpm check:admin-ui` 与 mosaic-admin typecheck 通过
- [x] 5.2 冲突/非法格式错误映射为中英文提示（zh-CN/en-US 文案按既有规范插入）；验证：界面文案检查脚本通过，保存冲突时提示冲突 Connection
- [x] 5.3 界面提交前本地校验域名格式，减少无效往返；验证：组件测试或手工走查记录

## 6. 整体验证

- [x] 6.1 optimus-api 全量单元测试（`npx jest -c jest.unit.config.js`）通过；验证：无新增失败
- [x] 6.2 mosaic-admin typecheck + 全量测试 + 生产构建通过；验证：命令全绿
- [x] 6.3 `pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`pnpm check:ports`、`pnpm check:licenses`、`openspec validate --strict`、`git diff --check` 通过；验证：命令输出留档
- [x] 6.4 权限基线快照扫描器复跑，确认 discover 端点按匿名外部路径登记且无越权；验证：快照无意外 diff

## 7. 文档与外部验收

- [x] 7.1 新增《租户 SSO 域名路由》使用说明（发现流程、loginDomains/ssoEnforced 配置契约只写 key 名、break-glass 账号要求、与 admin 域 SSO 的边界），登记 docs/README.md；验证：check:docs 通过
- [x] 7.2 主需求 §9 与 TASKS.md 登记本变更状态；验证：链接有效、不写过期完成数字
- [ ] 7.3 真实 IdP 联调（仓库外，凭据由用户侧提供）：Entra ID 免费租户与自托管 Keycloak 各建一条 generic-oidc Connection，验证域名路由、enforced 拦截与放行；结果补录归档验收，不阻塞仓库内验收与归档
  - 2026-11-02 Keycloak 线已验证（本地 Keycloak 26 realm demo / client mosaic-sso / 用户 alice@corp.test，域名 corp.test）：discover 路由命中并返回 enforced 标记；完整授权码链（begin → Keycloak 表单 → 回调 → 会话）通过，JIT 开户且企业邮箱按声明域名采信为已验证；开启 enforced 后同链复验通过。联调中修复两处真实缺陷并补齐测试：integration 来源声明的域名对发现/强制/唯一性/护栏不生效（按 resolve() 合并语义补齐）；管理端 SSO 三处读取 `select:false` 的 isDeleted 列导致守卫恒失败。Entra ID 线待用户提供租户后复用同一流程验证
