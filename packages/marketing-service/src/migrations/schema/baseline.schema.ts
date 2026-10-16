import type { PortableTableDefinition } from "@mosaic-base/database-config";

/** Frozen historical baseline, translated from the original DDL into TypeORM table metadata. */
export const BASELINE_SCHEMA: PortableTableDefinition[] = [
    {
        "name": "op_biz_service_install",
        "columns": [
            {"name":"key","type":"varchar","isNullable":false,"isGenerated":false,"length":"50","isPrimary":true},
            {"name":"install_version","type":"int","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"installed_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_activity",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"activity_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"name","type":"varchar","isNullable":false,"isGenerated":false,"length":"200","isPrimary":false},
            {"name":"start_time","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"end_time","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"rules","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"type","type":"enum","isNullable":false,"isGenerated":false,"enum":["recharge_rebate","daily_checkin","task_reward","other"],"isPrimary":false},
            {"name":"is_deleted","type":"tinyint","isNullable":false,"isGenerated":false,"default":"'0'","isPrimary":false},
            {"name":"deleted_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_baa1d8eeb30a5ce221651f5359","columnNames":["activity_code"],"isUnique":true},
            {"name":"IDX_a5b000a6a9620e92785e400c4c","columnNames":["is_deleted"],"isUnique":false},
            {"name":"IDX_daa4b8a92712b7f9c27ca63478","columnNames":["type"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_appointment",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"phone","type":"varchar","isNullable":false,"isGenerated":false,"length":"20","isPrimary":false},
            {"name":"uid","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"stage","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"channel","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"appointment_time","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"extra_field_1","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_reward_claim_record",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"uid","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"activity_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"role_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"server_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["claiming","claimed","failed"],"default":"'claiming'","isPrimary":false},
            {"name":"claim_start_time","type":"datetime","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"claim_success_time","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"claim_fail_time","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"fail_reason","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"rewards","type":"text","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_0996e17beb933b8ba78fe45417","columnNames":["uid","activity_code"],"isUnique":false},
            {"name":"IDX_3513d35691741db8b63656d8d0","columnNames":["activity_code"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
];
