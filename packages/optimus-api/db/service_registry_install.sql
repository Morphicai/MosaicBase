-- op_sys_service_registry 补列:Observed_Install_State 五列
--
-- service_ops_tables.sql 用 CREATE TABLE IF NOT EXISTS 建表,已存在的 dev 库不会因为
-- 改了那份脚本而补出新列,需要单独 ALTER。已在该脚本里同步加了这些列,供全新环境一步到位
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
-- 本库 MySQL 版本不支持 ADD COLUMN IF NOT EXISTS 语法,重复执行前先自行确认列是否已存在
--
-- 与 manifest* 字段组物理分列:manifest* 记录"平台上次拉取到了什么",
-- install* 记录"平台上次尝试调用安装端点的结果",复用同一组列会让"拉取成功但
-- 安装失败"这种常见的中间态无法表达。
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `install_status` varchar(20) NOT NULL DEFAULT 'not_declared'
    COMMENT '安装状态:not_declared/pending/in_progress/installed/failed' AFTER `manifest_pending_at`,
  ADD COLUMN `install_fingerprint` varchar(64) DEFAULT NULL
    COMMENT 'Desired_Install_State 窄指纹,只对 declared.install 计算' AFTER `install_status`,
  ADD COLUMN `installed_at` datetime DEFAULT NULL COMMENT '上次安装成功的时间' AFTER `install_fingerprint`,
  ADD COLUMN `install_failed_at` datetime DEFAULT NULL COMMENT '上次安装失败的时间' AFTER `installed_at`,
  ADD COLUMN `install_error` varchar(500) DEFAULT NULL COMMENT '最近一次安装失败原因(成功时清空)' AFTER `install_failed_at`;

-- 自检:补列成功时下面应返回 1 行且计数为 5
SELECT '补列' AS step, COUNT(*) AS should_be_5
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'op_sys_service_registry'
  AND COLUMN_NAME IN ('install_status', 'install_fingerprint', 'installed_at',
                      'install_failed_at', 'install_error');
