import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class ApplicationDeliveryEnvironment1797600000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_deployment", new TableColumn({ name: "managed_env_keys_json", type: "text", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_deployment", "managed_env_keys_json");
    }
}
