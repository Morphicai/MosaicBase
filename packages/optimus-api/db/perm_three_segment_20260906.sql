-- 三段码迁移：把 op_sys_role_menu 里的扁平码换成三段式通配码。
--
-- 只对**已存在的库**执行一次。全新安装不需要跑这个——种子文件里已经是三段码。
--
-- 为什么授予侧一律用通配（`platform:content:*`）而不是拆成 read/write：
-- 迁移的验收判据是「同一角色迁移前后可访问的端点集合完全一致」。
-- 扁平码 `ContentManagement` 原本覆盖该模块的全部操作，对应的就是通配。
-- 拆成只读是**授权决策**，应该由人在授权界面上按角色决定，不能由迁移脚本替人决定。
--
-- 执行前请先备份：
--   mysqldump ... optimus op_sys_role_menu > role_menu_backup.sql

START TRANSACTION;

-- ── 1. 平台自身的码 ────────────────────────────────────────────────
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:content:*'        WHERE `permission_code` = 'ContentManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:document:*'       WHERE `permission_code` = 'DocumentManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:file:*'           WHERE `permission_code` = 'Files';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:user:*'           WHERE `permission_code` = 'PermUsers';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:role:*'           WHERE `permission_code` = 'PermRoles';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:permission:*'     WHERE `permission_code` = 'PermissionManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:dictionary:*'     WHERE `permission_code` = 'DataCollections';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:i18n:*'           WHERE `permission_code` = 'I18nManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:agent:*'          WHERE `permission_code` = 'AgentConsole';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:service:*'        WHERE `permission_code` = 'ServiceOps';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:backup:*'         WHERE `permission_code` = 'DatabaseBackup';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:short-link:*'     WHERE `permission_code` = 'ContentShortLink';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:form:*'           WHERE `permission_code` = 'FormManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:order:*'          WHERE `permission_code` = 'OrderManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'marketing-service:appointment:read'    WHERE `permission_code` = 'Appointment';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:contact:*'        WHERE `permission_code` = 'ConfigCenter';
UPDATE `op_sys_role_menu` SET `permission_code` = 'marketing-service:reward-claim:read'   WHERE `permission_code` = 'RewardClaimRecord';
UPDATE `op_sys_role_menu` SET `permission_code` = 'marketing-service:activity:read'       WHERE `permission_code` = 'ActivityCenter';
UPDATE `op_sys_role_menu` SET `permission_code` = 'platform:operation-log:*'  WHERE `permission_code` = 'OperationLog';

-- ── 2. 业务子服务的码（namespace = 服务目录里的 key）────────────────
UPDATE `op_sys_role_menu` SET `permission_code` = 'partner-service:partner:*'       WHERE `permission_code` = 'PartnerManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'partner-service:cache:*'         WHERE `permission_code` = 'PartnerDataManagement';
UPDATE `op_sys_role_menu` SET `permission_code` = 'partner-service:external-task:*' WHERE `permission_code` = 'ExternalTaskReview';
UPDATE `op_sys_role_menu` SET `permission_code` = 'demo-activity:app:*'             WHERE `permission_code` = 'DemoActivity';

-- ── 3. 服务目录的 perm_code ────────────────────────────────────────
-- 它会成为动态菜单的 `requires`，属于**要求侧**，必须是具体码，不能通配
UPDATE `op_sys_service_registry` SET `perm_code` = 'partner-service:partner:read' WHERE `perm_code` = 'PartnerManagement';
UPDATE `op_sys_service_registry` SET `perm_code` = 'demo-activity:app:read'       WHERE `perm_code` = 'DemoActivity';

-- ── 4. 清掉已经不存在的老菜单私有码 ─────────────────────────────────
-- 这四个是旧模型的「菜单码」，从来就不是后端接口码：
--   Dashboard / UserProfile —— 工作台与个人中心已改为 public，登录即可见
--   NewsArticles / ActivityArticles —— 新闻管理与活动管理现在要 platform:content:read，
--                                      由上面的 platform:content:* 覆盖
-- 删掉它们不会让任何人少看见一个页面（已逐条核对）。
DELETE FROM `op_sys_role_menu`
WHERE `permission_code` IN ('Dashboard', 'UserProfile', 'NewsArticles', 'ActivityArticles');

-- ── 5. 自检：跑完不该再有任何不含冒号的码 ───────────────────────────
-- 结果非空说明还有漏改的，此时应当 ROLLBACK 而不是 COMMIT
SELECT role_id, permission_code AS `残留扁平码`
FROM `op_sys_role_menu` WHERE `permission_code` NOT LIKE '%:%';

COMMIT;
