import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Baseline migration —— order-service 首条迁移（database-migration-mechanism 变更）。
 *
 * 背景见 openspec/changes/database-migration-mechanism/design.md Decision 6/
 * tasks.md 第4组：手写 baseline，不用 `typeorm migration:generate`（对空库生成
 * 会产出等价空操作的 CREATE+DROP 对称 diff，TypeORM 已知长期缺陷）。
 *
 * 内容来源：这 5 张表（`op_biz_service_install`/`op_biz_order`/`op_biz_product`/
 * `op_biz_order_fulfillment`/`op_biz_order_event`）在共享 MySQL 开发库（optimus）
 * 里此前完全不存在——不是"落后于 entity"，是从未被建出来过（order-service 的
 * `app.module.ts` 一直硬编码 `synchronize: false`，没有走过 optimus-api 那种
 * "临时开 synchronize 补齐字段"的路径）。
 *
 * 数据来源改用更可靠的方式：直接用 TypeORM 的 `Connection.synchronize()` API
 * （不是 CLI 的 `migration:generate`）对着一个全新空库跑一次真实同步，拿到
 * TypeORM 自己生成的、类型正确映射的 DDL，再用 mysqldump 导出——这避开了
 * `migration:generate` 的已知 diff 缺陷，同时比手工翻译 entity 字段到 SQL
 * 更不容易出错。
 *
 * 5 张表之间没有外键约束，`up()`/`down()` 不需要处理依赖顺序或
 * `SET FOREIGN_KEY_CHECKS`。
 */
export class Baseline1733000000000 implements MigrationInterface {
    name = "Baseline1733000000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // 内置 L2 服务共用安装状态表；四服务按同一 MySQL 库依次跑 baseline 时，
        // 先执行的服务负责建表，后续服务必须安全复用它。
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS \`op_biz_service_install\` (
  \`key\` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`install_version\` int NOT NULL,
  \`installed_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_order\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`order_no\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '订单号',
  \`uid\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '用户ID',
  \`product_id\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT '商品代码',
  \`product_snapshot\` text COLLATE utf8mb4_unicode_ci COMMENT '下单时商品快照',
  \`amount\` decimal(10,2) NOT NULL COMMENT '订单金额',
  \`status\` enum('pending','paid','confirmed') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending' COMMENT '订单状态: pending-待支付, paid-已支付, confirmed-已确认收货',
  \`cp_order_no\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '游戏订单号',
  \`channel_order_no\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '支付渠道订单号',
  \`pay_type\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '支付供应商代码',
  \`pay_time\` datetime DEFAULT NULL COMMENT '支付时间',
  \`confirm_time\` datetime DEFAULT NULL COMMENT '确认收货时间',
  \`role_name\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '角色名',
  \`server_name\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL COMMENT '区服名',
  \`extras_params\` text COLLATE utf8mb4_unicode_ci COMMENT '扩展参数',
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) COMMENT '创建时间',
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT '更新时间',
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_bcbba50b76f3df21e5a832e006\` (\`order_no\`),
  KEY \`IDX_3b21153520a639b44555c56558\` (\`status\`),
  KEY \`IDX_fa375a38f65ff1d28955148de5\` (\`uid\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_product\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`product_code\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`product_name\` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`product_type\` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'service',
  \`price\` decimal(10,2) NOT NULL,
  \`original_price\` decimal(10,2) NOT NULL,
  \`currency\` varchar(3) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CNY',
  \`status\` enum('active','inactive') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'inactive',
  \`fulfillment_key\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`version\` int NOT NULL DEFAULT '1',
  \`metadata\` text COLLATE utf8mb4_unicode_ci,
  \`is_built_in\` tinyint(1) NOT NULL DEFAULT '0',
  \`description\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_007f5278490b0552c9314502d3\` (\`product_code\`),
  KEY \`IDX_98f112211731062eca023f82d3\` (\`status\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_order_fulfillment\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`order_no\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`product_code\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`fulfillment_key\` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`status\` enum('pending','processing','succeeded','failed') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  \`attempts\` int NOT NULL DEFAULT '0',
  \`last_error\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`fulfilled_at\` datetime DEFAULT NULL,
  \`payload\` text COLLATE utf8mb4_unicode_ci,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`update_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  UNIQUE KEY \`IDX_b27c9ceb06a71124a1b5a0ede9\` (\`order_no\`),
  KEY \`IDX_c56d7d8c971b4023403d711658\` (\`status\`,\`update_date\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        await queryRunner.query(`CREATE TABLE \`op_biz_order_event\` (
  \`id\` bigint NOT NULL AUTO_INCREMENT,
  \`order_no\` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`provider_code\` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`event_type\` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  \`status_before\` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`status_after\` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`success\` tinyint(1) NOT NULL,
  \`reason\` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  \`payload\` text COLLATE utf8mb4_unicode_ci,
  \`create_date\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`id\`),
  KEY \`IDX_a8dac1e11b7492543f839bf50c\` (\`event_type\`,\`create_date\`),
  KEY \`IDX_992ee7977b7065b7733e45a64a\` (\`order_no\`,\`create_date\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_order_event`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_order_fulfillment`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_product`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_order`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_biz_service_install`");
    }
}
