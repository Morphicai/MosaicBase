-- 权限收权迭代:为本次新增 @Perm 的 controller 补权限码,授予管理员(1)和运营(2)。
-- 这些接口此前无 @Perm(guard 无标注即放行的历史遗留),现在 fail-closed 生效后
-- 必须有码才能访问——不发码等于连超管以外的角色都进不去,发码范围与现有前端
-- 菜单权限码(routes.js 里的 ActivityCenter/PartnerManagement 等同名项)对齐。
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
BEGIN;
INSERT IGNORE INTO `op_sys_role_menu` (`id`, `role_id`, `permission_code`) VALUES
  (74, 1, 'platform:order:*'),      (75, 2, 'platform:order:*'),
  (76, 1, 'platform:appointment:*'),          (77, 2, 'platform:appointment:*'),
  (78, 1, 'platform:contact:*'),         (79, 2, 'platform:contact:*'),
  (80, 1, 'platform:reward-claim:*'),    (81, 2, 'platform:reward-claim:*'),
  (82, 1, 'platform:activity:*'),       (83, 2, 'platform:activity:*'),
  (84, 1, 'partner-service:partner:*'),    (85, 2, 'partner-service:partner:*'),
  -- PartnerDataManagement 没有对应页面(合伙人页面已迁 embed),但**仍是活的接口码**:
  -- 它守着 partner-service 的 POST /biz/partner/admin/cache/refresh。
  -- ROADMAP.md:362 记的"孤儿码"说的是页面下线,不是码没用了——删掉会导致
  -- 除超管外没人能刷新积分缓存。查一个码是否还在用,必须连 packages/*/src 一起 grep,
  -- 只看 optimus-api 会漏掉子服务自己的 @Perm。
  (86, 1, 'partner-service:cache:*'),(87, 2, 'partner-service:cache:*'),
  (88, 1, 'partner-service:external-task:*'),   (89, 2, 'partner-service:external-task:*'),
  (90, 1, 'platform:operation-log:*'),         (91, 2, 'platform:operation-log:*');
COMMIT;
