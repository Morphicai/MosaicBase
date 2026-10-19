import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const requireApi = createRequire(join(root, 'packages/optimus-api/package.json'));
requireApi('reflect-metadata');
const { createConnection } = requireApi('typeorm');
const { ConfigService } = requireApi('@nestjs/config');
const { JwtService } = requireApi('@nestjs/jwt');
const bcrypt = requireApi('bcryptjs');
const { UserEntity } = requireApi('./dist/src/system/user/user.entity.js');
const { UserService } = requireApi('./dist/src/system/user/user.service.js');
const { AdminSessionService } = requireApi('./dist/src/system/user/admin-session.service.js');
const { AuthStateEntryEntity } = requireApi('./dist/src/system/cache/auth-state-entry.entity.js');
const { DatabaseAuthStateService } = requireApi('./dist/src/system/cache/database-auth-state.service.js');
const { RedisCacheService } = requireApi('@mosaic-base/cache-redis');
const migrationPath = join(root, 'packages/optimus-api/dist/src/migrations');
const migrations = readdirSync(migrationPath).filter(name => /^\d{13}-.+\.js$/.test(name)).sort().flatMap(name => Object.values(requireApi(join(migrationPath, name))));
const recovery = migrations.find(value => value.name === 'AdminPasswordRecovery1792700000000');
assert(recovery, 'Build the current Core first');
process.umask(0o077);
const artifacts = realpathSync(mkdtempSync(join(tmpdir(), 'mosaic-admin-backends-')));
const safeEnv = Object.fromEntries(['HOME', 'TMPDIR', 'LANG'].filter(key => process.env[key]).map(key => [key, process.env[key]]));
safeEnv.PATH = [dirname(process.execPath), '/Users/pengzai/.volta/bin', process.env.PATH].filter(Boolean).join(':');
const mysqlPassword = randomBytes(24).toString('hex'), redisPassword = randomBytes(24).toString('hex');
const names = ['mysql', 'redis'].map(kind => 'mosaic-admin-state-' + kind + '-' + randomUUID().slice(0, 8));
const docker = (args, extra = {}) => execFileSync('docker', args, { env: { ...safeEnv, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const checks = [], clients = [];
const config = new ConfigService({ jwt: { expiresin: '1h', refreshExpiresIn: '2h' } });
const jwt = new JwtService({ secret: randomBytes(32).toString('hex'), signOptions: { algorithm: 'HS256', expiresIn: '1h' }, verifyOptions: { algorithms: ['HS256'] } });
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let connection;
async function check(name, action) { await action(); checks.push(name); console.log('PASS ' + name); }
try {
  docker(['run', '-d', '--name', names[0], '-e', 'MYSQL_ROOT_PASSWORD', '-e', 'MYSQL_DATABASE=admin_session_acceptance', '-p', '127.0.0.1::3306', 'mysql:8.4'], { MYSQL_ROOT_PASSWORD: mysqlPassword });
  docker(['run', '-d', '--name', names[1], '-e', 'REDIS_TEST_PASSWORD', '-p', '127.0.0.1::6379', 'redis:7.4.11-alpine', 'sh', '-c', 'exec redis-server --appendonly yes --requirepass "$REDIS_TEST_PASSWORD"'], { REDIS_TEST_PASSWORD: redisPassword });
  const mysqlPort = Number(docker(['port', names[0], '3306/tcp']).split(':').at(-1));
  const redisPort = Number(docker(['port', names[1], '6379/tcp']).split(':').at(-1));
  for (let i = 0; i < 90; i++) {
    try {
      connection = await createConnection({ name: 'default', type: 'mysql', host: '127.0.0.1', port: mysqlPort, username: 'root', password: mysqlPassword, database: 'admin_session_acceptance', entities: [UserEntity, AuthStateEntryEntity], migrations: migrations.filter(value => value !== recovery), synchronize: false, logging: false });
      break;
    } catch { await delay(1000); }
  }
  assert(connection, 'Disposable MySQL did not start');
  await connection.runMigrations({ transaction: 'each' });
  const initialHash = await bcrypt.hash(randomBytes(24).toString('base64url'), 10);
  await connection.query('INSERT INTO op_sys_user (account,password,salt,credential_version) VALUES (?,?,?,?)', ['backend_fixture', initialHash, 'fixture-salt', 3]);
  const runner = connection.createQueryRunner();
  await check('MySQL upgrades existing credentials without rewriting them; recovery fields default to normal and retain the existing auth expiry index', async () => {
    await new recovery().up(runner);
    const row = (await connection.query('SELECT * FROM op_sys_user WHERE account = ?', ['backend_fixture']))[0];
    assert.equal(row.password, initialHash); assert.equal(row.credential_version, 3);
    assert.equal(row.must_change_password, 0); assert.equal(row.temporary_password_expires_at, null);
    const stateTable = await runner.getTable('op_auth_state'); assert(stateTable.indices.some(index => index.name === 'idx_auth_state_expires_at'));
    await new recovery().down(runner); await new recovery().up(runner);
    assert.equal((await connection.query('SELECT password FROM op_sys_user WHERE account = ?', ['backend_fixture']))[0].password, initialHash);
  });
  await runner.release();
  const databaseState = new DatabaseAuthStateService(connection);
  const redisState = new RedisCacheService({ strictErrors: true, connection: { host: '127.0.0.1', port: redisPort, password: redisPassword, db: 1 } });
  clients.push(redisState);
  for (const [kind, state] of [['mysql', databaseState], ['redis', redisState]]) {
    await state.requireHealthy();
    const sessions = new AdminSessionService(state, config, jwt);
    await check(kind + ': independent sid, bounded renewal, logout/refresh race and fresh service instance preserve revocation', async () => {
      const first = await sessions.create('1', 3), second = await sessions.create('1', 3);
      const a = jwt.verify(first.accessToken.slice(7)), b = jwt.verify(second.accessToken.slice(7));
      assert.notEqual(a.sid, b.sid);
      const before = await sessions.read(a);
      const renewed = await sessions.renew(a);
      assert.equal(jwt.verify(renewed.accessToken.slice(7)).sid, a.sid);
      assert.equal((await sessions.read(a)).expiresAt, before.expiresAt);
      await Promise.allSettled([sessions.renew(a), sessions.renew(a), sessions.revoke(a.sid)]);
      assert.equal(await sessions.read(a), null);
      await assert.rejects(sessions.renew(a));
      const restarted = new AdminSessionService(state, config, jwt);
      assert.equal(await restarted.read(a), null); assert(await restarted.read(b));
    });
    await check(kind + ': two restricted recovery sessions race through one credential compare-and-swap', async () => {
      const repository = connection.getRepository(UserEntity), actor = await repository.findOne({ account: 'backend_fixture' });
      const temporary = randomBytes(24).toString('base64url'), next = randomBytes(24).toString('base64url');
      const version = actor.credentialVersion;
      await repository.update(actor.id, { password: await bcrypt.hash(temporary, 10), mustChangePassword: true, temporaryPasswordExpiresAt: Date.now() + 3600000 });
      const a = await sessions.create(String(actor.id), version, 'password-change', Date.now() + 3600000);
      const b = await sessions.create(String(actor.id), version, 'password-change', Date.now() + 3600000);
      const service = new UserService(repository, {}, {}, {}, {}, jwt, sessions);
      const tokens = [a, b].map(value => jwt.verify(value.accessToken.slice(7)));
      const results = await Promise.allSettled(tokens.map(value => service.completePasswordRecovery(value, next)));
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
      const rejection = results.find(result => result.status === 'rejected'); assert.equal(rejection.reason.getStatus(), 401);
      const saved = await repository.createQueryBuilder('user').where('user.id = :id', { id: actor.id }).addSelect(['user.password', 'user.mustChangePassword', 'user.temporaryPasswordExpiresAt']).getOne();
      assert.equal(saved.credentialVersion, version + 1); assert.equal(saved.mustChangePassword, false); assert.equal(saved.temporaryPasswordExpiresAt, null); assert(await bcrypt.compare(next, saved.password));
      for (const value of tokens) assert.equal(await service.isCurrentCredential(value), false);
    });
  }
  await check('Redis outage rejects authentication state with 503 and does not fall back to memory or the database', async () => {
    const sessions = new AdminSessionService(redisState, config, jwt);
    const issued = await sessions.create('1', 3), payload = jwt.verify(issued.accessToken.slice(7));
    docker(['stop', names[1]]);
    await assert.rejects(sessions.read(payload), error => error.getStatus() === 503);
  });
  writeFileSync(join(artifacts, 'result.json'), JSON.stringify({ passed: true, checks, disposableMySQL: '8.4', optionalRedis: '7.4.11-alpine', publicDeployment: false }, null, 2));
  console.log('Artifacts: ' + artifacts);
} catch (error) {
  const message = String(error.message).replaceAll(mysqlPassword, '[REDACTED]').replaceAll(redisPassword, '[REDACTED]');
  console.error('Backend acceptance failed: ' + message); process.exitCode = 1;
} finally {
  for (const state of clients) state.client.disconnect();
  if (connection?.isConnected) await connection.close();
  for (const name of names) { try { docker(['rm', '-fv', name]); } catch {} }
}
