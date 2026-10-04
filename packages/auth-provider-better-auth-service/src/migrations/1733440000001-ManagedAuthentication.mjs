import { Table, TableColumn } from 'typeorm';
export class ManagedAuthentication1733440000001 {
  name = 'ManagedAuthentication1733440000001';
  async up(runner) {
    await runner.createTable(new Table({ name: 'op_ba_auth_settings', columns: [
      { name: 'id', type: 'varchar', length: '32', isPrimary: true },
      { name: 'revision', type: 'int' }, { name: 'ciphertext', type: 'text' },
    ] }), true);
    for (const name of ['authMethod', 'authMethodRevision']) if (!await runner.hasColumn('op_ba_session', name)) {
      await runner.addColumn('op_ba_session', new TableColumn({ name, type: 'varchar', length: '64', isNullable: true }));
    }
  }
  async down() { throw Error('Authentication settings require a reviewed backup restore'); }
}
