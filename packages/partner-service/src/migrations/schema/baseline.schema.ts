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
        "name": "op_biz_partner_channel",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"channel_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"name","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"short_url","type":"varchar","isNullable":true,"isGenerated":false,"length":"255","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["active","disabled"],"default":"'active'","isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_5d65a24e5e7f49f980d322627b","columnNames":["partner_id","channel_code"],"isUnique":true},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_partner_admin_log",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"operation_type","type":"varchar","isNullable":false,"isGenerated":false,"length":"50","isPrimary":false},
            {"name":"admin_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"reason","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"before_data","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"after_data","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_a303c7bafddbf48fb2a7024fe1","columnNames":["admin_id"],"isUnique":false},
            {"name":"IDX_3e642aa1d7136a35fa9d4b1854","columnNames":["partner_id"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_partner_hierarchy",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"parent_partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"child_partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"level","type":"tinyint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"source_channel_id","type":"bigint","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"bind_time","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"is_active","type":"tinyint","isNullable":false,"isGenerated":false,"default":"'1'","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_be812696eb2fd7f0632324d0c3","columnNames":["child_partner_id","level","is_active"],"isUnique":false},
            {"name":"IDX_f01a4780347d87d64c77fc1462","columnNames":["parent_partner_id","level"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_partner_profile",
        "columns": [
            {"name":"partner_id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"user_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"255","isPrimary":false},
            {"name":"user_source","type":"varchar","isNullable":false,"isGenerated":false,"length":"50","default":"'internal'","isPrimary":false},
            {"name":"uid","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"username","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"partner_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["active","frozen","deleted"],"default":"'active'","isPrimary":false},
            {"name":"current_star","type":"varchar","isNullable":false,"isGenerated":false,"length":"16","default":"'NEW'","isPrimary":false},
            {"name":"total_mira","type":"bigint","isNullable":false,"isGenerated":false,"default":"'0'","isPrimary":false},
            {"name":"join_time","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"last_update_time","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"remark","type":"varchar","isNullable":true,"isGenerated":false,"length":"255","isPrimary":false},
            {"name":"extra_data","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"team_name","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_e50c3e6c10aefe82bf340c44fa","columnNames":["partner_code"],"isUnique":true},
            {"name":"IDX_9aa3a7508b512ab7c983a35e2c","columnNames":["user_id"],"isUnique":false},
            {"name":"IDX_b81a14518ea691b72b3b641581","columnNames":["user_source"],"isUnique":false},
            {"name":"IDX_fa27e5aaa1c60e53e69288212a","columnNames":["uid"],"isUnique":false},
            {"name":"IDX_479064b8e236be3a036ea7f107","columnNames":["username"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_task_completion_log",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"task_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"task_type","type":"enum","isNullable":false,"isGenerated":false,"enum":["REGISTER","INVITE_SUCCESS","GAME_ACTION","EXTERNAL_TASK"],"isPrimary":false},
            {"name":"partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"uid","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"related_partner_id","type":"bigint","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"related_uid","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"event_type","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"event_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"128","isPrimary":false},
            {"name":"business_params","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["COMPLETED"],"default":"'COMPLETED'","isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_4bad28edc4588c760ea0ce0375","columnNames":["task_code","partner_id","event_id"],"isUnique":true},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_external_task_submission",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"submission_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"task_type","type":"enum","isNullable":false,"isGenerated":false,"enum":["SOCIAL_SHARE","CONTENT_CREATION","COMMUNITY_ACTIVITY","FEEDBACK_SUBMIT","DOUYIN_SHORT_VIDEO","DOUYIN_LIVE_30MIN","DOUYIN_LIVE_50MIN","DOUYIN_LIVE_100MIN","MANYI_DRIVER_VERIFY","KUAIDI_COURIER_VERIFY"],"isPrimary":false},
            {"name":"partner_id","type":"bigint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"uid","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"task_link","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"proof_images","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"remark","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["PENDING","APPROVED","REJECTED"],"default":"'PENDING'","isPrimary":false},
            {"name":"reviewer_id","type":"bigint","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"review_time","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"review_remark","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"points_awarded","type":"int","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"task_log_id","type":"bigint","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"created_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"updated_at","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_e698524daf92e138390b31237d","columnNames":["submission_code"],"isUnique":true},
            {"name":"IDX_f70804663a55a189861985a906","columnNames":["created_at"],"isUnique":false},
            {"name":"IDX_f98a1366da5b9969ef00d076b8","columnNames":["task_type"],"isUnique":false},
            {"name":"IDX_06d8a0c01eb528fbe5c41f8bfe","columnNames":["status"],"isUnique":false},
            {"name":"IDX_74dfc01ee0f1acc97de00d5ed5","columnNames":["partner_id"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
];
