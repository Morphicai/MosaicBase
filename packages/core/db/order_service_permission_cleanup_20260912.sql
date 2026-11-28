-- 订单域切流后的权限清理。
-- 前置：order-service 动态菜单与多进程闭环已验收；确认无回滚需求后再执行。
-- 该脚本会移除已不再有代码消费者的旧 platform:order:read，执行前需备份并经授权。
START TRANSACTION;

DELETE FROM `op_sys_role_menu`
WHERE `permission_code` = 'platform:order:read';

SELECT `role_id`, `permission_code`
FROM `op_sys_role_menu`
WHERE `permission_code` IN ('platform:order:read', 'order-service:order:read')
ORDER BY `role_id`, `permission_code`;

COMMIT;
