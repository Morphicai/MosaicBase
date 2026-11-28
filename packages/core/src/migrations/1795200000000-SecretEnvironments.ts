import { MigrationInterface, QueryRunner, Table } from "typeorm";

export class SecretEnvironments1795200000000 implements MigrationInterface {
    name = "SecretEnvironments1795200000000";

    async up(runner: QueryRunner): Promise<void> {
        await runner.createTable(new Table({
            name: "op_secret_environment",
            columns: [
                { name: "name", type: "varchar", length: "64", isPrimary: true },
                { name: "label", type: "varchar", length: "80", isNullable: true },
            ],
        }), true);
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_secret_environment", true);
    }
}
