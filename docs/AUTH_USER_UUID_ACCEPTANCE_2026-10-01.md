# 客户端用户 UUID 验收

日期：2026-10-01。范围：平台 ClientUser；管理员和供应商私有用户主键不变。

## 当前模型

```mermaid
flowchart LR
  Native[原生用户名密码] --> External[ExternalIdentity]
  Provider[第三方认证来源] --> External
  External --> Directory[RCAM 身份归属]
  Canonical[CanonicalIdentity 稳定锚点] --> Directory
  Alias[AccountIdentifier 已证明别名] --> Directory
  Directory --> User[ClientUser UUID v4]
  User --> Session[平台 Session / JWT sub]
  User --> Profile[业务资料 / SDK / UI]
```

`@PrimaryGeneratedColumn("uuid")` 通过本仓 TypeORM 0.2.45 的 UUID v4 插入机制生成字符串。
Auth 中 `user_id`、审计的 `actor_user_id` / `owner_user_id` 及冻结的外部账号表引用为 varchar(36)。
SDK 不再接受 number 类型 userId。原生身份 subject 为 `client-user:{UUID}`，外部 subject 保持供应商原值。
重复登录、会话刷新以及 RCAM 正常关联均复用同一个平台 UUID；权限检查继续执行。

## 开发数据影响

操作前停止 API，并在忽略的 `.dev/auth-acceptance/` 保存权限为 0600 的 SQLite 备份。
通过 `auth:reset-client-test-data` 显式删除以下客户端测试记录，然后运行统一 TypeORM 迁移：

| 数据 | 删除条数 |
| --- | ---: |
| ClientUser | 7 |
| ExternalIdentity | 7 |
| CanonicalIdentity | 4 |
| AccountIdentifier | 1 |
| LocalCredential | 1 |
| IdentifierAudit | 1 |
| 平台 Session | 50 |
| 认证 Transaction | 48 |
| 冻结旧外部账号 | 0 |

迁移后、后续供应商验收前逐表比较：管理员 1 条、Integration 3 条、Connection 5 条、Realm 2 条、
Domain 2 条、Realm Binding 6 条的数据与备份完全一致。清理脚本不操作平台供应商凭据、
Auth0/Supabase 或 Better Auth 私有数据库。后续真实供应商验收正常写入新的试登录证据与测试凭据版本。

旧平台 Cookie 失效。用户名密码测试用户已重新注册；已有供应商账号再次登录建立 UUID 平台用户。
未增加数字 ID 回填、映射、别名或运行时兼容。结构迁移要求旧账号表为空，且不把 MySQL 的部分 DDL
成功视为完整升级；缺少 UUID 引用或外键时拒绝通过。迁移仍使用同一个 TypeORM 类，无两套 schema。

## 实际检查

- API：34 suites / 197 tests 通过，覆盖新 UUID 注册、身份/别名/审计/Session 一致性、JWT sub、刷新、
  重复用户名拒绝、两条 Google 路径和邮箱变更后的稳定归属、联系标识竞争，以及原有认证失败路径。
- SQLite：完整 19 个迁移可执行；保存和 insert 自动生成不同 UUID v4，UUID 查找和外键约束有效；
  重跑不清 UUID 账号，非空旧账号迁移拒绝，部分 UUID 结构拒绝；当前 dev `foreign_key_check` 为 0。
- MySQL：在临时数据库运行完全相同的 19 个迁移；8 个用户标识列、6 个用户外键、实体 UUID 生成与查找、
  不存在的 UUID 外键拒绝全部通过，临时库已删除。
- SDK：13 项测试通过；API Nest 构建、auth-ui 构建、Portal 类型检查通过。
- 当前 dev CLI：用户名注册/登录、资料 UUID、一致的刷新 UUID、退出和再次登录复用 UUID 通过。
- 真实 Auth0 Google：两次浏览器登录得到同一个 UUID；C 端 Profile 已显示完整 UUID，无旧数字 ID、无横向溢出。
- 真实 Auth0 数据库 OIDC、Supabase 密码到 JWKS 身份交换：均得到 UUID，刷新、退出与暂停/撤销验收通过；
  Supabase 上游临时用户已清理、测试入口已归档。

本次没有再次复测 Better Auth 登录；其平台映射使用同一个 ClientUser 生成机制，但不能将其它来源
的验收说成 Better Auth 新验收。Supabase Google 和不同真实 Google 来源的邮箱关联也不在本次验收范围。

## 邮箱后缀

资料接口的 `email` 是纯邮箱；`emailSource` 独立表示 `platform` / `provider` / `null`。
原有 `(Provider)` 仅由 `ProfileClient` 追加，不存进邮箱字段，也不作为标识摘要输入。
按用户后续要求，资料页已移除两处后缀，仅展示纯邮箱；接口保留独立的来源和验证状态字段。
实际 Google 用户核对：平台 email 为空，外部 profileSnapshot 有纯邮箱、没有这个后缀，
snapshot.emailVerified 为 true。展示来源不等于账号别名归属，后者仍由 Domain 的可信证明策略决定。

## 重跑

已有服务和当前配置下的 CLI 验收：

```sh
mx-env run --no-global -f .env.auth-e2e.local -- node scripts/auth-user-uuid-e2e.mjs
```

需要重建客户端测试基线时，先停止 API、保存数据库备份，再在 `packages/optimus-api` 中运行：

```sh
mx-env run --no-global -f .env.local -- pnpm run auth:reset-client-test-data
mx-env run --no-global -f .env.local -- pnpm run migration:run
```

该清理命令会删除全部客户端测试账号和会话，要求显式确认参数，并拒绝 NODE_ENV=production。
服务重启以丢弃 Memory Cache 中的短期认证状态。它只用于本项目尚未上线的开发基线重建。
