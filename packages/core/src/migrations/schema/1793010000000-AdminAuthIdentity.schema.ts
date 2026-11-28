import { DefaultNamingStrategy } from "typeorm";
import type { PortableTableDefinition } from "@mosaic-base/database-config";

/**
 * Frozen target table for admin SSO identity links.
 * 索引/FK 名称用 DefaultNamingStrategy 生成,与 Entity 元数据一致(MySQL schema:log 无 diff)。
 */
const naming = new DefaultNamingStrategy();
const TABLE = "op_admin_auth_identity";

export const TABLES: PortableTableDefinition[] = [
    {
        name: TABLE,
        columns: [
            { name: "admin_identity_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "user_id", type: "bigint" },
            { name: "connection_id", type: "bigint" },
            { name: "issuer", type: "varchar", length: "191" },
            { name: "subject", type: "varchar", length: "191" },
            { name: "status", type: "enum", enum: ["pending", "linked", "revoked"], default: "'pending'" },
            { name: "verified_at", type: "datetime", isNullable: true },
            { name: "last_authenticated_at", type: "datetime", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(TABLE, ["connection_id", "issuer", "subject"]), columnNames: ["connection_id", "issuer", "subject"], isUnique: true },
            { name: naming.indexName(TABLE, ["user_id"]), columnNames: ["user_id"] },
        ],
        foreignKeys: [
            { name: naming.foreignKeyName(TABLE, ["user_id"], "op_sys_user", ["id"]), columnNames: ["user_id"], referencedTableName: "op_sys_user", referencedColumnNames: ["id"], onDelete: "RESTRICT" },
            { name: naming.foreignKeyName(TABLE, ["connection_id"], "op_auth_connection", ["connection_id"]), columnNames: ["connection_id"], referencedTableName: "op_auth_connection", referencedColumnNames: ["connection_id"], onDelete: "RESTRICT" },
        ],
    },
];
