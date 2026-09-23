import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Baseline migration —— marketing-service 首条迁移（database-migration-mechanism 变更）。
 *
 * 背景见 openspec/changes/database-migration-mechanism/design.md Decision 6/
 * tasks.md 第4组：手写 baseline，理由与 order-service 一致（见该服务 baseline
 * 文件头注释），不重复展开。
 *
 * 覆盖 4 张表：
 * - `op_biz_activity`/`op_biz_appointment`/`op_biz_reward_claim_record` 此前
 *   已存在于共享 MySQL 开发库（optimus）里（历史遗留，从旧的手写 SQL 建表），
 *   列结构已核对与当前 entity 完全一致。
 * - `op_biz_service_install` 此前完全不存在——真实缺口，entity 定义已就位
 *   但从未被建出来过（该服务的 `app.module.ts` 一直硬编码
 *   `synchronize: false`）。
 *
 * 实施过程中发现并修复了一个真实 entity 缺陷：`ActivityEntity` 同时用
 * `@Column({ unique: true })` 和类级 `@Index([...], { unique: true })`
 * 声明了同一个 `activity_code` 字段的唯一约束，TypeORM 0.2.x 对二者的
 * 合并逻辑不会去重，导致对着真实 MySQL 跑 `synchronize()` 时报
 * `Duplicate key name` 而失败——这个问题此前从未暴露，因为这张表一直是
 * 从手写 SQL 建的，从未真正让 TypeORM 同步过。已移除重复的类级
 * `@Index(["activityCode"], { unique: true })`，`@Column` 上的
 * `unique: true` 已经足够。
 *
 * 数据来源：用 TypeORM `Connection.synchronize()` API 对全新空库跑一次
 * 真实同步，mysqldump 导出结果。4 张表之间没有外键约束，`up()`/`down()`
 * 不需要处理依赖顺序。
 */
export class Baseline1733000000002 implements MigrationInterface {
    name = "Baseline1733000000002";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // 内置 L2 服务共用安装状态表；四服务按同一 MySQL 库依次跑 baseline 时，
        // 先执行的服务负责建表，后续服务必须安全复用它。
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS \`op_biz_service_install\` (
  \`key\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`install_version\` int NOT NULL,
  \`installed_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_activity\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`activity_code\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '活动唯一代码，用于识别唯一活动',
  \`name\` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '活动名称',
  \`start_time\` datetime NOT NULL COMMENT '活动开始时间',
  \`end_time\` datetime NOT NULL COMMENT '活动结束时间',
  \`rules\` text COLLATE utf8mb4_unicode_ci COMMENT '活动规则（暂时不用，预留字段）',
  \`type\` enum('recharge_rebate','daily_checkin','task_reward','other') COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '活动类型，用于识别走哪一类的活动',
  \`is_deleted\` tinyint NOT NULL DEFAULT '0' COMMENT '是否已删除（软删除标记）',
  \`deleted_at\` datetime DEFAULT NULL COMMENT '删除时间',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_baa1d8eeb30a5ce221651f5359\` (\`activity_code\`),
  KEY \`IDX_a5b000a6a9620e92785e400c4c\` (\`is_deleted\`),
  KEY \`IDX_daa4b8a92712b7f9c27ca63478\` (\`type\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_appointment\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`phone\` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '手机号',
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '用户UID',
  \`stage\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '阶段',
  \`channel\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '渠道',
  \`appointment_time\` datetime NOT NULL COMMENT '预约时间',
  \`extra_field_1\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '额外字段1',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_reward_claim_record\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '用户ID',
  \`activity_code\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '活动代码，关联到活动中心',
  \`role_id\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '角色ID',
  \`server_id\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '服务器ID',
  \`status\` enum('claiming','claimed','failed') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'claiming' COMMENT '领取状态：CLAIMING(领取中)、CLAIMED(已发放)、FAILED(领取失败)',
  \`claim_start_time\` datetime NOT NULL COMMENT '开始领取时间',
  \`claim_success_time\` datetime DEFAULT NULL COMMENT '成功时间',
  \`claim_fail_time\` datetime DEFAULT NULL COMMENT '失败时间',
  \`fail_reason\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '失败原因',
  \`rewards\` text COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '奖励信息数组，格式：[{ id: string, name: string, quantity: number }]',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  KEY \`IDX_0996e17beb933b8ba78fe45417\` (\`uid\`,\`activity_code\`),
  KEY \`IDX_3513d35691741db8b63656d8d0\` (\`activity_code\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_reward_claim_record`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_appointment`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_activity`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_service_install`");
    }
}
