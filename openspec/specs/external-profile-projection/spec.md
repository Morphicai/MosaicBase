# external-profile-projection Specification

## Purpose
让已验证外部身份的展示资料安全初始化平台用户资料，并通过统一 Profile View 返回，
同时保持外部资料不参与授权、登录唯一性或自动账号合并。

## Requirements

### Requirement: Provider 展示资料标准化

系统 SHALL 将已验证 Provider 的展示资料标准化为 displayName、avatar、providerUsername、
email、emailVerified 和 provider source。OIDC 的 name、picture、preferred_username SHALL
映射到对应展示字段；Supabase 的 user_metadata 仅可读取允许的字符串展示字段，且 SHALL NOT
参与授权、权限、登录唯一性或账号合并。

#### Scenario: Auth0 返回标准资料 claim
- **WHEN** Auth0/OIDC token 含有 name、picture、preferred_username 或 email
- **THEN** 平台将其标准化为展示资料快照，不把它们直接写为平台登录标识

#### Scenario: Supabase user_metadata
- **WHEN** 已验证的 Supabase token 含 user_metadata.full_name 或 avatar_url
- **THEN** 平台仅将允许的字符串作为展示候选，不使用 user_metadata 作授权判断

### Requirement: 首次初始化与用户资料优先级

首次外部身份登录 SHALL 仅在 ClientUser 的 nickname 或 avatar 为空时，以标准化展示资料初始化。
后续登录 SHALL 更新 AuthExternalIdentity 的资料快照，但不得覆盖用户已经设置的 nickname 或
avatar。系统 SHALL NOT 自动写入 ClientUser.username、email 或 phone。

#### Scenario: 首次外部登录
- **WHEN** 新外部身份首次创建 ClientUser 且 Provider 给出 displayName 与 avatar
- **THEN** ClientUser.nickname 和 avatar 被初始化，而 username、email、phone 仍为空

#### Scenario: 用户已修改资料
- **WHEN** 已有外部登录用户修改过 nickname 或 avatar 后再次登录
- **THEN** Provider 新资料只更新身份快照，不覆盖 ClientUser 已有资料

### Requirement: 统一 Profile View

系统 SHALL 向当前登录用户返回统一 Profile View：优先使用 ClientUser 的 nickname 和 avatar，
必要时回退到最近已验证外部身份的展示快照。外部 email SHALL 附带来源与验证状态；它不得被表示为
平台已验证登录邮箱，且 phone 不得通过该 View 返回。

#### Scenario: 外部用户读取个人资料
- **WHEN** Auth0 或 Supabase 用户访问当前个人资料接口
- **THEN** 响应展示可用的 nickname、avatar 和外部 email 来源，不暴露 Provider token、完整 metadata 或 phone
