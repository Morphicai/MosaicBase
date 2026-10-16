import type { PortableTableDefinition } from "@mosaic-base/database-config";

/** Frozen target tables for verified account ownership. */
export const TABLES: PortableTableDefinition[] = [
    {
        name: "op_auth_account_identifier",
        columns: [
            { name: "account_identifier_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "identity_domain_id", type: "bigint" },
            { name: "user_id", type: "bigint" },
            { name: "identifier_kind", type: "enum", enum: ["username", "email", "phone"] },
            { name: "lookup_digest", type: "varchar", length: "64" },
            { name: "lookup_key_version", type: "int" },
            { name: "encrypted_value", type: "text", isNullable: true },
            { name: "proof_source", type: "varchar", length: "100" },
            { name: "proof_method", type: "varchar", length: "64" },
            { name: "verified_at", type: "datetime" },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: "IDX_auth_account_identifier_owner", columnNames: ["identity_domain_id", "identifier_kind", "lookup_digest"], isUnique: true },
            { name: "IDX_auth_account_identifier_domain", columnNames: ["identity_domain_id"] },
            { name: "IDX_auth_account_identifier_user", columnNames: ["user_id"] },
        ],
        foreignKeys: [
            { name: "FK_auth_account_identifier_domain", columnNames: ["identity_domain_id"], referencedTableName: "op_auth_identity_domain", referencedColumnNames: ["identity_domain_id"], onDelete: "RESTRICT" },
            { name: "FK_auth_account_identifier_user", columnNames: ["user_id"], referencedTableName: "op_biz_client_user", referencedColumnNames: ["user_id"], onDelete: "CASCADE" },
        ],
    },
    {
        name: "op_auth_canonical_identity",
        columns: [
            { name: "canonical_identity_id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "identity_domain_id", type: "bigint" },
            { name: "user_id", type: "bigint" },
            { name: "canonical_issuer", type: "varchar", length: "191" },
            { name: "canonical_subject", type: "varchar", length: "191" },
            { name: "proof_source", type: "varchar", length: "100" },
            { name: "verified_at", type: "datetime" },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP(6)" },
        ],
        indices: [
            { name: "IDX_auth_canonical_identity_owner", columnNames: ["identity_domain_id", "canonical_issuer", "canonical_subject"], isUnique: true },
            { name: "IDX_auth_canonical_identity_domain", columnNames: ["identity_domain_id"] },
            { name: "IDX_auth_canonical_identity_user", columnNames: ["user_id"] },
        ],
        foreignKeys: [
            { name: "FK_auth_canonical_identity_domain", columnNames: ["identity_domain_id"], referencedTableName: "op_auth_identity_domain", referencedColumnNames: ["identity_domain_id"], onDelete: "RESTRICT" },
            { name: "FK_auth_canonical_identity_user", columnNames: ["user_id"], referencedTableName: "op_biz_client_user", referencedColumnNames: ["user_id"], onDelete: "CASCADE" },
        ],
    },
];
