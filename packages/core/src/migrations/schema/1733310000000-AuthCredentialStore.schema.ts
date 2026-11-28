import type { PortableTableDefinition } from "@mosaic-base/database-config";

/** Frozen table definition for this migration version. */
export const TABLES: PortableTableDefinition[] = [
    {
        "name": "op_auth_credential",
        "columns": [
            {"name":"credential_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"credential_ref","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"version","type":"int","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"encrypted_payload","type":"text","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"iv","type":"varchar","isNullable":false,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"auth_tag","type":"varchar","isNullable":false,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"key_version","type":"int","isNullable":false,"isGenerated":false,"default":"1","isPrimary":false},
            {"name":"is_active","type":"boolean","isNullable":false,"isGenerated":false,"default":"TRUE","isPrimary":false},
            {"name":"rotated_by","type":"varchar","isNullable":true,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"rotated_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_f75ebe55de7674f525712847f5","columnNames":["credential_ref","version"],"isUnique":true},
            {"name":"IDX_1e2605b23e00c69839a11aec39","columnNames":["credential_ref"],"isUnique":false},
            {"name":"IDX_a883c7984ab1572449a093ba2a","columnNames":["is_active"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
];
