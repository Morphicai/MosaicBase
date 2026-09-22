-- manifest 变更裁决：拉取到的自声明与线上生效值分开。
-- 路由/入口/入口权限码变化先进入 pending，管理员批准后才影响线上字段。
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `manifest_pending` json DEFAULT NULL
    COMMENT '最近一次待管理员裁决的自声明' AFTER `manifest_error`,
  ADD COLUMN `manifest_pending_fingerprint` varchar(64) DEFAULT NULL
    COMMENT '待裁决声明的指纹' AFTER `manifest_pending`,
  ADD COLUMN `manifest_pending_fields` json DEFAULT NULL
    COMMENT '待裁决字段及前后值' AFTER `manifest_pending_fingerprint`,
  ADD COLUMN `manifest_pending_at` datetime DEFAULT NULL
    COMMENT '待裁决产生时间' AFTER `manifest_pending_fields`;
