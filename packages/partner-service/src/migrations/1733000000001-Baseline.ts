import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Baseline migration —— partner-service 首条迁移（database-migration-mechanism 变更）。
 *
 * 背景见 openspec/changes/database-migration-mechanism/design.md Decision 6/
 * tasks.md 第4组：手写 baseline，理由与 order-service 一致（见该服务 baseline
 * 文件头注释），不重复展开。
 *
 * 覆盖 7 张表，实际状态分两类：
 * - `op_biz_partner_channel`/`op_biz_partner_hierarchy`/`op_biz_partner_profile`/
 *   `op_biz_task_completion_log` 此前已存在于共享 MySQL 开发库（optimus）里
 *   （历史遗留，从旧的手写 SQL 建表），列结构已核对与当前 entity 完全一致。
 * - `op_biz_service_install`/`op_biz_partner_admin_log` 此前完全不存在——
 *   是真实缺口，entity 定义已就位但从未被建出来过（该服务的 `app.module.ts`
 *   一直硬编码 `synchronize: false`）。
 *
 * `op_biz_external_task_submission` 同样此前不存在于共享库（是较新加入的
 * entity，尚未有任何环境跑过同步）。
 *
 * 数据来源：用 TypeORM `Connection.synchronize()` API（不是 CLI 的
 * `migration:generate`，理由同 order-service）对全新空库跑一次真实同步，
 * mysqldump 导出结果。7 张表之间没有外键约束，`up()`/`down()` 不需要处理
 * 依赖顺序。
 */
export class Baseline1733000000001 implements MigrationInterface {
    name = "Baseline1733000000001";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // 内置 L2 服务共用安装状态表；四服务按同一 MySQL 库依次跑 baseline 时，
        // 先执行的服务负责建表，后续服务必须安全复用它。
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS \`op_biz_service_install\` (
  \`key\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`install_version\` int NOT NULL,
  \`installed_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_partner_channel\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`partner_id\` bigint NOT NULL,
  \`channel_code\` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`name\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`short_url\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`status\` enum('active','disabled') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_5d65a24e5e7f49f980d322627b\` (\`partner_id\`,\`channel_code\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_partner_admin_log\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`partner_id\` bigint NOT NULL,
  \`operation_type\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`admin_id\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`reason\` text COLLATE utf8mb4_unicode_ci,
  \`before_data\` text COLLATE utf8mb4_unicode_ci,
  \`after_data\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  KEY \`IDX_a303c7bafddbf48fb2a7024fe1\` (\`admin_id\`),
  KEY \`IDX_3e642aa1d7136a35fa9d4b1854\` (\`partner_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_partner_hierarchy\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`parent_partner_id\` bigint NOT NULL,
  \`child_partner_id\` bigint NOT NULL,
  \`level\` tinyint NOT NULL,
  \`source_channel_id\` bigint DEFAULT NULL,
  \`bind_time\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`is_active\` tinyint NOT NULL DEFAULT '1',
  PRIMARY KEY (\`id\`),
  KEY \`IDX_be812696eb2fd7f0632324d0c3\` (\`child_partner_id\`,\`level\`,\`is_active\`),
  KEY \`IDX_f01a4780347d87d64c77fc1462\` (\`parent_partner_id\`,\`level\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_partner_profile\` (
  \`partner_id\` bigint NOT NULL AUTO_INCREMENT,
  \`user_id\` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`user_source\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'internal',
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`username\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`partner_code\` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`status\` enum('active','frozen','deleted') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  \`current_star\` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'NEW',
  \`total_mira\` bigint NOT NULL DEFAULT '0',
  \`join_time\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`last_update_time\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  \`remark\` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`extra_data\` text COLLATE utf8mb4_unicode_ci,
  \`team_name\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (\`partner_id\`),
  UNIQUE KEY \`IDX_e50c3e6c10aefe82bf340c44fa\` (\`partner_code\`),
  KEY \`IDX_9aa3a7508b512ab7c983a35e2c\` (\`user_id\`),
  KEY \`IDX_b81a14518ea691b72b3b641581\` (\`user_source\`),
  KEY \`IDX_fa27e5aaa1c60e53e69288212a\` (\`uid\`),
  KEY \`IDX_479064b8e236be3a036ea7f107\` (\`username\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_task_completion_log\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`task_code\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`task_type\` enum('REGISTER','INVITE_SUCCESS','GAME_ACTION','EXTERNAL_TASK') COLLATE utf8mb4_unicode_ci NOT NULL,
  \`partner_id\` bigint NOT NULL,
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`related_partner_id\` bigint DEFAULT NULL,
  \`related_uid\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`event_type\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`event_id\` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`business_params\` text COLLATE utf8mb4_unicode_ci,
  \`status\` enum('COMPLETED') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'COMPLETED',
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_4bad28edc4588c760ea0ce0375\` (\`task_code\`,\`partner_id\`,\`event_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_external_task_submission\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`submission_code\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`task_type\` enum('SOCIAL_SHARE','CONTENT_CREATION','COMMUNITY_ACTIVITY','FEEDBACK_SUBMIT','DOUYIN_SHORT_VIDEO','DOUYIN_LIVE_30MIN','DOUYIN_LIVE_50MIN','DOUYIN_LIVE_100MIN','MANYI_DRIVER_VERIFY','KUAIDI_COURIER_VERIFY') COLLATE utf8mb4_unicode_ci NOT NULL,
  \`partner_id\` bigint NOT NULL,
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`task_link\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`proof_images\` text COLLATE utf8mb4_unicode_ci,
  \`remark\` text COLLATE utf8mb4_unicode_ci,
  \`status\` enum('PENDING','APPROVED','REJECTED') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'PENDING',
  \`reviewer_id\` bigint DEFAULT NULL,
  \`review_time\` datetime DEFAULT NULL,
  \`review_remark\` text COLLATE utf8mb4_unicode_ci,
  \`points_awarded\` int DEFAULT NULL,
  \`task_log_id\` bigint DEFAULT NULL,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_e698524daf92e138390b31237d\` (\`submission_code\`),
  KEY \`IDX_f70804663a55a189861985a906\` (\`created_at\`),
  KEY \`IDX_f98a1366da5b9969ef00d076b8\` (\`task_type\`),
  KEY \`IDX_06d8a0c01eb528fbe5c41f8bfe\` (\`status\`),
  KEY \`IDX_74dfc01ee0f1acc97de00d5ed5\` (\`partner_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_external_task_submission`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_task_completion_log`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_partner_profile`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_partner_hierarchy`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_partner_admin_log`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_partner_channel`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_service_install`");
    }
}
