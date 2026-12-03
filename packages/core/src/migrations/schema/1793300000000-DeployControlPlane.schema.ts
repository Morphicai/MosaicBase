import { DefaultNamingStrategy } from "typeorm";
import type { PortableTableDefinition } from "@mosaic-base/database-config";

/**
 * Frozen target tables for the deployment control plane (deployment-control-plane change).
 * 索引名用 DefaultNamingStrategy 生成,与 Entity 元数据一致(MySQL schema:log 无 diff)。
 * 无外键:code_source_id/target_id/app_id 为软引用(应用层校验与级联),
 * 部署记录可独立删除回滚;凭据只存密钥管理引用,不落本表。
 */
const naming = new DefaultNamingStrategy();
const CODE_SOURCE = "op_deploy_code_source";
const TARGET = "op_deploy_target";
const APP = "op_deployable_app";
const DEPLOYMENT = "op_deployment";
const INTEGRATION = "op_deploy_integration";

export const TABLES: PortableTableDefinition[] = [
    {
        name: CODE_SOURCE,
        columns: [
            { name: "code_source_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "name", type: "varchar", length: "64" },
            { name: "kind", type: "varchar", length: "32" },
            { name: "config_json", type: "text" },
            { name: "credential_ref", type: "varchar", length: "128", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(CODE_SOURCE, ["name"]), columnNames: ["name"], isUnique: true },
        ],
        foreignKeys: [],
    },
    {
        name: TARGET,
        columns: [
            { name: "target_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "name", type: "varchar", length: "64" },
            { name: "driver_key", type: "varchar", length: "64" },
            { name: "base_url", type: "varchar", length: "255" },
            { name: "credential_ref", type: "varchar", length: "128" },
            { name: "capabilities_json", type: "text", isNullable: true },
            { name: "driver_config_json", type: "text", isNullable: true },
            { name: "state", type: "varchar", length: "16", default: "'active'" },
            { name: "cloud_labeled", type: "boolean", default: false },
            { name: "last_probe_at", type: "datetime", isNullable: true },
            { name: "last_probe_ok", type: "boolean", default: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(TARGET, ["name"]), columnNames: ["name"], isUnique: true },
        ],
        foreignKeys: [],
    },
    {
        name: APP,
        columns: [
            { name: "app_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "name", type: "varchar", length: "64" },
            { name: "code_source_id", type: "bigint" },
            { name: "repo_ref", type: "varchar", length: "255" },
            { name: "manifest_json", type: "text" },
            { name: "manifest_digest", type: "varchar", length: "64" },
            { name: "service_scope", type: "varchar", length: "128", isNullable: true },
            { name: "deploy_key_ref", type: "varchar", length: "128", isNullable: true },
            { name: "deploy_key_public", type: "text", isNullable: true },
            { name: "env_overrides_json", type: "text", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(APP, ["name"]), columnNames: ["name"], isUnique: true },
        ],
        foreignKeys: [],
    },
    {
        name: DEPLOYMENT,
        columns: [
            { name: "deployment_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "app_id", type: "bigint" },
            { name: "target_id", type: "bigint" },
            { name: "env_name", type: "varchar", length: "64" },
            { name: "supplier_app_id", type: "varchar", length: "255", isNullable: true },
            { name: "supplier_deployment_ref", type: "varchar", length: "255", isNullable: true },
            { name: "resolved_url", type: "varchar", length: "255", isNullable: true },
            { name: "state", type: "varchar", length: "16", default: "'unknown'" },
            { name: "state_raw", type: "varchar", length: "64", isNullable: true },
            { name: "checked_at", type: "datetime", isNullable: true },
            { name: "is_stale", type: "boolean", default: false },
            { name: "is_deploying", type: "boolean", default: false },
            { name: "failure_summary_json", type: "text", isNullable: true },
            { name: "started_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(DEPLOYMENT, ["app_id", "target_id", "env_name"]), columnNames: ["app_id", "target_id", "env_name"], isUnique: true },
            { name: naming.indexName(DEPLOYMENT, ["app_id"]), columnNames: ["app_id"] },
        ],
        foreignKeys: [],
    },
    {
        name: INTEGRATION,
        columns: [
            { name: "integration_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "app_id", type: "bigint" },
            { name: "env_name", type: "varchar", length: "64" },
            { name: "state", type: "varchar", length: "16", default: "'pending'" },
            // MySQL 8.0 requires TEXT defaults to be written as expressions,
            // even for literal values. Parentheses also work on PostgreSQL and SQLite.
            { name: "grants_approved", type: "text", default: "('[]')" },
            { name: "domains_approved", type: "text", default: "('{}')" },
            { name: "deployed_digest", type: "varchar", length: "64", isNullable: true },
            { name: "deployed_manifest_json", type: "text", isNullable: true },
            { name: "pending_reason_json", type: "text", isNullable: true },
            { name: "approved_by", type: "varchar", length: "64", isNullable: true },
            { name: "approved_at", type: "datetime", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(INTEGRATION, ["app_id", "env_name"]), columnNames: ["app_id", "env_name"], isUnique: true },
        ],
        foreignKeys: [],
    },
];
