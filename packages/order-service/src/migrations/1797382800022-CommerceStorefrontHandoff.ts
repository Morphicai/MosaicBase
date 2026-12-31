import { MigrationInterface, QueryRunner, Table } from "typeorm";

export class CommerceStorefrontHandoff1797382800022 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.createTable(new Table({
            name: "op_biz_storefront_handoff",
            columns: [
                { name: "id", type: "int", isPrimary: true },
                { name: "revision", type: "int" },
                { name: "operation", type: "text", isNullable: true },
            ],
        }));
        await runner.manager.createQueryBuilder().insert().into("op_biz_storefront_handoff")
            .values({ id: 1, revision: 0 }).execute();
    }

    async down(runner: QueryRunner): Promise<void> {
        const active = await runner.manager.createQueryBuilder().select("revision").from("op_biz_storefront_handoff", "handoff")
            .where("operation IS NOT NULL").getRawOne();
        if (active) throw new Error("Resolve the active storefront handoff before reverting the migration");
        await runner.dropTable("op_biz_storefront_handoff");
    }
}
