-- 订单域切换的权限准备：先补新 namespace，不删除旧 platform:order:read。
-- 双跑阶段保留旧码，待静态路由下线且动态 embed 验收完成后再清理旧码。
START TRANSACTION;

INSERT INTO `op_sys_role_menu` (`role_id`, `permission_code`)
SELECT 1, 'order-service:order:read'
WHERE NOT EXISTS (
  SELECT 1 FROM `op_sys_role_menu`
  WHERE `role_id` = 1 AND `permission_code` = 'order-service:order:read'
);

INSERT INTO `op_sys_role_menu` (`role_id`, `permission_code`)
SELECT 2, 'order-service:order:read'
WHERE NOT EXISTS (
  SELECT 1 FROM `op_sys_role_menu`
  WHERE `role_id` = 2 AND `permission_code` = 'order-service:order:read'
);

COMMIT;

SELECT `role_id`, `permission_code`
FROM `op_sys_role_menu`
WHERE `permission_code` = 'order-service:order:read'
ORDER BY `role_id`;
