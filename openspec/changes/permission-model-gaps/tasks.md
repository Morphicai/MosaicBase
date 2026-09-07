## 1. 先决：动作集合的事实源

- [ ] 1.1 决定 Open Question 3：`permissions.registry.json` 的每个 resource
      是否显式列 `actions`。展开需要知道"这个资源有哪些动作",
      从代码扫 `@Perm` 推导是可行的但脆——新增动作时清单不会报红
- [ ] 1.2 若决定加：清单补 actions，`check-perm-codes` 校验
      "代码里出现的 action 都在清单里"，并验证该检查会报红

## 2. 落码逻辑

- [ ] 2.1 `codesForLevel` 从返回 `[ns:res:*]` 改为返回该资源的全部具体动作码
- [ ] 2.2 `grantLevelOf` 保持不变（它已经用 `matches`，具体码同样能命中）
- [ ] 2.3 现有往返测试会红——**这是预期的**，逐条改对而不是改断言去迁就实现
- [ ] 2.4 新增断言：新增一个动作后，"读写"档落码随之变化，
      但**已存的授权记录不变**

## 3. 展开存量

- [ ] 3.1 先跑 `perm-snapshot.mjs --write` 冻结展开前的基线
- [ ] 3.2 写展开脚本（种子 SQL + 已有库的一次性 UPDATE，事务内，末尾自检
      "是否还有通配码残留"）
- [ ] 3.3 `perm-snapshot.mjs --check`：每个角色可访问端点集合逐条一致
- [ ] 3.4 一致性测试仍全绿

## 4. 收紧检查

- [ ] 4.1 决定 Open Question 2：`check-perm-codes` 的授予侧从 `validateGrant`
      收紧到 `validate`，让通配彻底成为只存在于界面与判定的概念
- [ ] 4.2 若收紧：验证它会报红（往种子里塞一个通配码）
- [ ] 4.3 **不要**收紧服务目录的 grants——那是服务身份，见 spec

## 5. 验证

- [ ] 5.1 真实登录：一个只读角色、一个读写角色，展开前后行为一致
- [ ] 5.2 模拟"新增动作"：加一个 `platform:content:delete` 的假接口，
      确认**没有任何角色**因此获得它。这条是本期存在的全部理由，
      不验它等于没做

## 6. 文档

- [ ] 6.1 `PERMISSION_MODEL.html`：说明为什么授权侧不再持久化通配
- [ ] 6.2 `PERMISSION_GUIDE.html`：运营侧界面语义没变，**大概率不用改**——
      先确认，别为了"文档同步"制造无谓改动
- [ ] 6.3 更新 `permissions.registry.json` 顶部说明（若 1.2 加了 actions）
