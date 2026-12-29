import { MigrationInterface, QueryRunner } from "typeorm";

export class CommerceSubscriptionRevision1797382800020 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await this.changeType(runner, "bigint");
    }

    async down(runner: QueryRunner): Promise<void> {
        const [row] = await runner.query("SELECT COUNT(*) AS total FROM op_biz_subscription WHERE revision > 2147483647");
        if (Number(row.total) > 0) throw new Error("Subscription revisions exceed the previous column range");
        await this.changeType(runner, "int");
    }

    private async changeType(runner: QueryRunner, type: string): Promise<void> {
        const driver = runner.connection.options.type;
        if (driver === "postgres") {
            await runner.query(`ALTER TABLE op_biz_subscription ALTER COLUMN revision TYPE ${type}`);
            return;
        }
        if (driver === "mysql" || driver === "mariadb") {
            await runner.query(`ALTER TABLE op_biz_subscription MODIFY COLUMN revision ${type} NOT NULL`);
            return;
        }
        const table = await runner.getTable("op_biz_subscription");
        const column = table?.findColumnByName("revision");
        if (!table || !column) throw new Error("Subscription revision column unavailable");
        const next = column.clone();
        next.type = type;
        await runner.changeColumn(table, column, next);
    }
}
