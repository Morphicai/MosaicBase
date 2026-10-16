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
        "name": "op_biz_order",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"order_no","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"uid","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"product_id","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"product_snapshot","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"amount","type":"decimal","isNullable":false,"isGenerated":false,"precision":10,"scale":2,"isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["pending","paid","confirmed"],"default":"'pending'","isPrimary":false},
            {"name":"cp_order_no","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"channel_order_no","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"pay_type","type":"varchar","isNullable":true,"isGenerated":false,"length":"50","isPrimary":false},
            {"name":"pay_time","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"confirm_time","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"role_name","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"server_name","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"extras_params","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_bcbba50b76f3df21e5a832e006","columnNames":["order_no"],"isUnique":true},
            {"name":"IDX_3b21153520a639b44555c56558","columnNames":["status"],"isUnique":false},
            {"name":"IDX_fa375a38f65ff1d28955148de5","columnNames":["uid"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_product",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"product_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"product_name","type":"varchar","isNullable":false,"isGenerated":false,"length":"200","isPrimary":false},
            {"name":"product_type","type":"varchar","isNullable":false,"isGenerated":false,"length":"32","default":"'service'","isPrimary":false},
            {"name":"price","type":"decimal","isNullable":false,"isGenerated":false,"precision":10,"scale":2,"isPrimary":false},
            {"name":"original_price","type":"decimal","isNullable":false,"isGenerated":false,"precision":10,"scale":2,"isPrimary":false},
            {"name":"currency","type":"varchar","isNullable":false,"isGenerated":false,"length":"3","default":"'CNY'","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["active","inactive"],"default":"'inactive'","isPrimary":false},
            {"name":"fulfillment_key","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"version","type":"int","isNullable":false,"isGenerated":false,"default":"'1'","isPrimary":false},
            {"name":"metadata","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"is_built_in","type":"tinyint","isNullable":false,"isGenerated":false,"default":"'0'","isPrimary":false},
            {"name":"description","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_007f5278490b0552c9314502d3","columnNames":["product_code"],"isUnique":true},
            {"name":"IDX_98f112211731062eca023f82d3","columnNames":["status"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_order_fulfillment",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"order_no","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"product_code","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"fulfillment_key","type":"varchar","isNullable":false,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"status","type":"enum","isNullable":false,"isGenerated":false,"enum":["pending","processing","succeeded","failed"],"default":"'pending'","isPrimary":false},
            {"name":"attempts","type":"int","isNullable":false,"isGenerated":false,"default":"'0'","isPrimary":false},
            {"name":"last_error","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"fulfilled_at","type":"datetime","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"payload","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
            {"name":"update_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_b27c9ceb06a71124a1b5a0ede9","columnNames":["order_no"],"isUnique":true},
            {"name":"IDX_c56d7d8c971b4023403d711658","columnNames":["status","update_date"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
    {
        "name": "op_biz_order_event",
        "columns": [
            {"name":"id","type":"bigint","isNullable":false,"isGenerated":true,"generationStrategy":"increment","isPrimary":true},
            {"name":"order_no","type":"varchar","isNullable":true,"isGenerated":false,"length":"100","isPrimary":false},
            {"name":"provider_code","type":"varchar","isNullable":true,"isGenerated":false,"length":"50","isPrimary":false},
            {"name":"event_type","type":"varchar","isNullable":false,"isGenerated":false,"length":"64","isPrimary":false},
            {"name":"status_before","type":"varchar","isNullable":true,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"status_after","type":"varchar","isNullable":true,"isGenerated":false,"length":"32","isPrimary":false},
            {"name":"success","type":"tinyint","isNullable":false,"isGenerated":false,"isPrimary":false},
            {"name":"reason","type":"varchar","isNullable":true,"isGenerated":false,"length":"500","isPrimary":false},
            {"name":"payload","type":"text","isNullable":true,"isGenerated":false,"isPrimary":false},
            {"name":"create_date","type":"datetime","isNullable":false,"isGenerated":false,"default":"CURRENT_TIMESTAMP(6)","isPrimary":false},
        ],
        "indices": [
            {"name":"IDX_a8dac1e11b7492543f839bf50c","columnNames":["event_type","create_date"],"isUnique":false},
            {"name":"IDX_992ee7977b7065b7733e45a64a","columnNames":["order_no","create_date"],"isUnique":false},
        ],
        "foreignKeys": [
        ],
    },
];
