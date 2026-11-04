import { DefaultNamingStrategy } from "typeorm";
import type { PortableTableDefinition } from "@mosaic-base/database-config";

/**
 * Frozen target table for admin invitations (invitation-based onboarding).
 * 索引名用 DefaultNamingStrategy 生成,与 Entity 元数据一致(MySQL schema:log 无 diff)。
 */
const naming = new DefaultNamingStrategy();
const TABLE = "op_auth_admin_invitation";

export const TABLES: PortableTableDefinition[] = [
    {
        name: TABLE,
        columns: [
            { name: "invitation_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "email_digest", type: "varchar", length: "64" },
            { name: "email_ciphertext", type: "text" },
            { name: "lookup_key_version", type: "int", default: "1" },
            { name: "target_user_id", type: "bigint", isNullable: true },
            { name: "new_account_profile", type: "text", isNullable: true },
            { name: "connection_id", type: "bigint", isNullable: true },
            { name: "token_hash", type: "varchar", length: "64" },
            { name: "status", type: "enum", enum: ["pending", "accepted", "revoked", "expired", "delivery_failed"], default: "'pending'" },
            { name: "expires_at", type: "datetime" },
            { name: "email_verified_at", type: "datetime", isNullable: true },
            { name: "accepted_at", type: "datetime", isNullable: true },
            { name: "created_by", type: "varchar", length: "64", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: naming.indexName(TABLE, ["token_hash"]), columnNames: ["token_hash"], isUnique: true },
            { name: naming.indexName(TABLE, ["email_digest"]), columnNames: ["email_digest"] },
            { name: naming.indexName(TABLE, ["target_user_id"]), columnNames: ["target_user_id"] },
        ],
        // 无外键:target_user_id/connection_id 为软引用(应用层校验),邀请表可独立删除回滚。
        foreignKeys: [],
    },
];
