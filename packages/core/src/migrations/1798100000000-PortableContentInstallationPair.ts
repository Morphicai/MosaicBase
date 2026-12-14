import { MigrationInterface, QueryRunner, Table } from "typeorm";

/** PostgreSQL already received this table in ContentInstallationPair1795700000000. */
export class PortableContentInstallationPair1798100000000 implements MigrationInterface {
    name = "PortableContentInstallationPair1798100000000";

    async up(runner: QueryRunner): Promise<void> {
        if (runner.connection.options.type === "postgres") return;
        await runner.createTable(new Table({ name: "op_sys_content_pair", columns: [
            { name: "slot", type: "int", isPrimary: true },
            { name: "installation_id", type: "varchar", length: "36" },
        ] }));
    }

    async down(runner: QueryRunner): Promise<void> {
        if (runner.connection.options.type === "postgres") return;
        throw new Error("The platform/content installation pairing must be retained");
    }
}
