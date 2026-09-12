-- Allow one application entry to be visible when any internal module permission matches.
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `perm_codes` json DEFAULT NULL COMMENT '应用入口可见权限码数组,任一命中即可' AFTER `perm_code`;

UPDATE `op_sys_service_registry`
SET `perm_codes` = JSON_ARRAY(`perm_code`)
WHERE `perm_code` IS NOT NULL AND (`perm_codes` IS NULL OR JSON_LENGTH(`perm_codes`) = 0);

UPDATE `op_sys_service_registry`
SET `perm_codes` = JSON_ARRAY('order-service:order:read', 'order-service:product:read')
WHERE `key` = 'order-service';
