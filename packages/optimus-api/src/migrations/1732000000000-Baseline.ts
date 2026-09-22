import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Baseline migration —— optimus-api 首条迁移（database-migration-mechanism 变更）。
 *
 * 背景与由来见 openspec/changes/database-migration-mechanism/design.md
 * Decision 6：`typeorm migration:generate` 对着空库生成时会产出等价于空操作的
 * CREATE+DROP 对称 diff（TypeORM 已知长期缺陷，GitHub issue #3280 / #9394，
 * 0.2.x 与 0.3.x 均受影响），因此本文件改为手写，内容直接来自真实开发库
 * （已确认与当前 27 个 `*.entity.ts` 定义完全同步）的 `mysqldump --no-data`
 * 导出结果，仅做了两处必要调整：
 *
 * 1. 用 `SET FOREIGN_KEY_CHECKS` 包裹整段 CREATE TABLE——`op_sys_article` 与
 *    `op_sys_article_version` 之间存在真实的循环外键依赖
 *    （article 的 current_version_id/published_version_id 指向 article_version，
 *    article_version 的 article_id 又指向 article），mysqldump 默认顺序无法
 *    在严格外键检查下一次性建完，这是 MySQL 全量导入的标准做法，不是本文件
 *    独有的变通。
 * 2. 反向 `down()` 按 CREATE 的反序 DROP TABLE，同样临时关闭外键检查。
 *
 * 仅覆盖 optimus-api 当前 27 个 entity 对应的表；不覆盖已拆分到
 * order-service/partner-service/marketing-service 但历史遗留在共享库里的
 * `op_biz_activity` 等表（这些服务各自维护自己的 baseline，见 design.md）。
 *
 * MySQL/PostgreSQL 分支均执行本文件（SQLite 分支 synchronize 固定为 true，
 * 不跑迁移，见 Decision 5）。
 */
