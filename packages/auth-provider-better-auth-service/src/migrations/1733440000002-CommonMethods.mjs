import { readFileSync } from 'node:fs';
import { Table, TableColumn, TableIndex, TableForeignKey } from 'typeorm';
const schema = JSON.parse(readFileSync(new URL('../db/common-methods-1.7.6.json', import.meta.url), 'utf8'));

export class CommonMethods1733440000002 {
  name = 'CommonMethods1733440000002';
  async up(runner) {
    for (const name of ['username', 'displayUsername', 'phoneNumber', 'phoneNumberVerified']) {
      if (await runner.hasColumn('op_ba_user', name)) continue;
      const field = schema.user.fields[name];
      await runner.addColumn('op_ba_user', new TableColumn({ name, type: field.type === 'boolean' ? 'boolean' : 'varchar',
        ...(field.type !== 'boolean' ? { length: '191' } : {}), isNullable: true, isUnique: field.unique === true }));
    }
    if (!await runner.hasTable('op_ba_passkey')) {
      const columns = [{ name: 'id', type: 'varchar', length: '191', isPrimary: true }];
      for (const [name, field] of Object.entries(schema.passkey.fields)) {
        const type = field.type === 'boolean' ? 'boolean' : field.type === 'number' ? 'bigint' : field.type === 'date' ? 'datetime' : name === 'userId' ? 'varchar' : 'text';
        columns.push({ name, type, ...(type === 'varchar' ? { length: '191' } : {}), isNullable: field.required !== true });
      }
      await runner.createTable(new Table({ name: 'op_ba_passkey', columns, foreignKeys: [new TableForeignKey({
        columnNames: ['userId'], referencedTableName: 'op_ba_user', referencedColumnNames: ['id'], onDelete: 'CASCADE',
      })] }));
      await runner.createIndex('op_ba_passkey', new TableIndex({ name: 'IDX_ba_passkey_userId', columnNames: ['userId'] }));
    }
  }
  async down() { throw Error('Authentication history requires a reviewed backup restore'); }
}
