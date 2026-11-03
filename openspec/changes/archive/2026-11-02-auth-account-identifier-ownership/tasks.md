# Tasks

## 1. 数据盘点与迁移

- [x] 1.1 在现有数据库备份副本按 Domain／类型／规范化值统计本地标识重复、不同用户归属和缺失证明记录，产出可审查的冲突清单并核对原始用户数不变。结果见 `inventory-2026-09-29.md`；本地副本无标识记录，MySQL 连接不可用另记限制。
- [x] 1.2 编写一套 TypeORM QueryRunner 迁移，建立当前账号标识与可信规范身份的唯一键和外键；SQLite 内存库、SQLite 现有库副本与 MySQL 临时空库均执行同一迁移，检查唯一约束与用户数。结果见 `inventory-2026-09-29.md`。
- [x] 1.3 回填无冲突且证明足够的现有标识，冲突时停止迁移并保留备份；验证同一 Domain 跨 Connection 重复值无法同时绑定，不同 Domain 可独立绑定。当前可用副本无可回填标识，实际回填 0；其它旧记录触发迁移门禁，见 `inventory-2026-09-29.md`。

## 2. 账号归属链路

- [x] 2.1 将本地密码注册和登录切换到 Domain 级账号标识查找，密码只在选定 Connection 验证。当前已就绪的本地路径仅公开用户名；临时 SQLite API 验证注册、Cookie 会话、再次登录同一 `userId`、跨两条 Connection 重复用户名返回 409，以及未验证邮箱注册被拒绝。邮箱／手机号的正式绑定留给 2.2 验证事务。
- [x] 2.2 实现短期待验证 claim 与正式邮箱／手机号绑定事务；SQLite 双连接并发测试确认至多一个用户取得唯一键、未验证值不占用正式归属，并验证同一用户可绑定两个不同的已验证邮箱。投递器默认未配置且公开入口 fail-closed；真实邮件／短信投递和登录入口发布仍需后续验收。
- [x] 2.3 实现准确外部身份、可信 Google `iss + sub`、经 Domain Policy 认可的邮箱／手机号候选归属顺序。SQLite 验证不同 Provider 同一可信邮箱复用 `userId`、不同邮箱独立、证明不足返回 `link_required`、双候选指向不同用户时停止、号码当前证明不能直接抢占旧归属。真实 Microsoft 与短信 Adapter 的证明验收另见 3.2/3.4。
- [x] 2.4 未验证邮箱不写正式别名，本地密码注册在验证前拒绝创建凭据；旧账号有密码凭据时禁止邮箱自动关联。`link_required` 保留五分钟一次性关联状态、不签会话；完成时要求同 Domain 的新近独立登录，刷新 token 不更新原认证时间，响应不返回候选账号资料。
- [x] 2.5 实现当前账号标识列表、解绑、验证码换绑、归属争议登记与管理员审查入口；绑定／解绑／换绑／争议保留不含明文的审计。SQLite 验证旧标识退出查找、换绑原子性、另一已认证用户即使取得新号码证明也不能转移现有归属；真实通知发送器未就绪时解绑／换绑 fail-closed。

## 3. 发布策略与验收

- [x] 3.1 Realm 可配置手机关闭／可选／首选；首选必须声明独立恢复 Connection，管理后台显示未就绪原因。Identity Domain 维持统一唯一归属和可信证明策略；`public-config` 仍只展示真实就绪的 Google／密码路径，短信投递与 phone-otp Driver 未验收前不发布手机方式，也不要求邮箱／联合登录用户提供手机。
- [x] 3.2 管理后台提示号码换主风险，手机首选 Realm 要求声明独立恢复 Connection；C端资源可要求强度 2 并拒绝模拟的单因素手机会话。SQLite 验证已认证的另一用户不能凭新短信证明转移被占用号码，争议进入审查；限制和模拟范围见 `docs/AUTH_PHONE_OTP_RISK.md`。真实短信投递和 phone-otp Driver 尚未验收，手机方法保持未发布。
- [ ] 3.3 在真实 Auth0／Supabase Google 回调中对照已验证 Google `iss + sub`；能证明时验证同一 `userId`，不能证明时验证仅允许主动绑定。——closed at archival 2026-11-02：真实租户凭据未就绪（见 3.4 与 provider-acceptance-2026-09-29.md），移交 TASKS.md 延期清单，不冒充已验证
- [x] 3.4 对 Auth0 Google 与 Supabase Microsoft 的同邮箱来源证明完成验收判定与记录：SQLite fixture 验证可信双来源可复用同一 `userId`、缺证进入 `link_required`；真实测试租户的 Auth0 Google 上游 OAuth 凭据与 Supabase Azure/Microsoft 尚未就绪，因此**真实验收未通过、该跨供应商能力未交付**，证据与后续条件见 `provider-acceptance-2026-09-29.md`。不把普通 `email_verified` 或 `user_metadata` 当作 `xms_edov`。
- [x] 3.5 增加管理员创建 Identity Domain 的控制面接口，并建立共享与独立 Domain 的自建 Realm 配置样例（`docs/AUTH_REALM_DOMAIN_EXAMPLES.md`）；测试 Realm 方法清单分别发布且未知 Realm 不回退，Domain 级唯一性与跨 Domain 独立性由迁移 SQLite 约束测试覆盖。
- [x] 3.6 让受保护资源显式声明可接受的 Realm／Domain 与最低认证强度；未声明的 C端路由 fail-closed。HTTP 场景验证 Realm A 的单因素手机会话不能访问 Realm B 专属或更高强度资源，显式共享资源可访问。当前签发路径均为单因素，强度 2 需未来追加凭据验证后启用。
- [x] 3.7 Auth Console、SDK/UI、Portal、现状与目标架构图、技术文档和现有调用方已同步；旧 Connection 范围归属兼容层已移除。OpenSpec 校验、28 suites / 162 项 client-auth/guards 测试、10 项 SDK 测试、构建、Portal 浏览器 fixture、统一 MySQL/SQLite 迁移及 `git diff --check` 通过；新增 `pnpm test:auth-integration` 为 PR 自动运行的 HTTP/SQLite fixture 门禁。真实 Google Social/Microsoft 未通过的条件见 `provider-acceptance-2026-09-29.md`。
