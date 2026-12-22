import { MigrationInterface, QueryRunner, Table, TableColumnOptions, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

function varchar(name: string, length: number, options: Partial<TableColumnOptions> = {}): TableColumnOptions {
    return { name, type: "varchar", length: String(length), ...options };
}

const primary = { isPrimary: true };
const nullable = { isNullable: true };

const businessTables: PortableTableDefinition[] = [
    {
        name: "op_biz_product",
        columns: [
            varchar("app_key", 50, primary), varchar("product_code", 80, primary), varchar("name", 160),
            { name: "version", type: "int" }, varchar("fulfillment_key", 60), varchar("status", 8),
            varchar("fulfillment_service_key", 80, nullable),
            varchar("purchase_type", 12), varchar("billing_interval", 8, nullable),
        ],
    },
    {
        name: "op_biz_provider_connection",
        columns: [
            varchar("connection_id", 80, primary), varchar("app_key", 50), varchar("provider_code", 50),
            varchar("mode", 8), varchar("account_label", 128), varchar("checkout_origin", 255, nullable), varchar("account_id", 96, nullable),
            { name: "sales_enabled", type: "boolean" },
        ],
        indices: [{ name: "ix_commerce_connection_app", columnNames: ["app_key"] }],
    },
    {
        name: "op_biz_channel_binding",
        columns: [
            varchar("binding_id", 36, primary), varchar("app_key", 50), varchar("product_code", 80), varchar("connection_id", 80),
            { name: "version", type: "int" }, { name: "enabled", type: "boolean" }, { name: "pricing", type: "text" },
            varchar("reviewed_by", 128), varchar("reviewed_at", 24),
        ],
        indices: [{ name: "uq_commerce_channel_binding", columnNames: ["app_key", "product_code", "connection_id"], isUnique: true }],
    },
    {
        name: "op_biz_quote",
        columns: [
            varchar("quote_id", 36, primary), varchar("app_key", 50), varchar("realm_key", 100), varchar("user_id", 128),
            { name: "snapshot", type: "text" }, { name: "product_version", type: "int" },
            { name: "billing", type: "text", isNullable: true },
        ],
    },
    {
        name: "op_biz_order",
        columns: [
            varchar("order_no", 36, primary), varchar("app_key", 50), varchar("realm_key", 100), varchar("user_id", 128),
            varchar("request_id", 128), { name: "product", type: "text" }, varchar("status", 8), varchar("provider_code", 50),
            varchar("created_at", 24), varchar("paid_at", 24, nullable),
            varchar("kind", 24), varchar("quote_id", 36, nullable),
        ],
        indices: [
            { name: "uq_commerce_purchase_request", columnNames: ["app_key", "realm_key", "user_id", "request_id"], isUnique: true },
            { name: "ix_commerce_order_app_created", columnNames: ["app_key", "created_at"] },
            { name: "uq_commerce_order_quote", columnNames: ["quote_id"], isUnique: true },
        ],
    },
    {
        name: "op_biz_payment",
        columns: [
            varchar("payment_id", 36, primary), varchar("app_key", 50), varchar("order_no", 36), varchar("source", 36),
            { name: "attempt", type: "int" }, { name: "slot", type: "int", isNullable: true },
            varchar("provider_code", 50), varchar("mode", 8), { name: "amount_minor", type: "bigint" }, varchar("currency", 3),
            varchar("status", 10), varchar("external_ref", 192, nullable),
            varchar("external_attempt_id", 192, nullable),
        ],
        indices: [
            { name: "uq_commerce_payment_slot", columnNames: ["order_no", "slot"], isUnique: true },
            { name: "uq_commerce_payment_retry", columnNames: ["order_no", "source"], isUnique: true },
            { name: "uq_commerce_payment_attempt", columnNames: ["order_no", "attempt"], isUnique: true },
            { name: "uq_commerce_provider_attempt", columnNames: ["order_no", "external_attempt_id"], isUnique: true },
        ],
    },
    {
        name: "op_biz_subscription",
        columns: [
            varchar("subscription_id", 36, primary), varchar("app_key", 50), varchar("realm_key", 100), varchar("user_id", 128),
            varchar("initial_order_no", 36), { name: "product", type: "text" }, varchar("provider_code", 50), varchar("mode", 8),
            varchar("connection_id", 80), varchar("external_subscription_id", 192), { name: "revision", type: "int" },
            varchar("status", 12), varchar("next_charge_at", 24, nullable), varchar("cancel_effective_at", 24, nullable),
        ],
        indices: [
            { name: "uq_commerce_first_order", columnNames: ["initial_order_no"], isUnique: true },
            { name: "uq_commerce_provider_subscription", columnNames: ["connection_id", "external_subscription_id"], isUnique: true },
        ],
    },
    {
        name: "op_biz_billing_period",
        columns: [
            varchar("period_id", 36, primary), varchar("subscription_id", 36), varchar("connection_id", 80),
            varchar("order_no", 36), varchar("external_transaction_id", 192),
            varchar("starts_at", 24), varchar("ends_at", 24), varchar("paid_at", 24, nullable),
        ],
        indices: [
            { name: "uq_commerce_period_order", columnNames: ["order_no"], isUnique: true },
            { name: "uq_commerce_provider_transaction", columnNames: ["connection_id", "external_transaction_id"], isUnique: true },
            { name: "uq_commerce_subscription_period", columnNames: ["subscription_id", "starts_at", "ends_at"], isUnique: true },
        ],
    },
    {
        name: "op_biz_order_fulfillment",
        columns: [
            varchar("order_no", 36, primary), varchar("status", 10), { name: "attempts", type: "int" },
            varchar("error", 160, nullable), varchar("receipt", 80, nullable), varchar("fulfilled_at", 24, nullable),
            varchar("delivery_scope", 64, nullable), { name: "delivery_position", type: "bigint", isNullable: true },
            varchar("payment_mode", 8, nullable),
        ],
        indices: [{ name: "uq_commerce_fulfillment_position", columnNames: ["delivery_scope", "delivery_position"], isUnique: true }],
    },
    {
        name: "op_biz_delivery_sequence",
        columns: [varchar("scope_key", 64, primary), { name: "position", type: "bigint" }],
    },
    {
        name: "op_biz_refund",
        columns: [
            varchar("refund_id", 36, primary), varchar("order_no", 36), varchar("connection_id", 80),
            varchar("external_refund_id", 192), varchar("status", 20), { name: "amount_minor", type: "bigint" },
            varchar("currency", 3), varchar("payment_mode", 8), varchar("delivery_scope", 64, nullable),
            { name: "delivery_position", type: "bigint", isNullable: true },
        ],
        indices: [
            { name: "ix_commerce_refund_order", columnNames: ["order_no"] },
            { name: "uq_commerce_external_refund", columnNames: ["connection_id", "external_refund_id"], isUnique: true },
            { name: "uq_commerce_refund_position", columnNames: ["delivery_scope", "delivery_position"], isUnique: true },
        ],
    },
    {
        name: "op_biz_order_event",
        columns: [
            varchar("id", 36, primary), varchar("order_no", 36), varchar("payment_id", 36, nullable),
            varchar("type", 40), varchar("reason", 160, nullable), varchar("created_at", 24),
        ],
        indices: [{ name: "ix_commerce_event_order", columnNames: ["order_no", "created_at"] }],
    },
];

function tables(queryRunner: QueryRunner): PortableTableDefinition[] {
    return [{
        name: "op_biz_service_install",
        columns: [
            varchar("key", 50, primary),
            { name: "install_version", type: "int" },
            { name: "installed_at", type: "datetime",
                default: queryRunner.connection.options.type === "postgres" ? "now()" : "CURRENT_TIMESTAMP(6)" },
        ],
    }, ...businessTables];
}

export class CommerceInitial1797382800000 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, tables(queryRunner), { Table, TableIndex, TableForeignKey });
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await dropPortableTables(queryRunner, tables(queryRunner));
    }
}
