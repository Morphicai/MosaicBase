-- 营销域已经物理迁移到 marketing-service；旧 platform 命名空间不再代表这些接口。
-- 直接把存量授权改到子服务 namespace，不保留兼容授权，避免旧码继续扩大可达范围。
UPDATE `op_sys_role_menu`
SET `permission_code` = CASE `permission_code`
    WHEN 'platform:activity:read' THEN 'marketing-service:activity:read'
    WHEN 'platform:appointment:read' THEN 'marketing-service:appointment:read'
    WHEN 'platform:reward-claim:read' THEN 'marketing-service:reward-claim:read'
    WHEN 'platform:reward-claim:write' THEN 'marketing-service:reward-claim:write'
    WHEN 'platform:activity:*' THEN 'marketing-service:activity:read'
    WHEN 'platform:appointment:*' THEN 'marketing-service:appointment:read'
    WHEN 'platform:reward-claim:*' THEN 'marketing-service:reward-claim:read'
    WHEN 'ActivityCenter' THEN 'marketing-service:activity:read'
    WHEN 'Appointment' THEN 'marketing-service:appointment:read'
    WHEN 'RewardClaimRecord' THEN 'marketing-service:reward-claim:read'
    ELSE `permission_code`
END
WHERE `permission_code` IN (
    'platform:activity:read', 'platform:appointment:read',
    'platform:reward-claim:read', 'platform:reward-claim:write',
    'platform:activity:*', 'platform:appointment:*', 'platform:reward-claim:*',
    'ActivityCenter', 'Appointment', 'RewardClaimRecord'
);
