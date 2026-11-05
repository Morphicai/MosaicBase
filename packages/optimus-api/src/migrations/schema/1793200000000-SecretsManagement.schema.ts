import { DefaultNamingStrategy } from "typeorm";
import type { PortableTableDefinition } from "@mosaic-base/database-config";

/**
 * Frozen target tables for unified secrets management (secrets-management change).
 * 索引名用 DefaultNamingStrategy 生成,与 Entity 元数据一致(MySQL schema:log 无 diff)。
 * 无外键:group_id/secret_id 为软引用(应用层校验与级联),密钥表可独立删除回滚。
 */
const naming = new DefaultNamingStrategy();
const GROUP = "op_secret_group";
const SECRET = "op_secret";
const VALUE = "op_secret_value";

export const TABLES: PortableTableDefinition[] = [
    {
        name: GROUP,
        columns: [
            { name: "group_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "name", type: "varchar", length: "64" },
            { name: "description", type: "varchar", length: "512", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(GROUP, ["name"]), columnNames: ["name"], isUnique: true },
        ],
        foreignKeys: [],
    },
    {
        name: SECRET,
        columns: [
            { name: "secret_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "group_id", type: "bigint" },
            { name: "key_name", type: "varchar", length: "64" },
            { name: "note", type: "varchar", length: "512", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(SECRET, ["group_id", "key_name"]), columnNames: ["group_id", "key_name"], isUnique: true },
            { name: naming.indexName(SECRET, ["group_id"]), columnNames: ["group_id"] },
        ],
        foreignKeys: [],
    },
    {
        name: VALUE,
        columns: [
            { name: "value_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "secret_id", type: "bigint" },
            { name: "env", type: "varchar", length: "64" },
            { name: "version", type: "int" },
            { name: "encrypted_payload", type: "text" },
            { name: "iv", type: "varchar", length: "32" },
            { name: "auth_tag", type: "varchar", length: "32" },
            { name: "key_version", type: "int", default: "1" },
            { name: "is_active", type: "boolean", default: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(VALUE, ["secret_id", "env", "version"]), columnNames: ["secret_id", "env", "version"], isUnique: true },
            { name: naming.indexName(VALUE, ["secret_id"]), columnNames: ["secret_id"] },
            { name: naming.indexName(VALUE, ["is_active"]), columnNames: ["is_active"] },
        ],
        foreignKeys: [],
    },
];
