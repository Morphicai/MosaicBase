import { MigrationInterface, QueryRunner } from "typeorm";

export class ContentInstallationPair1795700000000 implements MigrationInterface {
    name = "ContentInstallationPair1795700000000";

    async up(runner: QueryRunner): Promise<void> {
        if (runner.connection.options.type !== "postgres") return;
        await runner.query(`CREATE TABLE op_sys_content_pair (
            slot integer PRIMARY KEY CHECK (slot = 1),
            installation_id uuid NOT NULL
        )`);
    }

    async down(runner: QueryRunner): Promise<void> {
        if (runner.connection.options.type !== "postgres") return;
        throw new Error("The platform/content installation pairing must be retained");
    }
}
