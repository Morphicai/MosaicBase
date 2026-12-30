import { MigrationInterface, QueryRunner } from "typeorm";

export class ExtendServiceRegistryPermCode1799000000000 implements MigrationInterface {
    name = "ExtendServiceRegistryPermCode1799000000000";

    async up(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable("op_sys_service_registry");
        const column = table?.findColumnByName("perm_code");
        if (!column || Number(column.length) >= 255) return;

        const type = runner.connection.options.type;
        if (type === "postgres") {
            await runner.query('ALTER TABLE "op_sys_service_registry" ALTER COLUMN "perm_code" TYPE varchar(255)');
        } else if (type === "mysql" || type === "mariadb") {
            await runner.query("ALTER TABLE `op_sys_service_registry` MODIFY COLUMN `perm_code` varchar(255) NULL");
        } else {
            const next = column.clone();
            next.length = "255";
            await runner.changeColumn(table, column, next);
        }
    }

    async down(): Promise<void> {
        throw new Error("Narrowing service registry perm_code could truncate valid deployed application permission codes");
    }
}
