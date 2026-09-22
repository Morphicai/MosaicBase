-- op_sys_service_registry 补列:manifest + 拉取状态;新增 manifest 修订历史表
--
-- service_ops_tables.sql 用 CREATE TABLE IF NOT EXISTS 建表,已存在的 dev 库不会因为
-- 改了那份脚本而补出新列,需要单独 ALTER。已在该脚本里同步加了这些列与建表语句,
-- 供全新环境一步到位
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件
-- 本库 MySQL 版本不支持 ADD COLUMN IF NOT EXISTS 语法,重复执行前先自行确认列是否已存在

-- ----------------------------
-- 一、服务目录补列
-- ----------------------------
--
-- **不复用 grants。** 那是「平台授予这个服务的能力」,方向与 manifest 相反
-- (manifest 是「这个服务自称有什么能力」)。两者混一个字段,下一个人一定搞错:
-- 一边是平台裁决、子应用自报无效,另一边正是子应用自报的内容。
--
-- `manifest` 存的是**解析后的自声明字段**,不是拉回来的原文。
-- 平台裁决字段(key/base_url/enabled/trust_level/grants/parent_key/sort_order)
-- 一律不落这里——存进去会让读库的人以为它们生效了,而实际是被忽略的。
-- 被忽略了什么、为什么,记在历史表的 ignored_fields 里给管理员看。
ALTER TABLE `op_sys_service_registry`
  ADD COLUMN `manifest` json DEFAULT NULL
    COMMENT '当前生效的 manifest(仅自声明字段,平台裁决字段不落库)' AFTER `sort_order`,
  ADD COLUMN `manifest_version` int DEFAULT NULL
    COMMENT '当前生效 manifest 的协议版本' AFTER `manifest`,
  ADD COLUMN `manifest_fingerprint` varchar(64) DEFAULT NULL
    COMMENT '当前生效指纹(SHA-256 hex)。判等只看它,不看子应用自报的 revision' AFTER `manifest_version`,
  ADD COLUMN `manifest_fetched_at` datetime DEFAULT NULL
    COMMENT '上次拉取**成功**的时间。与 health 探测无关,两者分开看' AFTER `manifest_fingerprint`,
  ADD COLUMN `manifest_failed_at` datetime DEFAULT NULL
    COMMENT '上次拉取失败的时间。没有它,manifest_error 说不清是刚失败还是三天前' AFTER `manifest_fetched_at`,
  ADD COLUMN `manifest_error` varchar(500) DEFAULT NULL
    COMMENT '最近一次失败原因(拉取成功时清空)' AFTER `manifest_failed_at`,
  ADD COLUMN `manifest_pending` json DEFAULT NULL
    COMMENT '最近一次待管理员裁决的自声明' AFTER `manifest_error`,
  ADD COLUMN `manifest_pending_fingerprint` varchar(64) DEFAULT NULL
    COMMENT '待裁决声明的指纹' AFTER `manifest_pending`,
  ADD COLUMN `manifest_pending_fields` json DEFAULT NULL
    COMMENT '待裁决字段及前后值' AFTER `manifest_pending_fingerprint`,
  ADD COLUMN `manifest_pending_at` datetime DEFAULT NULL
    COMMENT '待裁决产生时间' AFTER `manifest_pending_fields`;

-- ----------------------------
-- 二、manifest 修订历史
-- ----------------------------
--
-- 为什么要留历史:manifest 变更分档(见 design.md),`pathPrefix`/`permCode` 这类
-- 必须裁决的字段,管理员批准或驳回的对象就是某一次具体修订。没有历史,
-- 「他上周声明的是什么」就查不到,裁决也无从复核。
--
-- **没有 UNIQUE(service_key, fingerprint)。** 幂等(同内容重复拉取不产生新记录)
-- 由应用层比对目录行的 manifest_fingerprint 完成——那样 A→B→A 的回滚仍会各留
-- 一条,而唯一索引会把回滚这次真实变更静默吞掉。
CREATE TABLE IF NOT EXISTS `op_sys_service_manifest_history` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `service_key` varchar(50) NOT NULL COMMENT '服务标识,指向 op_sys_service_registry.key',
  `fingerprint` varchar(64) NOT NULL COMMENT '该修订的指纹(SHA-256 hex)',
  `manifest_version` int DEFAULT NULL COMMENT '声明的协议版本(缺失按 1 处理)',
  `revision` varchar(64) DEFAULT NULL COMMENT '子应用自报的修订号,仅作参考——验证依据不能交给被验证方',
  `manifest` json DEFAULT NULL COMMENT '该修订的自声明字段',
  `source` varchar(500) DEFAULT NULL COMMENT '拉取来源 URL',
  `applied` tinyint(1) NOT NULL DEFAULT 0 COMMENT '是否生效。0=被拒或待裁决,此时线上仍是上一个生效版本',
  `reject_reason` varchar(500) DEFAULT NULL COMMENT '未生效的原因(版本不支持/命名空间越界/待裁决)',
  `ignored_fields` json DEFAULT NULL COMMENT '被忽略的平台裁决字段及原因。拉取模式没有回给子应用的通道,只能在这里给管理员看',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_service_created` (`service_key`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务 manifest 修订历史(基础设施)';

-- ----------------------------
-- 三、自检
-- ----------------------------
-- 补列与建表都成功时下面两条应各返回 1 行且计数正确。
-- 有输出为空的,说明这次 ALTER/CREATE 没落到预期的库上
SELECT '补列' AS step, COUNT(*) AS should_be_6
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'op_sys_service_registry'
  AND COLUMN_NAME IN ('manifest', 'manifest_version', 'manifest_fingerprint',
                      'manifest_fetched_at', 'manifest_failed_at', 'manifest_error');

SELECT '历史表' AS step, COUNT(*) AS should_be_1
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'op_sys_service_manifest_history';
