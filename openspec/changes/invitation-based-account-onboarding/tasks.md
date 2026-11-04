# Tasks

## 1. 数据模型与迁移

- [x] 1.1 新增 `AdminInvitationEntity`（`op_auth_admin_invitation`：emailDigest/emailCiphertext、targetUserId 可空、newAccountProfile 可空、connectionId 可空、tokenHash、status、expiresAt、createdBy、acceptedAt、投递状态），token 只存 SHA-256 哈希；验证：实体单测通过
- [x] 1.2 编写 TypeORM 迁移（建表 + 索引：tokenHash 唯一、(emailDigest,status) 普通索引），SQLite/MySQL 双方言；验证：迁移幂等可重放，`openspec validate` 通过
- [x] 1.3 邀请 token 生成/哈希/轮换工具（32 字节随机 + URL-safe base64），重发即轮换；验证：单测覆盖哈希不可逆与轮换使旧 token 失效

## 2. 邀请管理服务（控制面）

- [x] 2.1 `AdminInvitationService.create`：邮箱规范化+digest（复用 lookupDigestV1/encryptIdentifierValue）、目标形态校验（既有账号存在且可用 / 新建账号名唯一 fail-fast）、指定方式须已发布到管理完成泳道（复用 isPublishedToPrebindLane 判定）、同邮箱未决邀请防重、OperationLog；验证：单测覆盖全部拒绝分支
- [x] 2.2 `list/revoke/resend`：列表展示邮箱明文（仅管理端+审计）、撤销立即失效、重发轮换 token；验证：单测 + 既有权限码守卫生效
- [x] 2.3 邮件投递：复用 CONTACT_VERIFICATION_SENDER 通道，新增邀请模板（中英文），发送器未配置时创建即明确报错；验证：模板渲染单测 + 缺失配置报错单测
- [x] 2.4 控制面端点：`POST/GET/DELETE(auth-control-plane 下) invitations` 系列，权限码登记（perm:sync）；验证：http.sqlite spec 覆盖鉴权与 409/404 语义

## 3. 受邀人公开接受闭环（Core）

- [x] 3.1 公开端点 `GET /auth/invitations/:token`：返回邀请形态（激活路径类型/方式展示名/邮箱掩码），无效 token 一律通用 404（防枚举，不区分不存在/过期/撤销/已使用）；验证：http spec 覆盖四种无效形态响应一致
- [x] 3.2 `POST /auth/invitations/:token/begin-verify` + `confirm-verify`：复用 claim 验证码管线（邀请命名空间隔离），限流沿用既有防护阈值；验证：http spec 覆盖错误码超限限流
- [x] 3.3 `POST /auth/invitations/:token/activate-local`：邮箱验证凭据 + 本地密码设置（策略与既有本地登录一致），事务内创建/激活账号 + 邀请 accepted + 审计；验证：http.sqlite spec 全链路
- [x] 3.4 SSO 激活入口：邮箱验证通过后返回管理域 begin 载荷（带邀请关联参数），发起统一链；验证：http spec 断言 begin 事务携带邀请关联

## 4. SSO 回调认领钉死

- [x] 4.1 抽取共享邮箱规范化+digest 比较 helper（auth-login-domains 同层），两侧调用；验证：单测覆盖大小写/空白/国际化域名规范化
- [x] 4.2 `AdminSsoCompletionService` 认领分支：按 (connectionId, issuer, subject) miss 后→取邮箱证明（trustedEmailSources 白名单 + verified 标志）→ 查 pending 邀请 → 泳道再校验 → 事务内建 LINKED 预绑定行（+新建账号路径建 UserEntity）+ 邀请 accepted + OperationLog；验证：单测覆盖邮箱不匹配/证明不可信/sub 占用/方式停用四个拒绝分支
- [x] 4.3 M5 兼容：认领建立的会话按既有 provenance 记录（connectionId/realmId/adminIdentityId + 三个版本号）；验证：admin-session spec 扩展用例通过
- [x] 4.4 管理端公开配置/登录页不误暴露邀请语义（钉死前的待认领邀请不出现在 adminPublicConfig）；验证：既有 runtime spec 回归通过

## 5. 管理端 UI（mosaic-admin）

- [x] 5.1 身份工作区/用户管理新增「邀请」入口与邀请列表（状态/邮箱/方式/过期时间/操作：重发/撤销）；验证：页面按界面约定（中英文/错误态/键盘）渲染
- [x] 5.2 创建邀请表单（邮箱、目标形态、可选 SSO 方式、账号名），冲突/不可用方式的前端提示；验证：表单校验与 API 错误映射
- [x] 5.3 受邀人落地页 `/invite/:token`（公开路由）：邮箱验证码步骤 → 双激活路径展示（SSO 按钮 / 本地密码表单），失效 token 通用提示；验证：公开路由不要求会话、四态无效 token 同文案

## 6. 端到端与收尾

- [x] 6.1 黑盒 E2E 用例：邀请→收码→SSO 钉死→登录后台（Keycloak 夹具复用）+ 本地密码激活路径 + 邮箱不匹配拒绝 + sub 占用拒绝；验证：admin-invitation-e2e.http.sqlite.spec.ts 4/4 通过(Keycloak 真机线需 SMTP sink,属部署验收)
- [x] 6.2 探针扩展：`deploy/probe.mjs` 增加邀请面形状用例（无效 token 防枚举响应一致）；验证：`node deploy/probe.mjs --json` 通过
- [x] 6.3 文档：SELF_HOSTING/ADMIN_LOGIN 补充邀请制开通说明（不写秘密）；验证：`pnpm check:docs` 通过
- [x] 6.4 全量回归：包级测试 + `openspec validate --specs --strict` + `git diff --check`；验证：0 失败
