import 'reflect-metadata';
import { createConnection, EntitySchema } from 'typeorm';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { initialSettings } from './method-catalog.mjs';
const Settings = new EntitySchema({ name: 'BetterAuthSettings', tableName: 'op_ba_auth_settings', columns: {
  id: { type: 'varchar', length: 32, primary: true }, revision: { type: 'int' }, ciphertext: { type: 'text' },
} });
export async function createSettingsStore(options) {
  const config = options.databaseProvider === 'mysql'
    ? { type: 'mysql', host: options.mysql.host, port: options.mysql.port, username: options.mysql.user, password: options.mysql.password, database: options.mysql.database }
    : { type: 'better-sqlite3', database: options.sqlitePath };
  const connection = await createConnection({ ...config, name: 'ba-settings-' + randomUUID(), entities: [Settings], synchronize: false });
  const repo = connection.getRepository(Settings), key = Buffer.from(hkdfSync('sha256', options.secret, 'optimus-better-auth', 'managed-auth-settings-v1', 32));
  const encrypt = payload => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), body].map(value => value.toString('base64url')).join('.');
  };
  const decrypt = ciphertext => {
    const [iv, tag, body] = ciphertext.split('.').map(value => Buffer.from(value, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', key, iv); decipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'));
  };
  let row = await repo.findOne('runtime');
  if (!row) row = await repo.save({ id: 'runtime', revision: 1, ciphertext: encrypt(initialSettings()) });
  return {
    read: async () => { const current = await repo.findOneOrFail('runtime'); return { revision: current.revision, settings: decrypt(current.ciphertext) }; },
    save: async (expectedRevision, settings) => {
      const result = await repo.update({ id: 'runtime', revision: expectedRevision }, { revision: expectedRevision + 1, ciphertext: encrypt(settings) });
      if (!result.affected) { const error = Error('设置已更新，请刷新后重试'); error.status = 409; throw error; }
      return expectedRevision + 1;
    },
    close: () => connection.close(),
  };
}
