import type { PortableTableDefinition } from "@mosaic-base/database-config";

/** Frozen table definition for this migration version. */
export const TABLES: PortableTableDefinition[] = [
    {
        "name": "op_auth_local_identifier",
        "columns": [
            {"name":"local_identifier_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"identity_domain_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"connection_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"user_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"identifier_kind","type":"enum","isNullable":false,"isGenerated":false,"enum":["username","email","phone"],"isPrimary":false},
            {"name":"lookup_digest","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"encrypted_value","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"lookup_key_version","type":"int","isNullable":false,"isGenerated":false,"default":"1","isPrimary":false},
            {"name":"verified_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"enabled","type":"boolean","isNullable":false,"isGenerated":false,"default":"TRUE","isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_auth_local_identifier_lookup","columnNames":["identity_domain_id","connection_id","identifier_kind","lookup_digest"],"isUnique":true},
            {"name":"IDX_auth_local_identifier_domain","columnNames":["identity_domain_id"],"isUnique":false},
            {"name":"IDX_auth_local_identifier_connection","columnNames":["connection_id"],"isUnique":false},
            {"name":"IDX_auth_local_identifier_user_enabled","columnNames":["user_id","enabled"],"isUnique":false},
        ],
        "foreignKeys": [
            {"name":"FK_auth_local_identifier_domain","columnNames":["identity_domain_id"],"referencedTableName":"op_auth_identity_domain","referencedColumnNames":["identity_domain_id"],"onDelete":"RESTRICT"},
            {"name":"FK_auth_local_identifier_connection","columnNames":["connection_id"],"referencedTableName":"op_auth_connection","referencedColumnNames":["connection_id"],"onDelete":"RESTRICT"},
            {"name":"FK_auth_local_identifier_user","columnNames":["user_id"],"referencedTableName":"op_biz_client_user","referencedColumnNames":["user_id"],"onDelete":"CASCADE"},
        ],
    },
    {
        "name": "op_auth_local_credential",
        "columns": [
            {"name":"local_credential_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"external_identity_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"password_hash","type":"varchar","isNullable":false,"isGenerated":false,"length":"255","isPrimary":false},
            {"name":"hash_version","type":"int","isNullable":false,"isGenerated":false,"default":"1","isPrimary":false},
            {"name":"password_changed_at","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"must_change","type":"boolean","isNullable":false,"isGenerated":false,"default":"FALSE","isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_auth_local_credential_identity","columnNames":["external_identity_id"],"isUnique":true},
        ],
        "foreignKeys": [
            {"name":"FK_auth_local_credential_identity","columnNames":["external_identity_id"],"referencedTableName":"op_auth_external_identity","referencedColumnNames":["external_identity_id"],"onDelete":"CASCADE"},
        ],
    },
];
