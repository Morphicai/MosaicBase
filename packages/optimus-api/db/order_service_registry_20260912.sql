-- 订单服务接入服务目录。新库由 service_ops_tables.sql 一并 seed；
-- 已有开发库执行本脚本后，仍需在切流前完成角色权限与静态路由收口。
-- 该脚本只新增目录记录，不改现有角色授权，避免双跑阶段让旧菜单失效。

SET @first_party_grants = JSON_ARRAY(
  'user-profile:read-basic', 'user-profile:read-full', 'points:grant', 'oss:upload', 'shortlink:create'
);

INSERT IGNORE INTO `op_sys_service_registry`
  (`key`, `name`, `base_url`, `health_path`, `metrics_path`, `tools_path`, `enabled`, `entry_type`,
   `embed_url`, `menu_title`, `menu_icon`, `perm_code`, `perm_codes`, `path_prefix`, `api_path_prefixes`,
   `trust_level`, `grants`, `sort_order`)
VALUES
  ('order-service', '订单服务(order-service)', 'http://localhost:8091', '/health', '/metrics-lite', NULL,
   1, 'embed', 'http://localhost:8091/admin/', '订单管理', 'ShoppingCartOutlined',
   'order-service:order:read', JSON_ARRAY('order-service:order:read', 'order-service:product:read'), NULL, JSON_ARRAY('/biz/order'), 'first-party', @first_party_grants, 70);

SELECT `key`, `entry_type`, `base_url`, `embed_url`, `perm_code`, `api_path_prefixes`
FROM `op_sys_service_registry`
WHERE `key` = 'order-service';
