-- Gateway scope/target migration for existing installations.
-- Scope is business-domain ownership; targets are selected per Gateway plane.
-- This is a one-time migration. It is intentionally not silently re-runnable because
-- an already-present column may carry a newer production definition.
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `scope` varchar(50) DEFAULT NULL COMMENT 'Gateway 业务域(scope),全局唯一;NULL=不参与 scope 路由' AFTER `key`,
  ADD COLUMN `gateway_targets` json DEFAULT NULL COMMENT 'Gateway Plane 到目标服务/本地挂载前缀的映射' AFTER `api_path_prefixes`,
  ADD UNIQUE KEY `uk_gateway_scope` (`scope`);

UPDATE `op_sys_service_registry`
SET `scope` = 'partner',
    `api_path_prefixes` = NULL,
    `embed_url` = 'http://localhost:8084/admin/partner/',
    `gateway_targets` = JSON_OBJECT(
      'publicApi', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''),
      'admin', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''),
      'internal', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''),
      'page', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', '/admin')
    )
WHERE `key` = 'partner-service';

UPDATE `op_sys_service_registry`
SET `scope` = 'marketing',
    `api_path_prefixes` = NULL,
    `embed_url` = 'http://localhost:8084/admin/marketing/',
    `gateway_targets` = JSON_OBJECT(
      'publicApi', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', ''),
      'admin', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', ''),
      'internal', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', '')
    )
WHERE `key` = 'marketing-service';

UPDATE `op_sys_service_registry`
SET `scope` = 'order',
    `api_path_prefixes` = NULL,
    `embed_url` = 'http://localhost:8084/admin/order/',
    `gateway_targets` = JSON_OBJECT(
      'publicApi', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''),
      'admin', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin'),
      'internal', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''),
      'page', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin')
    )
WHERE `key` = 'order-service';

UPDATE `op_sys_service_registry`
SET `scope` = 'activity',
    `api_path_prefixes` = NULL,
    `gateway_targets` = JSON_OBJECT(
      'page', JSON_OBJECT('serviceKey', 'zone-activity', 'basePath', '/activity')
    )
WHERE `key` = 'zone-activity';

UPDATE `op_sys_service_registry`
SET `scope` = 'demo-activity',
    `embed_url` = 'http://localhost:8084/admin/demo-activity/',
    `api_path_prefixes` = NULL,
    `gateway_targets` = JSON_OBJECT(
      'admin', JSON_OBJECT('serviceKey', 'demo-activity', 'basePath', '')
    )
WHERE `key` = 'demo-activity';
