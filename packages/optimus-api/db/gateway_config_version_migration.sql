-- Add publish/revision/rollback metadata for the Gateway scope configuration.
-- Run after gateway_scope_routing_migration.sql (or on an installation where
-- scope and gateway_targets already exist).
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `gateway_config_version` int NOT NULL DEFAULT 1 COMMENT 'scope/target 配置版本，由平台递增' AFTER `gateway_targets`,
  ADD COLUMN `gateway_config_revision` varchar(64) DEFAULT NULL COMMENT '当前 scope/target 配置指纹' AFTER `gateway_config_version`,
  ADD COLUMN `gateway_config_previous` json DEFAULT NULL COMMENT '最近一次配置，供受控回滚' AFTER `gateway_config_revision`;
