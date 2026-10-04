# Auth 真实供应商验收清单

> 2026-10-01；真实 dev 原生、Better Auth、Auth0 数据库、Supabase 身份交换与 Auth0 Google 已验证；本清单继续跟踪其余外部社交 OAuth 授权。
> 基础变更、本地 fixture、Better Auth 本地登录分别交付，不以缺真实 Google 凭据阻塞其归档。不得用它们替代下列验收。

## 方法

Agent 使用单包 Optimus CLI 的通用 API/具名会话，在当前 dev 环境组合操作；不增加固定 CI 流程。先记录当前配置和范围，只新建明确的试点实例/路径/账号，不关闭其它路径。凭据通过现有 write-only 配置和进程环境注入，记录只含引用、版本和脱敏摘要。

每条结果记：执行时间、代码提交/工作树状态、实例/Connection/Realm/Domain、Runtime 指纹、操作及响应码、事务引用、稳定 userId、实际观察和清理结果；禁止记录 token/code/密码/Secret。用户授权步骤需要实际完成，不能由伪造回调代替。

## 场景

| 场景 | 待提供/核验 | 当前状态 |
|---|---|---|
| 直连 Google | 真实 OAuth Client、固定 callback、允许的测试用户与授权 | 待验收 |
| Auth0 Google | Tenant/Application、已分配 Connection、运行凭据与用户实际授权 | 开发密钥真实回调/平台会话已通过；自有 Google OAuth 生产配置另验 |
| Supabase Google | Project 的 Google 配置和 callback、支持的发起/回调协议、本次身份来源证据 | Driver/本地 HTTP-JWT fixture 已实现，真实授权待验收；不能用 JWKS token exchange 代替 |
| Better Auth Google | 独立试点服务运行、Google 配置、本次方法/原始身份的安全证明 | OIDC 本地闭环独立交付，此项待验收 |
| 同 Google 多路径 | 同一原始 sub 的本次可信证明；多次登录稳定 userId | 待验收 |
| 跨供应商可信邮箱 | Domain 关联策略、合格邮箱验证/必要旧账号补证 | 待验收 |
| 未验证邮箱→可信来源→后来验证 | 不占正式别名；不转移已有账号；冲突拒绝/补证 | 本地 fixture 可先验，真实链路待验收 |
| 供应商修改主邮箱 | 原供应商 subject 保持、用户仍是原 userId，新别名另验证 | 待验收 |
| 管理 API 故障/权限过期 | 上游状态 unknown/stale，合法 Runtime 登录仍可进行 | 本地 fixture 先验，实际权限场景待验收 |
| 方法关闭、暂停、安全撤销 | 各路径独立，旧会话按语义处理；实例重开不覆写子开关 | 本地/真实分别记证据 |

Microsoft/SMS 不属于首批；没有驱动和具体证明验收时不发布。未来 Microsoft 同邮箱场景必须独立验证邮箱，普通 email/UPN 不够。

## 闭环标准

配置→发现/手动检查→导入准确路径→试登录→发布→SDK 登录→读取用户→刷新→退出→暂停/撤销。每个失败步骤也要证明没有平台会话或越权账号映射。外部成功但 RCAM 拒绝只说明供应商认证成功，不是业务登录成功；允许供应商合法账号存在，不宣称跨系统回滚。

真实凭据不足时列明缺少的字段/权限/用户授权，保持待验收状态。任何已执行证据写独立带日期的记录，并链接回此清单，不能只勾任务而没有实际观察。

已执行的真实 dev 范围、数据影响和限制见 [实际记录](../records/AUTH_DEV_ACCEPTANCE_2026-10-01.md)。管理发现与本地 OIDC 的成功不替代本清单的社交授权证明。

Auth0 数据库、Supabase 身份交换及 Auth0 Google 的最新实际证据与缺陷修复见 [外部供应商验收](../records/AUTH_EXTERNAL_PROVIDER_ACCEPTANCE_2026-10-01.md)。