export class Baseline1732000000000 implements MigrationInterface {
    name = "Baseline1732000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("SET FOREIGN_KEY_CHECKS = 0");
        await queryRunner.query(`CREATE TABLE \`op_biz_client_user\` (
  \`user_id\` bigint NOT NULL AUTO_INCREMENT,
  \`username\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`email\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`phone\` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`password_hash\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`nickname\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`avatar\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`status\` enum('active','inactive','banned') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  \`register_source\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'direct',
  \`register_ip\` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`last_login_ip\` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`last_login_at\` datetime DEFAULT NULL,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  \`extra_data\` text COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (\`user_id\`),
  UNIQUE KEY \`IDX_e742b5a7b5e994f1967780efad\` (\`username\`),
  UNIQUE KEY \`IDX_aa4e2d5fb2647027f3746a6723\` (\`email\`),
  UNIQUE KEY \`IDX_199241ee00714da55cdfddd3da\` (\`phone\`),
  KEY \`IDX_7982ea6921ade88a13ce4b3e8f\` (\`status\`),
  KEY \`IDX_f99e80a730ca559d3b635ef8a0\` (\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='客户端用户表'`);
        await queryRunner.query(`CREATE TABLE \`op_biz_client_user_external_account\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`user_id\` bigint NOT NULL,
  \`platform\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`external_user_id\` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`external_username\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`external_email\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`external_avatar\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`is_primary\` tinyint NOT NULL DEFAULT '0',
  \`bind_time\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`last_sync_time\` datetime DEFAULT NULL,
  \`extra_data\` text COLLATE utf8mb4_unicode_ci,
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_4172b95f2f1568935b1655f768\` (\`platform\`,\`external_user_id\`),
  UNIQUE KEY \`IDX_648a3743d642033fcaa09fde44\` (\`user_id\`,\`platform\`),
  CONSTRAINT \`FK_0224bfd1cf1f1c660f6fe676a43\` FOREIGN KEY (\`user_id\`) REFERENCES \`op_biz_client_user\` (\`user_id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='客户端用户外部账号表'`);
        await queryRunner.query(`CREATE TABLE \`op_biz_contact\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`email\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '邮箱',
  \`phone_num\` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '' COMMENT '用户手机号码',
  \`address\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '地址',
  \`eng_address\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '' COMMENT '英文地址',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_feedback\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`email\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '邮箱',
  \`nick_name\` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '' COMMENT '昵称',
  \`message\` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL DEFAULT '' COMMENT '意见信息',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
        await queryRunner.query(`CREATE TABLE \`op_sys_article\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`slug\` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'URL友好的标识符',
  \`status\` enum('draft','published','archived') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'draft' COMMENT '当前发布状态',
  \`current_version_id\` bigint DEFAULT NULL COMMENT '当前版本ID',
  \`published_version_id\` bigint DEFAULT NULL COMMENT '已发布版本ID',
  \`category_id\` bigint NOT NULL COMMENT '分类ID',
  \`user_id\` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '创建者ID',
  \`is_deleted\` tinyint NOT NULL DEFAULT '0' COMMENT '是否已删除（软删除标记）',
  \`deleted_by\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '删除者ID',
  \`scheduled_at\` datetime DEFAULT NULL COMMENT '预定发布时间',
  \`published_at\` datetime DEFAULT NULL COMMENT '实际发布时间',
  \`deleted_at\` datetime DEFAULT NULL COMMENT '删除时间',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_f18777ad455af32bf722ade9f1\` (\`slug\`),
  KEY \`FK_18e21eb4e95c682576d2672fdd9\` (\`category_id\`),
  KEY \`FK_f86da6541924749e0c4447f238b\` (\`current_version_id\`),
  KEY \`FK_81b8fa09f5ad343066dc90c1711\` (\`published_version_id\`),
  CONSTRAINT \`FK_18e21eb4e95c682576d2672fdd9\` FOREIGN KEY (\`category_id\`) REFERENCES \`op_sys_category\` (\`id\`),
  CONSTRAINT \`FK_81b8fa09f5ad343066dc90c1711\` FOREIGN KEY (\`published_version_id\`) REFERENCES \`op_sys_article_version\` (\`id\`),
  CONSTRAINT \`FK_f86da6541924749e0c4447f238b\` FOREIGN KEY (\`current_version_id\`) REFERENCES \`op_sys_article_version\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='文章主表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_article_operation_log\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`article_id\` bigint NOT NULL COMMENT '文章ID',
  \`operationType\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '操作类型',
  \`description\` text COLLATE utf8mb4_unicode_ci COMMENT '操作描述',
  \`user_id\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '操作用户ID',
  \`status\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'success' COMMENT '操作状态: success, failed',
  \`errorMessage\` text COLLATE utf8mb4_unicode_ci COMMENT '错误信息',
  \`beforeData\` text COLLATE utf8mb4_unicode_ci COMMENT '操作前数据',
  \`afterData\` text COLLATE utf8mb4_unicode_ci COMMENT '操作后数据',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '操作时间',
  PRIMARY KEY (\`id\`),
  KEY \`FK_ad8cdf24f171fccbe6f538c3c9d\` (\`article_id\`),
  CONSTRAINT \`FK_ad8cdf24f171fccbe6f538c3c9d\` FOREIGN KEY (\`article_id\`) REFERENCES \`op_sys_article\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='文章操作日志表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_article_version\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`article_id\` bigint NOT NULL COMMENT '文章ID',
  \`version_number\` int NOT NULL COMMENT '版本号',
  \`title\` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文章标题',
  \`summary\` text COLLATE utf8mb4_unicode_ci COMMENT '文章摘要',
  \`sort_weight\` int NOT NULL DEFAULT '0' COMMENT '排序权重，数值越大越靠前',
  \`seo_title\` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'SEO标题',
  \`seo_description\` text COLLATE utf8mb4_unicode_ci COMMENT 'SEO描述',
  \`seo_keywords\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'SEO关键词',
  \`status\` enum('draft','published','archived') COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '版本状态',
  \`is_current\` tinyint NOT NULL DEFAULT '0' COMMENT '是否为当前版本',
  \`user_id\` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '版本创建者ID',
  \`content\` text COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文章内容(HTML格式)',
  \`cover_images\` text COLLATE utf8mb4_unicode_ci COMMENT '封面图片数组',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '版本创建时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`uk_article_version\` (\`article_id\`,\`version_number\`),
  KEY \`idx_article_id\` (\`article_id\`),
  KEY \`idx_status\` (\`status\`),
  KEY \`idx_is_current\` (\`is_current\`),
  KEY \`idx_create_date\` (\`create_date\`),
  CONSTRAINT \`FK_8414d0941f1402a3845663a1540\` FOREIGN KEY (\`article_id\`) REFERENCES \`op_sys_article\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='文章版本表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_category\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '分类名称',
  \`code\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '分类标识符',
  \`description\` text COLLATE utf8mb4_unicode_ci COMMENT '分类描述',
  \`is_built_in\` tinyint NOT NULL DEFAULT '0' COMMENT '是否为内置分类',
  \`sort_weight\` int NOT NULL DEFAULT '0' COMMENT '排序权重',
  \`parent_id\` bigint DEFAULT NULL COMMENT '父分类ID',
  \`config\` text COLLATE utf8mb4_unicode_ci COMMENT '分类配置(JSON格式)',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_aaacbf14bb0b1968252fd90add\` (\`code\`),
  KEY \`FK_795943ad65c5928d19958cb6628\` (\`parent_id\`),
  CONSTRAINT \`FK_795943ad65c5928d19958cb6628\` FOREIGN KEY (\`parent_id\`) REFERENCES \`op_sys_category\` (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='文章分类表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_database_backup\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`fileName\` varchar(255) NOT NULL COMMENT '备份文件名',
  \`fileKey\` varchar(500) NOT NULL COMMENT '文件键名（OSS路径）',
  \`fileSize\` bigint NOT NULL COMMENT '文件大小（字节）',
  \`backupType\` varchar(20) NOT NULL COMMENT '备份类型：auto/manual',
  \`storageProvider\` varchar(50) NOT NULL COMMENT '存储提供商',
  \`status\` varchar(20) NOT NULL DEFAULT 'pending' COMMENT '备份状态',
  \`startTime\` datetime NOT NULL COMMENT '备份开始时间',
  \`completedTime\` datetime DEFAULT NULL COMMENT '备份完成时间',
  \`duration\` int DEFAULT NULL COMMENT '备份耗时（毫秒）',
  \`errorMessage\` text COMMENT '错误信息',
  \`description\` varchar(500) DEFAULT NULL COMMENT '备份描述',
  \`createdBy\` int DEFAULT NULL COMMENT '创建人ID',
  \`createDate\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`updateDate\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  \`isDeleted\` tinyint NOT NULL DEFAULT '0' COMMENT '是否已删除',
  \`deletedAt\` datetime DEFAULT NULL COMMENT '删除时间',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='数据库备份记录表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_dictionary\` (
  \`id\` int NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  \`collection\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '集合名称',
  \`key\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '字典键',
  \`user_id\` int DEFAULT NULL COMMENT '用户ID（仅user_private类型集合使用）',
  \`sort_order\` int NOT NULL DEFAULT '0' COMMENT '排序顺序',
  \`status\` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active' COMMENT '状态',
  \`remark\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '备注说明',
  \`value\` text COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '字典值（JSON格式）',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  KEY \`IDX_bed5cb099a4a178735255f3e73\` (\`sort_order\`),
  KEY \`IDX_051331ed388cf0668f4f5da588\` (\`status\`),
  KEY \`IDX_e15f6899423992e0154ac2656a\` (\`collection\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字典数据表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_dictionary_collection\` (
  \`id\` int NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  \`name\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '集合名称（唯一标识）',
  \`display_name\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '显示名称',
  \`description\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '集合描述',
  \`data_type\` enum('object','array','string','number','boolean','image','file') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'object' COMMENT '数据类型',
  \`access_type\` enum('private','public_read','public_write','user_private') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'private' COMMENT '访问类型',
  \`max_items\` int NOT NULL DEFAULT '1000' COMMENT '最大条目数',
  \`max_items_per_user\` int NOT NULL DEFAULT '100' COMMENT '每个用户最大条目数',
  \`status\` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active' COMMENT '状态',
  \`schema\` text COLLATE utf8mb4_unicode_ci COMMENT '数据结构定义（JSON Schema）',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_7f6b8777a77b33b5667dda70c8\` (\`name\`),
  KEY \`IDX_fb14a23bee646fc5bc4500ab10\` (\`status\`),
  KEY \`IDX_80dce496ba2d72cb1813811734\` (\`access_type\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='字典集合配置表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_document\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`doc_key\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '文案中心 Key',
  \`source\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '描述当前 Item 来源',
  \`type\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '当前文案 Item 类型',
  \`user_id\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '操作人',
  \`description\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL COMMENT '对当前文案 Item 的简要描述',
  \`is_public\` tinyint NOT NULL DEFAULT '0' COMMENT '是否对外公开',
  \`show_on_menu\` tinyint NOT NULL DEFAULT '0' COMMENT '该文案中心是否需要展示在菜单上',
  \`is_built_in\` tinyint NOT NULL DEFAULT '0' COMMENT '是否为内置数据',
  \`content\` text COLLATE utf8mb4_general_ci NOT NULL COMMENT '文案内容',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
        await queryRunner.query(`CREATE TABLE \`op_sys_document_perm\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`user_id\` bigint NOT NULL DEFAULT '0' COMMENT '用户id',
  \`role_id\` bigint NOT NULL DEFAULT '0' COMMENT '角色id',
  \`document_id\` bigint NOT NULL COMMENT '文案中心id',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
        await queryRunner.query(`CREATE TABLE \`op_sys_form_entry\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`form_id\` bigint NOT NULL,
  \`schema_version\` int NOT NULL,
  \`source_ip\` varchar(64) DEFAULT NULL,
  \`data_json\` text NOT NULL,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='动态表单提交数据'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_form_schema\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) NOT NULL,
  \`slug\` varchar(64) NOT NULL,
  \`enabled\` tinyint NOT NULL DEFAULT '0',
  \`schema_version\` int NOT NULL DEFAULT '1',
  \`schema_json\` text NOT NULL,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_35fcb4151301379797ce510475\` (\`slug\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='动态表单定义'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_i18n_entry\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`namespace\` varchar(64) NOT NULL,
  \`key\` varchar(128) NOT NULL,
  \`remark\` varchar(255) DEFAULT NULL,
  \`translations\` text NOT NULL,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_5b8129d2b3d8d94ce6ac24c6a2\` (\`namespace\`,\`key\`),
  KEY \`IDX_460c2bc01b1c0c268231ee9a43\` (\`namespace\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='多语言键值'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_operation_log\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`module\` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '模块名称，如：user, role, menu',
  \`action\` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '操作类型，如：create, update, delete',
  \`description\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '操作描述',
  \`user_id\` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '操作用户ID',
  \`status\` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'success' COMMENT '操作状态: success, failed',
  \`error_message\` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci COMMENT '错误信息',
  \`duration\` int DEFAULT NULL COMMENT '操作耗时(毫秒)',
  \`ip\` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '操作者IP地址',
  \`user_agent\` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户代理信息',
  \`method\` varchar(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'HTTP请求方法',
  \`path\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '请求路径',
  \`before_data\` text COLLATE utf8mb4_unicode_ci COMMENT '操作前数据',
  \`after_data\` text COLLATE utf8mb4_unicode_ci COMMENT '操作后数据',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '操作时间',
  PRIMARY KEY (\`id\`),
  KEY \`IDX_44bd07a6c21a42c23432023af1\` (\`create_date\`),
  KEY \`IDX_d5a461ea760bee3ddb4340b1d2\` (\`user_id\`),
  KEY \`IDX_113e3e691869e0971fa13702ae\` (\`module\`,\`action\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统操作日志表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_oss\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`url\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件 url',
  \`ossKey\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件hash key',
  \`thumbnail_url\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件缩略图 url',
  \`size\` int NOT NULL COMMENT '文件size',
  \`type\` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件mimetype类型',
  \`location\` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '文件存放位置',
  \`business\` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '业务描述字段，可以字符串，也可以是 JSON 字符串',
  \`user_id\` bigint NOT NULL COMMENT '上传用户id',
  \`user_account\` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '上传用户帐号',
  \`storage_provider\` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'local' COMMENT '存储提供商类型 (minio, aliyun, local)',
  \`file_key\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '存储文件键名',
  \`cdn_url\` varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT 'CDN加速地址',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`);
        await queryRunner.query(`CREATE TABLE \`op_sys_role\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`name\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '角色名称',
  \`remark\` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '角色备注',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`);
        await queryRunner.query(`CREATE TABLE \`op_sys_role_leader\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`role_id\` bigint NOT NULL COMMENT 'role id',
  \`leader_id\` bigint NOT NULL COMMENT 'leader id(userId)',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_de5de006b804e93f683f265255\` (\`leader_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
        await queryRunner.query(`CREATE TABLE \`op_sys_role_menu\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`role_id\` bigint NOT NULL COMMENT '角色 id',
  \`permission_code\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '权限编码',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`);
        await queryRunner.query(`CREATE TABLE \`op_sys_service_event\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT COMMENT '主键ID,兼作消费游标',
  \`source\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '事件来源服务(slug)',
  \`type\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '事件类型,如 agent.run.finished',
  \`by\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '发起人账号(服务端记录)',
  \`payload\` text COLLATE utf8mb4_unicode_ci COMMENT '事件载荷',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  PRIMARY KEY (\`id\`),
  KEY \`IDX_66fe8dbcc3fd0fb14de935fcfc\` (\`type\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务事件(outbox)'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_service_manifest_history\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`service_key\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`fingerprint\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`manifest_version\` int DEFAULT NULL,
  \`revision\` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`source\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`applied\` tinyint NOT NULL DEFAULT '0',
  \`reject_reason\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`manifest\` text COLLATE utf8mb4_unicode_ci,
  \`ignored_fields\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  KEY \`idx_service_created\` (\`service_key\`,\`created_at\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务 manifest 修订历史(基础设施)'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_service_registry\` (
  \`id\` int NOT NULL AUTO_INCREMENT,
  \`key\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`name\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`base_url\` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`health_path\` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`metrics_path\` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`tools_path\` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`enabled\` tinyint NOT NULL DEFAULT '1',
  \`entry_type\` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'none',
  \`embed_url\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`menu_title\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`menu_icon\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`perm_code\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`path_prefix\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`trust_level\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'first-party',
  \`parent_key\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`sort_order\` int NOT NULL DEFAULT '0',
  \`manifest_version\` int DEFAULT NULL,
  \`manifest_fingerprint\` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`manifest_fetched_at\` datetime DEFAULT NULL,
  \`manifest_failed_at\` datetime DEFAULT NULL,
  \`manifest_error\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`manifest_pending_fingerprint\` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`manifest_pending_at\` datetime DEFAULT NULL,
  \`scope\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`perm_codes\` text COLLATE utf8mb4_unicode_ci,
  \`gateway_targets\` text COLLATE utf8mb4_unicode_ci,
  \`gateway_config_version\` int NOT NULL DEFAULT '1',
  \`gateway_config_revision\` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`gateway_config_previous\` text COLLATE utf8mb4_unicode_ci,
  \`install_status\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'not_declared',
  \`install_fingerprint\` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`installed_at\` datetime DEFAULT NULL,
  \`install_failed_at\` datetime DEFAULT NULL,
  \`install_error\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`api_path_prefixes\` text COLLATE utf8mb4_unicode_ci,
  \`grants\` text COLLATE utf8mb4_unicode_ci,
  \`manifest\` text COLLATE utf8mb4_unicode_ci,
  \`manifest_pending\` text COLLATE utf8mb4_unicode_ci,
  \`manifest_pending_fields\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_b5bbe37db263d25916883b0d78\` (\`key\`),
  UNIQUE KEY \`IDX_a0c4a9b5d824fdcd38ff7f95b8\` (\`scope\`),
  UNIQUE KEY \`IDX_24019caf76222cb1d16f464d01\` (\`path_prefix\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='服务目录(基础设施,勿手工删改)'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_short_link\` (
  \`id\` int NOT NULL AUTO_INCREMENT COMMENT '主键ID',
  \`token\` varchar(6) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '6位短链token',
  \`target\` text COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '目标内容（支持字符串或JSON格式）',
  \`status\` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active' COMMENT '状态',
  \`source\` enum('admin','system','api') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'admin' COMMENT '来源',
  \`disabled\` tinyint NOT NULL DEFAULT '0' COMMENT '是否禁用',
  \`use_count\` int NOT NULL DEFAULT '0' COMMENT '使用次数',
  \`created_by\` int DEFAULT NULL COMMENT '创建人ID',
  \`remark\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '备注说明',
  \`last_used_at\` datetime DEFAULT NULL COMMENT '最后使用时间',
  \`extra\` text COLLATE utf8mb4_unicode_ci COMMENT '扩展字段（JSON格式）',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_f4fa47b45ef2e8e29a64583e47\` (\`token\`),
  KEY \`IDX_c7ae7fae28f7029f2a981720fe\` (\`disabled\`),
  KEY \`IDX_d58cc63db6fbd07f983c88db5c\` (\`created_by\`),
  KEY \`IDX_6489bfc3faaf958c04f3bce662\` (\`source\`),
  KEY \`IDX_fc34496cb37557dd2291a25525\` (\`status\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='短链表'`);
        await queryRunner.query(`CREATE TABLE \`op_sys_user\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`password\` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '用户登录密码',
  \`salt\` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '盐',
  \`account\` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '用户登录账号',
  \`phone_num\` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '用户手机号码',
  \`email\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '邮箱地址',
  \`status\` tinyint NOT NULL DEFAULT '1' COMMENT '所属状态: 1-有效，0-禁用',
  \`is_deleted\` tinyint NOT NULL DEFAULT '1' COMMENT '所属状态: 1-有效，0-已经被虚拟删除',
  \`avatar\` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT '' COMMENT '头像地址',
  \`type\` tinyint NOT NULL DEFAULT '1' COMMENT '帐号类型：0-超管， 1-普通用户',
  \`full_name\` varchar(30) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`deleted_date\` datetime DEFAULT NULL COMMENT '删除时间',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  \`last_login_time\` datetime DEFAULT NULL COMMENT '最后一次登录时间',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`);
        await queryRunner.query(`CREATE TABLE \`op_sys_user_role\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`user_id\` bigint NOT NULL COMMENT '用户id',
  \`role_id\` bigint NOT NULL COMMENT '角色id',
  PRIMARY KEY (\`id\`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci ROW_FORMAT=DYNAMIC`);
        await queryRunner.query("SET FOREIGN_KEY_CHECKS = 1");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("SET FOREIGN_KEY_CHECKS = 0");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_user_role`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_user`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_short_link`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_service_registry`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_service_manifest_history`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_service_event`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_role_menu`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_role_leader`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_role`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_oss`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_operation_log`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_i18n_entry`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_form_schema`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_form_entry`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_document_perm`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_document`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_dictionary_collection`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_dictionary`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_database_backup`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_category`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_article_version`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_article_operation_log`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_sys_article`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_feedback`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_contact`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_client_user_external_account`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_client_user`");
        await queryRunner.query("SET FOREIGN_KEY_CHECKS = 1");
    }
}
