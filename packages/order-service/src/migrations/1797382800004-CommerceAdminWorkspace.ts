import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";

const orders = "op_biz_order";
const index = "ix_commerce_order_app_created";

export class CommerceAdminWorkspace1797382800004 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_provider_connection", new TableColumn({ name: "sales_check", type: "text", isNullable: true }));
        await runner.addColumn("op_biz_order_event", new TableColumn({ name: "actor_id", type: "varchar", length: "128", isNullable: true }));
        await runner.addColumns("op_biz_provider_notification", [
            new TableColumn({ name: "received_at", type: "varchar", length: "24", isNullable: true }),
            new TableColumn({ name: "outcome", type: "varchar", length: "24", isNullable: true }),
            new TableColumn({ name: "diagnostic_reason", type: "varchar", length: "40", isNullable: true }),
        ]);
        const connection = new TableColumn({ name: "connection_id", type: "varchar", length: "80", isNullable: true });
        const mode = new TableColumn({ name: "mode", type: "varchar", length: "8", isNullable: true });
        await runner.addColumns(orders, [connection, mode]);
        // Use the accepted quote for initial orders and the bound subscription for renewals.
        // Parse the quote in JavaScript so SQLite, Postgres, and MySQL use the same migration.
        let after = "";
        for (;;) {
            const rows = await runner.manager.createQueryBuilder().select([
                "o.order_no AS order_no", "q.snapshot AS snapshot", "p.connection_id AS connection_id", "s.mode AS mode",
            ]).from(orders, "o")
                .leftJoin("op_biz_quote", "q", "q.quote_id = o.quote_id AND q.app_key = o.app_key")
                .leftJoin("op_biz_billing_period", "p", "p.order_no = o.order_no")
                .leftJoin("op_biz_subscription", "s", "s.subscription_id = p.subscription_id AND s.app_key = o.app_key")
                .where("o.order_no > :after", { after }).orderBy("o.order_no", "ASC").limit(250).getRawMany();
            if (!rows.length) break;
            for (const row of rows) {
                const source = row.snapshot ? JSON.parse(row.snapshot).connection : { connectionId: row.connection_id, mode: row.mode };
                if (!source?.connectionId || !["mock", "sandbox", "live"].includes(source.mode)) {
                    throw new Error(`Cannot determine the original connection for order ${row.order_no}`);
                }
                const [sql, values] = runner.connection.driver.escapeQueryWithParameters(
                    "UPDATE op_biz_order SET connection_id = :connectionId, mode = :mode WHERE order_no = :orderNo",
                    { connectionId: source.connectionId, mode: source.mode, orderNo: row.order_no }, {},
                );
                await runner.query(sql, values);
            }
            after = rows[rows.length - 1].order_no;
        }
        await runner.changeColumns(orders, [connection, mode].map(column => {
            const required = column.clone();
            required.isNullable = false;
            return { oldColumn: column, newColumn: required };
        }));
        await runner.dropIndex(orders, index);
        await runner.createIndex(orders, new TableIndex({ name: index, columnNames: ["app_key", "created_at", "order_no"] }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropIndex(orders, index);
        await runner.createIndex(orders, new TableIndex({ name: index, columnNames: ["app_key", "created_at"] }));
        await runner.dropColumns(orders, ["connection_id", "mode"]);
        await runner.dropColumns("op_biz_provider_notification", ["received_at", "outcome", "diagnostic_reason"]);
        await runner.dropColumn("op_biz_order_event", "actor_id");
        await runner.dropColumn("op_biz_provider_connection", "sales_check");
    }
}
