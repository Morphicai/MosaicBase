-- 订单服务接入服务目录。新库由 service_ops_tables.sql 一并 seed；
-- 已有开发库执行本脚本后，仍需在切流前完成角色权限与静态路由收口。
-- 该脚本只新增目录记录，不改现有角色授权，避免双跑阶段让旧菜单失效。

SET @first_party_grants = JSON_ARRAY(
  'user-profile:read-basic', 'user-profile:read-full', 'points:grant', 'oss:upload', 'shortlink:create', 'order:create'
);

INSERT IGNORE INTO `op_sys_service_registry`
  (`key`, `scope`, `name`, `base_url`, `health_path`, `metrics_path`, `tools_path`, `enabled`, `entry_type`,
   `embed_url`, `menu_title`, `menu_icon`, `perm_code`, `perm_codes`, `path_prefix`, `api_path_prefixes`,
   `gateway_targets`, `trust_level`, `grants`, `sort_order`)
VALUES
  ('order-service', 'order', '订单服务(order-service)', 'http://localhost:8091', '/health', '/metrics-lite', NULL,
   1, 'embed', 'http://localhost:8084/admin/order/', '订单管理', 'ShoppingCartOutlined',
   'order-service:order:read', JSON_ARRAY('order-service:order:read', 'order-service:product:read'), NULL,
   NULL,
   JSON_OBJECT('publicApi', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''),
               'admin', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin'),
               'internal', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''),
               'page', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin')),
   'first-party', @first_party_grants, 70);

SELECT `key`, `scope`, `entry_type`, `base_url`, `embed_url`, `perm_code`, `gateway_targets`
FROM `op_sys_service_registry`
WHERE `key` = 'order-service';
