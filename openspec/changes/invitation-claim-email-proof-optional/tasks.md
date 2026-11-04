# Tasks

## 1. 策略面

- [ ] 1.1 `auth-domain-link-policy` 增加 `invitationClaimEmailProof: "required" | "optional"` 解析：缺省/非法值归一为 `required`（fail-closed），类型与测试同步。
- [ ] 1.2 管理端身份域配置界面暴露该策略项（带宽松模式安全警示文案，中英文）；策略变更经既有配置更新入口落操作日志。

## 2. 邀请接受 begin 绑定（D2）

- [ ] 2.1 新增 `POST /auth/invitations/:token/begin-sso`：校验 token 有效 + `emailVerifiedAt` 已置 + 指定方式可用，创建管理域认证事务并把 invitationId 写入事务 context，返回授权跳转参数；无效 token 走通用失效响应（防枚举一致）。
- [ ] 2.2 邀请接受页前端改走专用 begin 入口；公共 begin 行为不变（无邀请引用）。

## 3. 回调认领优先级（D3/D4）

- [ ] 3.1 `tryInvitationClaim` 重排：可信证明优先走现行严格匹配；证明缺失/不可信时仅在域策略 `optional` 且事务 context 携带邀请引用时进入降级认领。
- [ ] 3.2 `AdminInvitationService` 新增按引用认领：复核邀请 pending + 邮箱已验证 + 方式与回调 connection 一致 + sub 未占用，然后钉死；任何不符返回 null（调用方走既有统一 403）。
- [ ] 3.3 降级成功写独立审计动作（`admin_invitation_claim_bearer`：connection/issuer/sub digest + invitationId + 「未做 IdP 邮箱匹配」标注）；失败路径审计与今天一致（只 digest，防枚举不变）。

## 4. 测试与文档

- [ ] 4.1 单测：策略解析（缺省/非法→required）；begin-sso 绑定（token 无效通用响应、未验证邮箱拒绝）；认领优先级（证明在场恒严格、证明矛盾拒绝降级、optional+引用降级成功、无引用不走降级、sub 占用拒绝）；审计动作分离。
- [ ] 4.2 E2E 脚本补一条 optional 模式用例（域策略切 optional + 无邮箱权限租户形态可由 mock userinfo 复现，无需真实租户重跑）。
- [ ] 4.3 文档：身份域策略参考补 `invitationClaimEmailProof` 契约与适用场景说明。
- [ ] 4.4 `openspec validate invitation-claim-email-proof-optional --strict` 通过；归档前与 feishu-live-verification 验收记录交叉引用。
