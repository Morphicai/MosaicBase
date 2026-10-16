import type { PortableTableDefinition } from "@mosaic-base/database-config";

export const TABLES: PortableTableDefinition[] = [{
    name: "op_auth_identifier_audit",
    columns: [
        { name: "identifier_audit_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
        { name: "identity_domain_id", type: "bigint" },
        { name: "identifier_kind", type: "varchar", length: "16" },
        { name: "lookup_digest", type: "varchar", length: "64" },
        { name: "actor_user_id", type: "bigint" },
        { name: "owner_user_id", type: "bigint", isNullable: true },
        { name: "action", type: "varchar", length: "32" },
        { name: "reason", type: "varchar", length: "64" },
        { name: "related_audit_id", type: "bigint", isNullable: true },
        { name: "admin_actor_id", type: "varchar", length: "64", isNullable: true },
        { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
    ],
    indices: [
        { name: "IDX_auth_identifier_audit_subject", columnNames: ["identity_domain_id", "identifier_kind", "lookup_digest"] },
        { name: "IDX_auth_identifier_audit_actor", columnNames: ["actor_user_id"] },
        { name: "IDX_auth_identifier_audit_review_once", columnNames: ["related_audit_id"], isUnique: true },
    ],
    foreignKeys: [
        { name: "FK_auth_identifier_audit_domain", columnNames: ["identity_domain_id"], referencedTableName: "op_auth_identity_domain", referencedColumnNames: ["identity_domain_id"], onDelete: "RESTRICT" },
        { name: "FK_auth_identifier_audit_actor", columnNames: ["actor_user_id"], referencedTableName: "op_biz_client_user", referencedColumnNames: ["user_id"], onDelete: "RESTRICT" },
    ],
}];
