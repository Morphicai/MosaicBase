-- Give the built-in administrator role access to the order-service product catalog.
INSERT IGNORE INTO `op_sys_role_menu` (`id`, `role_id`, `permission_code`)
VALUES (1030, 1, 'order-service:product:read'), (1031, 1, 'order-service:product:write'), (1032, 1, 'order-service:order:write');
