import { TableColumn } from 'typeorm';
export class IdentityAssurance1733440000003 {
  name = 'IdentityAssurance1733440000003';
  async up(runner) {
    if (!await runner.hasColumn('op_ba_user', 'authSecurityEpoch')) await runner.addColumn('op_ba_user', new TableColumn({ name: 'authSecurityEpoch', type: 'varchar', length: '64', default: "'initial'" }));
    for (const [name, type] of [['accountSecurityVersion','varchar'],['contactProofs','text'],['authLinkEligible','boolean']]) if (!await runner.hasColumn('op_ba_session', name)) {
      await runner.addColumn('op_ba_session', new TableColumn({ name, type, ...(type === 'varchar' ? { length: '128' } : {}), isNullable: true }));
    }
  }
  async down() { throw Error('Identity security history requires a reviewed backup restore'); }
}
