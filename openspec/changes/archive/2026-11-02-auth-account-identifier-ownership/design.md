# Design

## Context

见 [proposal](proposal.md)、[RCAM 模型定义](../../../docs/AUTH_RCAM_MODEL.md)与[账号标识技术设计](../../../docs/AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。RCAM 用 Realm、Connection 和 Account 三个抽象描述认证入口、供应商路径与最终平台账号；规范要求仍以本 change 的 specs 为准。目前 `AuthLocalIdentifierEntity` 的唯一键含 `connectionId`，`ClientIdentityDirectoryService` 只按准确外部身份映射用户，外部资料的邮箱／手机号不参与账号归属。目标多供应商架构要求一个 Identity Domain 可以同时有多条 Google、邮箱和未来手机路径，而 SQLite、MySQL 应继续使用同一套 TypeORM 迁移定义。

## Goals / Non-Goals

**Goals:** 用可解释的数据关系保证当前登录别名在 Domain 内唯一；把登录凭据验证、账号别名归属、跨 Provider 身份关联分成独立步骤；让不同 Realm 的手机登录配置共用同一数据模型。

**Non-Goals:** 不判断两个账号是否属于同一自然人，不要求一个人只有一个邮箱或平台账号，不用短信判断号码是否换主，不在本 change 中交付短信供应商、React Native、自动合并业务数据或 Auth0/Supabase 全部登录流程。

未验证邮箱的首次第三方登录由 Identity Domain 的 `unverifiedEmailAction` 明确选择；默认 `pending`，不创建用户或签发会话。管理员可改为 `independent`，允许先创建不带邮箱正式别名的独立账号；后续遇到其它账号已占用该邮箱时仍不静默合并。可信 Google `iss + sub` 可独立证明外部身份，邮箱未获认可时仍可创建不带该邮箱别名的账号。

## Decisions

### 1. 当前归属表不含 Connection

保留 `ClientUser.userId` 作为业务外键。建立 `op_auth_account_identifier` 当前归属表，唯一键为 `(identity_domain_id, identifier_kind, lookup_digest)`，普通索引覆盖 `user_id` 查找；`connection_id` 不进入归属唯一键。邮箱／手机号只在验证后插入；短期待验证 claim 存在受保护、可过期且可一次性消费的事务状态中，解绑／冲突历史进入审计。该设计让同一个用户的多个登录路径共用一条邮箱／手机归属事实。

保留 `op_auth_external_identity` 的 `(domain, connection, issuer, subject)` 唯一映射，新增可受证明的 Google 规范身份 `(domain, canonical_issuer, canonical_subject)` 唯一映射。密码哈希仍按被选中的本地身份／Connection 持有；账号标识查到用户后，仅验证**该 Connection** 的凭据，不将密码或 OTP 自动送到另一供应商。

Domain 的 `link_policy` 独立于 Realm：默认只信任受验证的直连 Google ID Token 作为邮箱别名来源，不默认允许同邮箱自动关联。`trustedEmailSources` 和 `autoLinkEmailSources` 分开配置，后者必须是前者子集；`trustedPhoneSources` 初始为空。账号标识的绑定、解绑、换绑与争议另存不含明文的审计事件。当前 SMTP 可作为邮件验证投递器；短信 Sender 未安装时手机路径和联系方式变更均 fail-closed。

备选方案是继续把 `connection_id` 放在本地标识唯一键，再靠应用层跨 Provider 查询去重。它无法在并发写入时由数据库保证跨路径唯一，因此不采用。另一备选方案把邮箱／手机直接设为 `ClientUser` 两列唯一键；它无法自然表达多邮箱、多手机、独立 Domain 和标识验证生命周期，也不采用。

### 2. 先身份，后候选联系标识

身份目录先匹配准确外部身份，再核实本次 Google 原始 `iss + sub` 的规范身份，最后按 Domain Policy 查询邮箱／手机号候选。不同社交 Provider 的同一邮箱可归属同一 `ClientUser`：已有正式且先前已验证的邮箱别名指向用户 A，新登录的 Provider 在本次事务中交付经核实的邮箱证明后，只有该 Connection 在可信清单内且 A 符合 Domain 自动关联准入时才原子绑定给 A；否则返回 `link_required`。对已有独立登录凭据或需要保护的旧账号，应要求独立于该邮箱的旧账号凭据或受审计恢复；再次发送邮箱 OTP 无法排除邮箱换主。未验证邮箱预占不得成为自动关联目标，预占时创建的密码也不得留作新账号的有效凭据。外部 Provider 的可编辑 metadata、普通邮箱字符串或孤立的 `email_verified` 标志都不足以单独作跨账号证明。手机跨 Provider 关联要求当前短信证明以及旧账号其它凭据或人工恢复。邮箱／手机候选指向不同用户，或新外部身份已归属另一用户时停止自动关联，保留冲突供处理。

对于目标示例，Auth0 Google 适配器须证明本次确实来自 Google Social Connection 且邮箱验证可信；Supabase Microsoft 适配器须证明本次确实来自 Microsoft，并取得可核实的邮箱验证依据。Adapter 的 `VerifiedExternalIdentity` 需携带独立的邮箱证明结构，记录规范化邮箱、来源、上游 subject、认证时间、验证方式和安全证据引用；展示资料的 `emailVerified` 不作为该结构的替代。Supabase 的 Azure 指南建议配置 `xms_edov`，现有 `supabase-jwks` 只读取 Supabase access token 的 `email_verified`，不携带这项原始证明，因此不能直接进入可信自动关联清单。两条路径已各自绑定不同用户时，只能走受审计的账号冲突／合并流程，不能仅改 `ExternalIdentity.userId` 而忽略业务数据。

当前已实现的 Auth0 Google Social 适配只接受管理员固定的 `google-oauth2` Connection、经 Auth0 OIDC 签名验证的 ID Token 与 `google-oauth2|<Google sub>`。邮箱证明仅对 Google 托管邮箱或匹配 Workspace `hd` 的地址输出；管理员还须在 Domain 明确信任该来源。真实 Auth0 Google 与 Supabase Google/Microsoft 回调尚未通过外部验收，不能把签名 fixture 当成真实供应商证据。证明不足时 Runtime 以短期一次性 `link_required` 状态停下，不签发平台会话；用户须在该状态产生后用旧账号的独立方式重新认证才能主动绑定。刷新 token 保留原认证时间，不能充当重新认证。

备选方案是相同邮箱或手机号直接合并。它会把号码回收、共享号码、过时供应商资料或未经验证的邮箱变成账号接管入口，因此不采用。真实 Auth0／Supabase 回调是否能提供“本次登录”的可信 Google 原始 `sub` 需要验收；验收失败时只支持主动绑定该路径。

### 3. 可配置登录体验与固定归属边界

管理员自行创建 Realm，配置是否使用手机作为登录入口、显示顺序和短信就绪状态；Identity Domain 固定唯一性和最低证明门槛。新建 Realm 不要求手机，允许手机仅作普通联系资料，后者不进入账号登录标识表。手机优先 Realm 可以开放 OTP 单因素登录；该模式接受号码换主可能接管旧账号的固有风险，需另有恢复入口，并对敏感操作使用风险策略追加验证。较高保障的 Realm 可以要求手机号和另一已绑定凭据组合认证。

备选方案在所有 Realm 硬编码手机号必填与自动合并。各项目的登录需求和短信可用性不同，因此采用 Realm 配置，身份域归属规则不由请求来源改变。

管理员可创建任意数量和名称的 Realm，并为每个 Realm 显式选择 Identity Domain。多个 Realm 共享 Domain 时共用账号归属与 `userId`，但登录方式和会话要求可以不同；分别绑定不同 Domain 时标识归属独立，跨 Domain 不凭相同邮箱／手机号关联。两种拓扑都不能把 Realm 当作业务数据隔离的充分条件。当前 `verifyAccessToken` 验证 token 所属 Realm 的有效性，但未接收目标资源的 Realm 要求；目标会话验证结果需带可信 Domain、Realm 和认证强度，由业务入口按资源声明核对。跨 Realm 共享资源可显式接受多个 Realm，敏感资源可要求追加认证。

### 4. 原子绑定、解绑与冲突处理

规范化、证明和绑定分步进行。正式绑定在数据库事务中写入唯一键；唯一约束失败转为不泄漏既有账号资料的冲突响应。解绑在认证和通知后从当前查找表移除，独立审计保存历史。另一个已认证用户验证了被占用号码时不自动转移；争议走人工或更强证据流程。号码 OTP 单因素登录不能识别换主，这项限制在管理员策略与验收中明示。

摘要采用带密钥的确定性计算，值在进入唯一索引前规范化；展示值加密，密钥轮换需要重算与碰撞检查。使用稳定的 `userId`、唯一约束和外键，避免只在应用层判断唯一。手机号 E.164，邮箱不擅自剥离 `+tag` 或邮箱服务商特有点号规则。

## Risks / Trade-offs

- [跨 Connection 存量重复标识已指向不同用户] → 先从备份副本生成冲突清单；不自动合并或覆盖，清理后才启用新唯一键。
- [短信验证码给了回收号码的新持有人] → 单因素模式无法消除此风险；管理员决定是否开放，敏感动作追加验证，并提供其它恢复方式和争议流程。
- [验证后并发绑定同一标识] → 数据库唯一约束作最终裁决，事务失败不留下半创建的用户或身份。
- [不同 Realm 共享 Domain 却使用不同证明 Policy] → Domain 维护不可降低的归属底线；Realm 只控制方式发布和更严格的登录要求。
- [把不同 Realm 误认为业务数据隔离] → 目标资源显式核对 Realm／Domain 与认证强度；共享数据列出允许的 Realm，独立数据在业务授权中分区。
- [Google `sub` 经 Auth0／Supabase 无法可靠证明] → 不建立规范身份自动映射，改用已登录用户主动绑定。
- [上游邮箱声明可变或未经验证] → 每条 Connection 的当前来源证明经过真实回调验收才允许自动关联；其余使用补验证，不把普通 `email` 或 `email_verified` 字段单独当作跨 Provider 证明。
- [邮箱已经换主但两侧验证都为真] → 同邮箱自动关联不能证明同一自然人。默认要求旧账号独立凭据；显式启用自动关联的 Domain 需接受剩余风险，并对需要保护的账号继续要求旧凭据。

## Migration Plan

1. 在数据库备份副本盘点本地标识、外部身份与 `ClientUser`，按 Domain／类型／规范化值分组，列出同值不同用户和无验证来源的记录。先处理冲突与不可证明记录，不批量合并。
2. 用一套 TypeORM QueryRunner 迁移创建当前账号标识和规范身份唯一键，在 SQLite、MySQL 执行空库与备份副本升级；修复既有 PostgreSQL CLI 类型阻断后纳入相同验收。
3. 事务式回填可证明的现有标识与身份，切换注册、登录、绑定和解绑到 Domain 级归属；同步修改调用方、文档和测试，并删除仅为旧 Connection 唯一范围保留的运行时兼容层。
4. 依次验证用户名、邮箱、手机和多 Provider 的同账号、跨账号冲突、并发、解绑、号码争议；短信和外部 Provider 真实回调需要独立验收。迁移异常时回滚到备份或迁移事务，不在有冲突的数据上强行启用唯一索引。
