import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Auth core 的结构性地基。
 *
 * 保留旧 op_biz_client_user 与外部账号表：本 migration 只新增新的、带
 * Realm/Connection/Identity Domain 边界的表。旧数据映射和 legacy seed 属于
 * 后续任务 2.3，不能在没有明确默认 Realm 的时候猜测归属。
 */
export class AuthCoreControlPlane1733300000000 implements MigrationInterface {
    name = "AuthCoreControlPlane1733300000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`op_auth_identity_domain\` (
  \`identity_domain_id\` bigint NOT NULL AUTO_INCREMENT,
  \`domain_key\` varchar(64) NOT NULL,
  \`name\` varchar(100) NOT NULL,
  \`owner_scope\` varchar(100) NOT NULL DEFAULT 'system',
  \`enabled\` tinyint NOT NULL DEFAULT 1,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`identity_domain_id\`),
  UNIQUE KEY \`IDX_5f399974fd0d9b7d409f2e9669\` (\`domain_key\`),
  KEY \`IDX_2c6d130f1d49f9f15dde24644f\` (\`enabled\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='C端身份目录边界'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_connection\` (
  \`connection_id\` bigint NOT NULL AUTO_INCREMENT,
  \`connection_key\` varchar(64) NOT NULL,
  \`driver_key\` varchar(64) NOT NULL,
  \`owner_scope\` varchar(100) NOT NULL DEFAULT 'system',
  \`credential_ref\` varchar(191) DEFAULT NULL,
  \`credential_version\` int NOT NULL DEFAULT 1,
  \`public_config\` text COLLATE utf8mb4_unicode_ci,
  \`enabled\` tinyint NOT NULL DEFAULT 1,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`connection_id\`),
  UNIQUE KEY \`IDX_5019e522d94acdaee9403f6465\` (\`connection_key\`),
  KEY \`IDX_46c80fab7bc1a843a3a44d15a1\` (\`driver_key\`),
  KEY \`IDX_8809d4d8138fd58095413a0453\` (\`enabled\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='真实身份源账号配置'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_realm\` (
  \`realm_id\` bigint NOT NULL AUTO_INCREMENT,
  \`identity_domain_id\` bigint NOT NULL,
  \`realm_key\` varchar(64) NOT NULL,
  \`name\` varchar(100) NOT NULL,
  \`public_config\` text COLLATE utf8mb4_unicode_ci,
  \`session_policy\` text COLLATE utf8mb4_unicode_ci,
  \`enabled\` tinyint NOT NULL DEFAULT 1,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`realm_id\`),
  UNIQUE KEY \`IDX_f19525fca75fb2a56c14f18ccc\` (\`realm_key\`),
  KEY \`IDX_a8b20ae1b81b992f1a8f05001f\` (\`identity_domain_id\`),
  KEY \`IDX_784e7708182b81bee513f79033\` (\`enabled\`),
  CONSTRAINT \`FK_a8b20ae1b81b992f1a8f05001f3\` FOREIGN KEY (\`identity_domain_id\`) REFERENCES \`op_auth_identity_domain\` (\`identity_domain_id\`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='C端入口认证策略'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_realm_connection\` (
  \`realm_connection_id\` bigint NOT NULL AUTO_INCREMENT,
  \`realm_id\` bigint NOT NULL,
  \`connection_id\` bigint NOT NULL,
  \`enabled\` tinyint NOT NULL DEFAULT 1,
  \`is_default\` tinyint NOT NULL DEFAULT 0,
  \`display_order\` int NOT NULL DEFAULT 0,
  \`binding_config\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`realm_connection_id\`),
  UNIQUE KEY \`IDX_59800b1160a2b081f22a21e537\` (\`realm_id\`,\`connection_id\`),
  KEY \`IDX_5358fa30f90e2161d20a2a4a4b\` (\`realm_id\`),
  KEY \`IDX_436342b73cbc56bff3d27437d7\` (\`connection_id\`),
  CONSTRAINT \`FK_5358fa30f90e2161d20a2a4a4bd\` FOREIGN KEY (\`realm_id\`) REFERENCES \`op_auth_realm\` (\`realm_id\`) ON DELETE CASCADE,
  CONSTRAINT \`FK_436342b73cbc56bff3d27437d75\` FOREIGN KEY (\`connection_id\`) REFERENCES \`op_auth_connection\` (\`connection_id\`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Realm允许的身份源'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_external_identity\` (
  \`external_identity_id\` bigint NOT NULL AUTO_INCREMENT,
  \`identity_domain_id\` bigint NOT NULL,
  \`connection_id\` bigint NOT NULL,
  \`user_id\` bigint NOT NULL,
  \`issuer\` varchar(191) NOT NULL,
  \`subject\` varchar(191) NOT NULL,
  \`verified_at\` datetime NOT NULL,
  \`last_authenticated_at\` datetime DEFAULT NULL,
  \`profile_snapshot\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`external_identity_id\`),
  UNIQUE KEY \`IDX_c0b7de503317cf43c113a587d1\` (\`identity_domain_id\`,\`connection_id\`,\`issuer\`,\`subject\`),
  KEY \`IDX_1f708abaee05ee74aa0bc52212\` (\`identity_domain_id\`),
  KEY \`IDX_dd2e4565a9e8f132c8d34fe259\` (\`connection_id\`),
  KEY \`IDX_60d474294bf9cbc5a9005ed722\` (\`user_id\`),
  CONSTRAINT \`FK_1f708abaee05ee74aa0bc522127\` FOREIGN KEY (\`identity_domain_id\`) REFERENCES \`op_auth_identity_domain\` (\`identity_domain_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_dd2e4565a9e8f132c8d34fe2595\` FOREIGN KEY (\`connection_id\`) REFERENCES \`op_auth_connection\` (\`connection_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_60d474294bf9cbc5a9005ed7224\` FOREIGN KEY (\`user_id\`) REFERENCES \`op_biz_client_user\` (\`user_id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='已验证外部身份映射'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_session\` (
  \`session_id\` bigint NOT NULL AUTO_INCREMENT,
  \`sid\` varchar(64) NOT NULL,
  \`identity_domain_id\` bigint NOT NULL,
  \`realm_id\` bigint NOT NULL,
  \`connection_id\` bigint NOT NULL,
  \`user_id\` bigint NOT NULL,
  \`auth_method\` varchar(64) NOT NULL,
  \`authenticated_at\` datetime NOT NULL,
  \`expires_at\` datetime NOT NULL,
  \`revoked_at\` datetime DEFAULT NULL,
  \`status\` enum('active','revoked','expired') NOT NULL DEFAULT 'active',
  \`metadata\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`session_id\`),
  UNIQUE KEY \`IDX_43b900976d34e540eb7ab2c291\` (\`sid\`),
  KEY \`IDX_5108d1a4249f1f9a7ff894d900\` (\`identity_domain_id\`),
  KEY \`IDX_882a0e9b6300a409e791ece19b\` (\`realm_id\`),
  KEY \`IDX_b9e697317b44a1ffc33ef19d3e\` (\`connection_id\`),
  KEY \`IDX_f5506f16978ef3d5cf82cbd99c\` (\`user_id\`),
  KEY \`IDX_ef79834a65a168b0e634dd1f4d\` (\`expires_at\`),
  KEY \`IDX_bb51a49e0145e742ff4852ba39\` (\`status\`),
  CONSTRAINT \`FK_5108d1a4249f1f9a7ff894d9005\` FOREIGN KEY (\`identity_domain_id\`) REFERENCES \`op_auth_identity_domain\` (\`identity_domain_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_882a0e9b6300a409e791ece19bd\` FOREIGN KEY (\`realm_id\`) REFERENCES \`op_auth_realm\` (\`realm_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_b9e697317b44a1ffc33ef19d3ee\` FOREIGN KEY (\`connection_id\`) REFERENCES \`op_auth_connection\` (\`connection_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_f5506f16978ef3d5cf82cbd99c9\` FOREIGN KEY (\`user_id\`) REFERENCES \`op_biz_client_user\` (\`user_id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='平台C端会话撤销记录'`);

        await queryRunner.query(`CREATE TABLE \`op_auth_transaction\` (
  \`auth_transaction_id\` bigint NOT NULL AUTO_INCREMENT,
  \`transaction_id\` varchar(64) NOT NULL,
  \`realm_id\` bigint NOT NULL,
  \`connection_id\` bigint NOT NULL,
  \`flow_type\` varchar(64) NOT NULL,
  \`expires_at\` datetime NOT NULL,
  \`consumed_at\` datetime DEFAULT NULL,
  \`status\` enum('pending','consumed','expired','failed') NOT NULL DEFAULT 'pending',
  \`metadata\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`auth_transaction_id\`),
  UNIQUE KEY \`IDX_1e19af7cd484d4d30e69c8a512\` (\`transaction_id\`),
  KEY \`IDX_9c391162ff6817aae3660228f8\` (\`realm_id\`),
  KEY \`IDX_4b066681e746d25eac2523b211\` (\`connection_id\`),
  KEY \`IDX_edd5470781b4dbf6d13c94570b\` (\`expires_at\`),
  KEY \`IDX_d9443bcd6be4dd9f3a79ec5c55\` (\`status\`),
  CONSTRAINT \`FK_9c391162ff6817aae3660228f84\` FOREIGN KEY (\`realm_id\`) REFERENCES \`op_auth_realm\` (\`realm_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_4b066681e746d25eac2523b211f\` FOREIGN KEY (\`connection_id\`) REFERENCES \`op_auth_connection\` (\`connection_id\`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='短期认证事务审计锚点'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_transaction`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_session`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_external_identity`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_realm_connection`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_realm`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_connection`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_identity_domain`");
    }
}
