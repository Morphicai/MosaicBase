# 实施状态：2026-09-29

当前任务 **14/15** 已完成，以 [`tasks.md`](tasks.md) 为准。3.4 已完成真实验收判定并记录“未通过、能力未交付”；唯一未勾选的 3.3 需要尚未就绪的真实 Auth0/Supabase Google Social 配置与回调，不能用本地 fixture 替代。

## 已交付

- 16 个统一 TypeORM 迁移建立 Domain 级当前标识、Google 规范身份、Domain Policy 和不可变归属审计。现有数据不从展示资料擅自提升为已验证别名；旧记录证明不足时迁移停止。
- 用户名密码只在选定 Connection 验证；已验证邮箱／手机号可用五分钟一次性 claim 绑定，展示值加密、查找值带密钥摘要。同一 Domain 的正式别名至多一个归属，一个用户可有多个邮箱。
- 身份目录按准确外部身份、可信 Google 原始 `iss + sub`、Domain Policy 认可的邮箱／手机号候选判定。直连 Google 与管理员固定的 Auth0 Google Social 有受限的规范身份适配；普通 `profile.email`、单独 `email_verified` 或 Supabase `user_metadata` 不授予关联。
- 证据不足返回 `link_required`，不签发候选账号会话。新近独立登录旧账号后可消费短期关联状态；刷新 token 保留原认证时间，不能冒充重新认证。默认未验证邮箱策略为待补验证，管理员可显式选择独立建号但不绑定邮箱。
- 已登录用户可查询脱敏标识、绑定、解绑、换绑、登记争议；管理员可审查争议但不能自动转移被占用号码。解绑需保留其它可用登录路径，通知通道不可用时 fail-closed。
- 管理后台可自建 Realm/Domain、设置邮箱证明来源、手机关闭／可选／首选、绑定排序、默认项及每 Realm 启停。手机首选要求声明独立恢复 Connection；短信 Sender/phone-otp Driver 未验收时不发布手机方法。
- SDK 核心保持无浏览器假设；Auth UI 展示全部就绪 Google 路径和可选择的多条密码路径，并接入待关联提示。C端资源显式声明 Realm、Domain 和最低认证强度；未声明时拒绝访问。

## 验证

- Auth 相关 Jest：**26 suites / 135 tests** 通过；SDK Node 测试 **10 项**通过。
- API、管理后台、Auth UI、Next Portal 构建通过；Portal 浏览器 fixture 覆盖多 Google/密码方式、待关联完成、SSR、Cookie、跨标签退出与异常状态。
- 真实 Auth0 Database OIDC 和 Supabase 密码 token exchange 的平台 Cookie、同 subject `userId`、刷新、退出和停用失效通过；见[真实供应商验收记录](provider-acceptance-2026-09-29.md)。
- 同一 16 个 TypeORM 迁移在临时 MySQL 空库通过；现有 SQLite 库副本迁移前后 `ClientUser` 都是 **5** 条，原库未写入。`openspec validate`、`git diff --check` 与旧认证消费检查通过。
- Birdview 现状图 revision 11、目标图 revision 13 经 schema 校验、重渲染及 1440×900 无头浏览器截图检查。Chrome 可视预览连接不可用；旧约束目录仍绑定现状图 revision 9，本次架构视图未把旧约束审查伪装成新版本验收。

## 尚未交付的外部验收

- Auth0 Google Social 测试租户存在 Connection，但缺上游 OAuth Client 配置且未绑定测试应用；Supabase 项目的 Google 和 Azure/Microsoft 未启用。现有 Supabase 管理配置令牌查询返回 401。两家的真实 Google `sub` 对照及 Microsoft 原始 `xms_edov` 均**未通过**。
- 没有真实短信 Sender 或 phone-otp Driver；SMTP 仅在部署者显式提供配置后可发送邮件验证码，当前本地配置未提供。手机号单因素的号码换主风险只完成模拟和策略验证，不能宣称短信生产验收。
- 实际会话强度目前均为 1；资源可拒绝强度不足的请求，但强度 2 的追加凭据签发路径尚未实现。
