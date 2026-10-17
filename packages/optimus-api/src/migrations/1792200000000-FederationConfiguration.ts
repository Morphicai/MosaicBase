import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from 'typeorm';
import { createPortableTables } from '@mosaic-base/database-config';
export class FederationConfiguration1792200000000 implements MigrationInterface {
    name = 'FederationConfiguration1792200000000';
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, [
            { name: 'op_sys_federation_module', columns: [
                { name: 'key', type: 'varchar', length: '50', isPrimary: true },
                { name: 'name', type: 'varchar', length: '100' },
                { name: 'target', type: 'varchar', length: '10' },
                { name: 'entry', type: 'varchar', length: '2000' },
                { name: 'expose', type: 'varchar', length: '150' },
                { name: 'enabled', type: 'boolean', default: true },
            ] },
            { name: 'op_sys_federation_application', columns: [
                { name: 'appId', type: 'varchar', length: '50', isPrimary: true },
                { name: 'config', type: 'text' },
            ] },
        ], { Table, TableIndex, TableForeignKey });
    }
    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable('op_sys_federation_application', true);
        await runner.dropTable('op_sys_federation_module', true);
    }
}
