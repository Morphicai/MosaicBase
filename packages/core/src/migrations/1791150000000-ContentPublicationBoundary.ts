import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

/** Pre-release content reset: accounts, auth, categories and media remain intact. */
export class ContentPublicationBoundary1791150000000 implements MigrationInterface {
    name = "ContentPublicationBoundary1791150000000";

    async up(runner: QueryRunner): Promise<void> {
        await runner.query("UPDATE op_sys_article SET current_version_id = NULL, published_version_id = NULL");
        for (const table of ["op_sys_article_operation_log", "op_sys_article_version", "op_sys_article"]) {
            await runner.manager.createQueryBuilder().delete().from(table).execute();
        }
        await runner.addColumn("op_sys_article_version", new TableColumn({ name: "publication_meta", type: "text", isNullable: false }));
        const owner = (await runner.getTable("op_sys_oss")).findColumnByName("user_id");
        await runner.changeColumn("op_sys_oss", owner, new TableColumn({ ...owner, type: "varchar", length: "36" }));
        await runner.addColumn("op_sys_oss", new TableColumn({ name: "access_type", type: "varchar", length: "10", default: "'private'" }));
    }

    async down(): Promise<void> {
        throw new Error("Content baseline reset is irreversible; restore a reviewed backup");
    }
}
