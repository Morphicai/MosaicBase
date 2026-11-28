import type { PortableTableDefinition } from "@mosaic-base/database-config";

/**
 * Frozen target table for identity-consuming applications (D1/D9).
 * 应用是一等公民数据行：key/name/能力引用，无封闭类型枚举。
 */
const TABLE = "op_auth_application";

export const TABLES: PortableTableDefinition[] = [
    {
        name: TABLE,
        columns: [
            { name: "application_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "application_key", type: "varchar", length: "64" },
            { name: "name", type: "varchar", length: "100" },
            { name: "session_issuer_ref", type: "varchar", length: "64" },
            { name: "completion_policy_ref", type: "varchar", length: "64" },
            { name: "enabled", type: "boolean", default: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: "UQ_auth_application_key", columnNames: ["application_key"], isUnique: true },
        ],
    },
];
