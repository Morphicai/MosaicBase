import type { PortableTableDefinition } from "@mosaic-base/database-config";

/** Frozen table definition for this migration version. */
export const TABLES: PortableTableDefinition[] = [
    {
        "name": "op_auth_provider_integration",
        "columns": [
            {"name":"integration_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"integration_key","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"provider_kind","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"mode","type":"enum","isNullable":false,"isGenerated":false,"enum":["manual","managed"],"default":"'manual'","isPrimary":false},
            {"name":"owner_scope","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","default":"'system'","isPrimary":false},
            {"name":"provisioning_credential_ref","type":"varchar","isNullable":true,"isGenerated":false,"length":"191","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["active","degraded","disabled"],"default":"'active'","isPrimary":false},
            {"name":"last_discovered_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"last_verified_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"sync_status","type":"varchar","isNullable":true,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"config_fingerprint","type":"varchar","isNullable":true,"isGenerated":false,"length":"128","isPrimary":false},
            {"name":"discovery_snapshot","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"failure_summary","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_auth_provider_integration_key","columnNames":["integration_key"],"isUnique":true},
            {"name":"IDX_auth_provider_integration_kind","columnNames":["provider_kind"],"isUnique":false},
            {"name":"IDX_auth_provider_integration_status","columnNames":["status"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_auth_onboarding_run",
        "columns": [
            {"name":"onboarding_run_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"run_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"provider_kind","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"mode","type":"enum","isNullable":false,"isGenerated":false,"enum":["manual","managed"],"isPrimary":false},
            {"name":"integration_key","type":"varchar","isNullable":true,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"actor_id","type":"varchar","isNullable":true,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["draft","collecting","planned","awaiting-confirmation","applying","verifying","completed","failed","cancelled"],"default":"'draft'","isPrimary":false},
            {"name":"expires_at","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"plan_version","type":"int","isNullable":false,"isGenerated":false,"default":"0","isPrimary":false},
            {"name":"idempotency_key","type":"varchar","isNullable":true,"isGenerated":false,"length":"128","isPrimary":false},
            {"name":"failure_summary","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_auth_onboarding_run_id","columnNames":["run_id"],"isUnique":true},
            {"name":"IDX_auth_onboarding_run_status","columnNames":["status"],"isUnique":false},
            {"name":"IDX_auth_onboarding_run_expiry","columnNames":["expires_at"],"isUnique":false},
            {"name":"IDX_auth_onboarding_run_idempotency","columnNames":["idempotency_key"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_auth_onboarding_plan",
        "columns": [
            {"name":"plan_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"run_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"version","type":"int","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"actions","type":"text","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"public_preview","type":"text","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"permission_summary","type":"text","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"config_fingerprint","type":"varchar","isNullable":false,"isGenerated":false,"length":"128","isPrimary":false},
            {"name":"expires_at","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"confirmed_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"confirmed_by","type":"varchar","isNullable":true,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"applied_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_auth_onboarding_plan_version","columnNames":["run_id","version"],"isUnique":true},
            {"name":"IDX_auth_onboarding_plan_run","columnNames":["run_id"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
];
