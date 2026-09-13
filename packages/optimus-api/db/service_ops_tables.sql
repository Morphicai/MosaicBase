-- service-ops:服务事件 outbox 表 + ServiceOps 权限码 + 服务目录专表(op_sys_service_registry)
-- 执行方式(dev): docker exec -i morphixai-cms-db-1 mysql -uroot -p*** optimus --default-character-set=utf8mb4 < 本文件

-- ----------------------------
-- 服务事件表:事务性 outbox,id 兼作消费游标。
-- 不引 broker;将来引 NATS 时本表升级为 relay 源
-- ----------------------------
CREATE TABLE IF NOT EXISTS `op_sys_service_event` (
  `id` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID,兼作消费游标',
  `source` varchar(50) NOT NULL COMMENT '事件来源服务(slug)',
  `type` varchar(100) NOT NULL COMMENT '事件类型,如 agent.run.finished',
  `payload` json DEFAULT NULL COMMENT '事件载荷',
  `by` varchar(50) DEFAULT NULL COMMENT '发起人账号(服务端记录)',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  PRIMARY KEY (`id`),
  KEY `idx_type` (`type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务事件(outbox)';

BEGIN;
-- ServiceOps 权限码:服务状态面板与事件流读取
INSERT IGNORE INTO `op_sys_role_menu` (`id`, `role_id`, `permission_code`) VALUES (68, 1, 'platform:service:read'), (1023, 1, 'platform:service:write'), (69, 2, 'platform:service:read'), (1024, 2, 'platform:service:write');


-- ----------------------------
-- 服务目录专表:探测/动态菜单/Agent 工具/zone 路由四个消费者的唯一事实源。
-- 曾复用字典集合行,但字典页(DataCollections 权限)一个删除就能端掉整个目录——
-- 基础设施数据与业务数据物理隔离,本表只有 ServiceOps 门后的接口能写。
-- path_prefix 唯一索引兜底 zone 前缀撞车(MySQL 多个 NULL 不冲突)
-- ----------------------------
CREATE TABLE IF NOT EXISTS `op_sys_service_registry` (
  `id` int NOT NULL AUTO_INCREMENT,
  `key` varchar(50) NOT NULL COMMENT '服务标识(slug)',
  `scope` varchar(50) DEFAULT NULL COMMENT 'Gateway 业务域(scope),全局唯一;NULL=不参与 scope 路由',
  `name` varchar(100) NOT NULL COMMENT '服务名',
  `base_url` varchar(500) NOT NULL COMMENT 'API 根,可含路径前缀,各 path 直接串接',
  `health_path` varchar(200) DEFAULT NULL,
  `metrics_path` varchar(200) DEFAULT NULL,
  `tools_path` varchar(200) DEFAULT NULL COMMENT 'Agent 工具声明端点',
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `entry_type` varchar(10) NOT NULL DEFAULT 'none' COMMENT 'none/embed/zone',
  `embed_url` varchar(500) DEFAULT NULL,
  `menu_title` varchar(100) DEFAULT NULL,
  `menu_icon` varchar(50) DEFAULT NULL,
  `perm_code` varchar(50) DEFAULT NULL,
  `perm_codes` json DEFAULT NULL COMMENT '应用入口可见权限码数组,任一命中即可',
  `path_prefix` varchar(50) DEFAULT NULL COMMENT 'zone 专用 URL 前缀,全域唯一',
  `api_path_prefixes` json DEFAULT NULL COMMENT '已废弃，历史迁移列；Gateway 使用 scope + gateway_targets',
  `gateway_targets` json DEFAULT NULL COMMENT 'Gateway Plane 到目标服务/本地挂载前缀的映射',
  `gateway_config_version` int NOT NULL DEFAULT 1 COMMENT 'scope/target 配置版本，由平台递增',
  `gateway_config_revision` varchar(64) DEFAULT NULL COMMENT '当前 scope/target 配置指纹',
  `gateway_config_previous` json DEFAULT NULL COMMENT '最近一次配置，供受控回滚',
  `trust_level` varchar(20) NOT NULL DEFAULT 'first-party' COMMENT '代码提供方可信程度:first-party/second-party/third-party。非业务重要性分级',
  `grants` json DEFAULT NULL COMMENT '该服务被授予的平台能力(服务的权限码,与用户权限码体系独立)',
  `parent_key` varchar(50) DEFAULT NULL COMMENT '归组到哪条记录之下(指向另一行的 key)。空=顶层;只支持两层',
  `sort_order` int NOT NULL DEFAULT 0,
  -- manifest 相关列的设计取舍见 service_registry_manifest.sql(为什么不复用 grants、
  -- 为什么只落自声明字段、为什么 manifest_failed_at 单独一列)
  `manifest` json DEFAULT NULL COMMENT '当前生效的 manifest(仅自声明字段,平台裁决字段不落库)',
  `manifest_version` int DEFAULT NULL COMMENT '当前生效 manifest 的协议版本',
  `manifest_fingerprint` varchar(64) DEFAULT NULL COMMENT '当前生效指纹(SHA-256 hex)。判等只看它,不看子应用自报的 revision',
  `manifest_fetched_at` datetime DEFAULT NULL COMMENT '上次拉取**成功**的时间。与 health 探测无关,两者分开看',
  `manifest_failed_at` datetime DEFAULT NULL COMMENT '上次拉取失败的时间。没有它,manifest_error 说不清是刚失败还是三天前',
  `manifest_error` varchar(500) DEFAULT NULL COMMENT '最近一次失败原因(拉取成功时清空)',
  `manifest_pending` json DEFAULT NULL COMMENT '最近一次待管理员裁决的自声明',
  `manifest_pending_fingerprint` varchar(64) DEFAULT NULL COMMENT '待裁决声明的指纹',
  `manifest_pending_fields` json DEFAULT NULL COMMENT '待裁决字段及前后值',
  `manifest_pending_at` datetime DEFAULT NULL COMMENT '待裁决产生时间',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_key` (`key`),
  UNIQUE KEY `uk_path_prefix` (`path_prefix`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务目录(基础设施,勿手工删改)';

-- ----------------------------
-- manifest 修订历史。**没有 UNIQUE(service_key, fingerprint)**:幂等由应用层比对
-- 目录行的 manifest_fingerprint 完成,那样 A→B→A 的回滚仍会各留一条,
-- 而唯一索引会把回滚这次真实变更静默吞掉
-- ----------------------------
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

-- 内置服务 seed:key 有唯一索引,INSERT IGNORE 天然幂等
--
-- **grants 必须显式写出**,不能靠列默认值。列默认是 NULL,而 toEntry() 把 NULL 归一成
-- 空数组——"没配"和"什么都不许"在服务目录里是同一种表现(这是刻意的,见该函数注释)。
-- 结果就是全新环境里所有内置服务的 grants 为空,@RequireGrant 的接口(如
-- /api/service/user-profile/*)一律 403。已存在的库由 service_registry_trust_model.sql
-- 的 UPDATE 兜底,新库只能靠这里。
-- 这里写死字面量而不是引用应用层常量:SQL 跑在应用之外。两边不一致时,
-- 以 service-trust.constants.ts 的 DEFAULT_GRANTS_BY_TRUST_LEVEL 为准。
--
-- Gateway 不依赖逐条 API 前缀。旧 api_path_prefixes 列仅为历史迁移保留，seed 统一置 NULL。
SET @first_party_grants = JSON_ARRAY(
  'user-profile:read-basic', 'user-profile:read-full', 'points:grant', 'oss:upload', 'shortlink:create',
  'cache:read', 'cache:write', 'order:create'
);
INSERT IGNORE INTO `op_sys_service_registry`
  (`key`, `scope`, `name`, `base_url`, `health_path`, `metrics_path`, `tools_path`, `enabled`, `entry_type`, `embed_url`, `menu_title`, `menu_icon`, `perm_code`, `perm_codes`, `path_prefix`, `api_path_prefixes`, `gateway_targets`, `trust_level`, `grants`, `sort_order`) VALUES
  ('optimus-api', NULL, '平台服务(optimus-api)', 'http://localhost:8084/api', '/health', '/metrics-lite', '/system/agent/tools', 1, 'none', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'first-party', @first_party_grants, 0),
  ('partner-service', 'partner', '合伙人服务(partner-service)', 'http://localhost:8089', '/health', '/metrics-lite', NULL, 1, 'embed', 'http://localhost:8084/admin/partner/', '合伙人服务', 'TeamOutlined', 'partner-service:partner:read', JSON_ARRAY('partner-service:partner:read'), NULL, NULL, JSON_OBJECT('publicApi', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''), 'admin', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''), 'internal', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', ''), 'page', JSON_OBJECT('serviceKey', 'partner-service', 'basePath', '/admin')), 'first-party', @first_party_grants, 0),
  ('marketing-service', 'marketing', '营销服务(marketing-service)', 'http://localhost:8090', '/health', '/metrics-lite', NULL, 1, 'embed', 'http://localhost:8084/admin/marketing/', '营销服务', 'NotificationOutlined', 'marketing-service:activity:read', JSON_ARRAY('marketing-service:activity:read'), NULL, NULL, JSON_OBJECT('publicApi', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', ''), 'admin', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', ''), 'internal', JSON_OBJECT('serviceKey', 'marketing-service', 'basePath', '')), 'first-party', @first_party_grants, 60),
  ('order-service', 'order', '订单服务(order-service)', 'http://localhost:8091', '/health', '/metrics-lite', NULL, 1, 'embed', 'http://localhost:8084/admin/order/', '订单管理', 'ShoppingCartOutlined', 'order-service:order:read', JSON_ARRAY('order-service:order:read', 'order-service:product:read'), NULL, NULL, JSON_OBJECT('publicApi', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''), 'admin', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin'), 'internal', JSON_OBJECT('serviceKey', 'order-service', 'basePath', ''), 'page', JSON_OBJECT('serviceKey', 'order-service', 'basePath', '/admin')), 'first-party', @first_party_grants, 70),
  ('agent-service', NULL, '智能体服务(agent-service)', 'http://localhost:8087', '/health', '/metrics-lite', NULL, 1, 'none', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'first-party', @first_party_grants, 10),
  ('optimus-ui', NULL, '管理基座(optimus-ui)', 'http://localhost:8082', '/', NULL, NULL, 1, 'none', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'first-party', @first_party_grants, 20),
  ('optimus-next', NULL, 'C端官网(optimus-next)', 'http://localhost:8086', '/', NULL, NULL, 1, 'none', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'first-party', @first_party_grants, 30),
  ('demo-activity', 'demo-activity', '演示活动(外部团队)', 'http://localhost:5190', '/', NULL, NULL, 1, 'embed', 'http://localhost:5190', '演示活动', 'AppstoreAddOutlined', 'demo-activity:app:read', JSON_ARRAY('demo-activity:app:read'), NULL, NULL, JSON_OBJECT('admin', JSON_OBJECT('serviceKey', 'demo-activity', 'basePath', '')), 'first-party', @first_party_grants, 40),
  ('zone-activity', 'activity', '活动中心(zone)', 'http://localhost:8088', '/activity', NULL, NULL, 1, 'zone', NULL, NULL, NULL, NULL, NULL, NULL, NULL, JSON_OBJECT('page', JSON_OBJECT('serviceKey', 'zone-activity', 'basePath', '/activity')), 'first-party', @first_party_grants, 50);
COMMIT;

-- DatabaseBackup 权限码:备份接口曾全员 @AllowNoPerm 裸奔(任何登录账号可下载整库备份),
-- 2026-08-24 收权为 @Perm("DatabaseBackup"),码只发给管理员角色
INSERT IGNORE INTO `op_sys_role_menu` (`id`, `role_id`, `permission_code`) VALUES (70, 1, 'platform:backup:read'), (1025, 1, 'platform:backup:write'), (71, 2, 'platform:backup:read'), (1026, 2, 'platform:backup:write');

-- ContentShortLink 权限码:短链管理接口曾无任何权限标注(无标注默认放行=登录即用),
-- 收权对齐前端菜单码
INSERT IGNORE INTO `op_sys_role_menu` (`id`, `role_id`, `permission_code`) VALUES (72, 1, 'platform:short-link:read'), (1027, 1, 'platform:short-link:write'), (73, 2, 'platform:short-link:read'), (1028, 2, 'platform:short-link:write');
